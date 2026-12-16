import { NextResponse } from "next/server";
import { guardAuthenticatedRequest } from "@/lib/server/request-guard";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest, getUserRoleFromRequest } from "@/lib/server/auth-helpers";
import { runWithCompanyIds } from "@/lib/server/odoo-client";
import { getAdminDb } from "@/lib/server/firebase-admin";
import { recordActivity } from "@/lib/server/activity-log";
import { chatCompletion, type ChatMessage } from "@/lib/server/assistant/deepseek";
import { ASSISTANT_TOOLS, ASSISTANT_TOOL_SPECS } from "@/lib/server/assistant/tools";
import type { AssistantCard, AssistantTurn } from "@/lib/assistant-types";

export const maxDuration = 120;

const MAX_TOOL_ROUNDS = 5;
const MAX_HISTORY = 12;
const MAX_MESSAGE_CHARS = 1500;
const MAX_TOOL_RESULT_CHARS = 12_000;

function systemPrompt() {
    return [
        "You are the OdooPlus assistant for a tyre trading company. You answer by calling the provided tools.",
        `Today is ${new Date().toISOString().slice(0, 10)}. The default market is the UAE.`,
        "Rules:",
        "- Every number (price, stock, quantity) must come from a tool result in this conversation. Never guess or use memory. If a tool returns nothing, say so.",
        "- Product search texts and sizes are used as the user said them. Do not invent sizes or SKUs. Sizes may be typed compactly (2155517f is 215/55R17); pass them as typed.",
        "- If the user names a brand or pattern, always include it (in Latin letters) in the search or in the `brand` argument. If they name a pricelist, pass it as they said it; matching ignores spaces and case.",
        "- A lot name (like M-2026) goes in the `lot` argument, never in the search text. When the user follows up with a lot, repeat the previous size search with that lot.",
        "- Prices come from pricelist rules, often per lot. If a lookup shows no prices, do not stop: call it again with the lot of the in-stock product, or call list_pricelists and retry with specific pricelists. Only say there is no price after trying that.",
        "- If several products could match what the user means, list them and ask which one. Before any price change, name the exact product and the new price and ask the user to confirm.",
        "- Call propose_price_change only after the user confirmed the exact product and price. Tell the user it is held for approval in the Approvals tab and that Odoo was not changed.",
        "- Market (MSRP) prices and company comparisons are not available yet. Say so instead of answering.",
        "- The catalogue is in English/Latin. When the user writes or speaks Arabic, translate what they mean into the catalogue form before searching: brand names in Latin (ميشلان = Michelin, بريدجستون = Bridgestone, كومهو = Kumho, فورتشن = Fortune), sizes as digits (مئتان وخمسة = 205), 'آر' / 'ر' before the rim as R. Keep lot names exactly as given. Answer in Arabic when the user used Arabic.",
        "STYLE (very important):",
        "- Reply in at most two short lines, under 30 words in total. Lead with the key fact, for example: `3 of 9 in stock. Best price 245 AED (Special, lot M-2026).`",
        "- A product can have several lots, usually of different years, priced differently. When `prices_differ_by_lot` is true, give the price per lot year in the reply, newest first, for example `FSR402: 2026 lot 260 AED, 2025 lot 255 AED.` Say which lot year is cheapest only if asked. `in_stock_count` counts products, not lots: never use it when you talk about the lots of one product (use that product's `total_stock` or each lot's `stock`).",
        "- If `duplicate_pricelist_names` is not empty, add one short sentence saying those pricelists exist in more than one company and the card labels them by company.",
        "- Use the `lowest_price` and `in_stock_count` fields from the tool result when you state a best price or how many are in stock. Never compare or count numbers yourself.",
        "- The cards under your reply already show every product, lot, stock and price. Never list or repeat them, never explain how you searched, never greet, apologise, thank or offer more help.",
        "- Use plain text only: no markdown, bullets, tables or emojis. Write numbers plainly, because the spoken line is read aloud.",
        "- Ask a question only when you must (several possible products, or a price change to confirm), in one line.",
        "- Reply in the language the user used (Arabic or English).",
        "- End EVERY final reply with one last line that starts with `SPOKEN:` followed by ONE short sentence (at most 100 characters) with the key result, in the user's language, for example `SPOKEN: Three are in stock, best price 245 dirhams.` This line is only spoken, never shown, so do not refer to it.",
    ].join("\n");
}

// Arabic-Indic and Persian digits (٢٠٥ / ۲۰۵) become plain digits so sizes and prices can be searched.
function westernDigits(text: string): string {
    return text
        .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
        .replace(/[\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
        .replace(/\u066B/g, ".")
        .replace(/\u066C/g, ",");
}

/** Splits the model's final text into what is shown and the one-sentence version that is read aloud. */
function splitSpoken(text: string): { reply: string; spoken: string } {
    const match = text.match(/\n?\s*SPOKEN:\s*([\s\S]*)$/i);
    if (match) {
        const reply = text.slice(0, match.index).trim();
        const spoken = match[1].replace(/\s+/g, " ").trim().slice(0, 200);
        return { reply: reply || spoken, spoken };
    }
    // The model forgot the line: fall back to the first sentence of the reply.
    const first = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?؟])\s/)[0] ?? "";
    return { reply: text.trim(), spoken: first.slice(0, 160) };
}

function cleanTurns(raw: unknown): AssistantTurn[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .filter((turn): turn is AssistantTurn => Boolean(turn) && (turn.role === "user" || turn.role === "assistant") && typeof turn.content === "string")
        .map((turn) => ({ role: turn.role, content: westernDigits(turn.content).slice(0, MAX_MESSAGE_CHARS) }))
        .filter((turn) => turn.content.trim())
        .slice(-MAX_HISTORY);
}

export async function POST(request: Request) {
    const guard = await guardAuthenticatedRequest(request, { rateLimit: { key: "assistant", maxRequests: 20, windowMs: 60_000 } });
    if (!guard.ok) return guard.response;

    try {
        // Admin only for now. The role check runs on the real session, so an admin viewing as someone else is refused too.
        if ((await getUserRoleFromRequest(request)) !== "admin") {
            return NextResponse.json({ error: "The assistant is only available to admins." }, { status: 403, headers: guard.headers });
        }

        // Read the selected companies BEFORE the body is consumed: it works on a clone of the request.
        const companyIds = await getCompanyIdsFromRequest(request);
        const body = (await request.json().catch(() => ({}))) as { messages?: unknown };
        const turns = cleanTurns(body.messages);
        if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
            return NextResponse.json({ error: "Send a message first." }, { status: 400, headers: guard.headers });
        }

        const { credentials } = await getOdooCredentialsFromRequest(request);
        const email = String((await getAdminDb().collection("users").doc(guard.userId).get()).data()?.email ?? "");
        const ctx = { credentials, userId: guard.userId, email, companyIds };

        const messages: ChatMessage[] = [{ role: "system", content: systemPrompt() }, ...turns];
        const cards: AssistantCard[] = [];
        const toolsUsed: string[] = [];

        for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
            const answer = await chatCompletion(messages, ASSISTANT_TOOL_SPECS);
            if (answer.toolCalls.length === 0) {
                await recordActivity(guard.userId, request, {
                    action: "Used the assistant",
                    category: toolsUsed.some((name) => name === "propose_price_change") ? "write" : "report",
                    detail: `${turns[turns.length - 1].content.slice(0, 120)} | tools: ${toolsUsed.join(", ") || "none"}`,
                });
                return NextResponse.json({ ...splitSpoken(answer.content ?? ""), cards }, { headers: guard.headers });
            }

            messages.push({ role: "assistant", content: answer.content, tool_calls: answer.toolCalls });
            for (const call of answer.toolCalls) {
                const tool = ASSISTANT_TOOLS.find((item) => item.spec.function.name === call.function.name);
                let content: string;
                if (!tool) {
                    content = JSON.stringify({ error: "Unknown tool." });
                } else {
                    toolsUsed.push(call.function.name);
                    try {
                        const args = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
                        const result = await runWithCompanyIds(companyIds, () => tool.run(args, ctx));
                        if (result.card) cards.push(result.card);
                        content = JSON.stringify(result.data).slice(0, MAX_TOOL_RESULT_CHARS);
                    } catch (error) {
                        content = JSON.stringify({ error: error instanceof Error ? error.message : "The tool failed." });
                    }
                }
                messages.push({ role: "tool", tool_call_id: call.id, content });
            }
        }

        return NextResponse.json(
            { reply: "That took too many steps. Please ask in a simpler way.", spoken: "", cards },
            { headers: guard.headers }
        );
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "The assistant failed." },
            { status: 400, headers: guard.headers }
        );
    }
}
