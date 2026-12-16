/**
 * Minimal DeepSeek chat client (OpenAI-compatible API with tool calling).
 * The key lives only in the server environment (`DEEPSEEK_API_KEY`).
 */
export type ChatToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type ChatMessage =
    | { role: "system" | "user"; content: string }
    | { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[] }
    | { role: "tool"; tool_call_id: string; content: string };

export type ToolSpec = {
    type: "function";
    function: { name: string; description: string; parameters: Record<string, unknown> };
};

const ENDPOINT = process.env.DEEPSEEK_BASE_URL?.replace(/\/$/, "") ?? "https://api.deepseek.com";
const MODEL = process.env.DEEPSEEK_MODEL ?? "deepseek-chat";

export async function chatCompletion(messages: ChatMessage[], tools: ToolSpec[]) {
    const apiKey = process.env.DEEPSEEK_API_KEY;
    if (!apiKey) {
        throw new Error("The assistant is not configured: DEEPSEEK_API_KEY is missing on the server.");
    }

    const response = await fetch(`${ENDPOINT}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: "auto", temperature: 0 }),
        signal: AbortSignal.timeout(60_000),
    });

    if (!response.ok) {
        // Never echo the provider body to the client; it may contain request details.
        console.error("DeepSeek request failed", response.status, (await response.text()).slice(0, 300));
        throw new Error(`The language model request failed (${response.status}).`);
    }

    const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null; tool_calls?: ChatToolCall[] } }>;
    };
    const message = data.choices?.[0]?.message;
    if (!message) throw new Error("The language model returned an empty answer.");
    return { content: message.content ?? null, toolCalls: message.tool_calls ?? [] };
}
