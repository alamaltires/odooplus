import { NextResponse } from "next/server";
import { guardAuthenticatedRequest } from "@/lib/server/request-guard";
import { getUserRoleFromRequest } from "@/lib/server/auth-helpers";
import { synthesizeSpeech } from "@/lib/server/assistant/openai-audio";

export const maxDuration = 60;

// The spoken summary is short on purpose: cost is proportional to the length.
const MAX_CHARS = 500;

export async function POST(request: Request) {
    const guard = await guardAuthenticatedRequest(request, { rateLimit: { key: "assistant-speak", maxRequests: 30, windowMs: 60_000 } });
    if (!guard.ok) return guard.response;

    try {
        if ((await getUserRoleFromRequest(request)) !== "admin") {
            return NextResponse.json({ error: "The assistant is only available to admins." }, { status: 403, headers: guard.headers });
        }
        const body = (await request.json().catch(() => ({}))) as { text?: unknown };
        const text = typeof body.text === "string" ? body.text.replace(/\s+/g, " ").trim().slice(0, MAX_CHARS) : "";
        if (!text) {
            return NextResponse.json({ error: "Nothing to read." }, { status: 400, headers: guard.headers });
        }
        const audio = await synthesizeSpeech(text);
        return new Response(audio, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store" } });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Speech failed." }, { status: 400, headers: guard.headers });
    }
}
