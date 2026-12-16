/**
 * OpenAI speech-to-text and text-to-speech. The key lives only in the server environment.
 * Model names are settings (env) because OpenAI retires audio models from time to time.
 */
const BASE = (process.env.OPENAI_BASE_URL ?? "https://api.openai.com").replace(/\/$/, "");
const TRANSCRIBE_MODEL = process.env.OPENAI_TRANSCRIBE_MODEL ?? "gpt-4o-transcribe";
const TTS_MODEL = process.env.OPENAI_TTS_MODEL ?? "gpt-4o-mini-tts";
const TTS_VOICE = process.env.OPENAI_TTS_VOICE ?? "coral";

function apiKey(): string {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error("Voice is not configured: OPENAI_API_KEY is missing on the server.");
    return key;
}

async function failure(response: Response, what: string): Promise<Error> {
    // The provider's body can hold request details, so it is logged here and never sent to the browser.
    console.error(`OpenAI ${what} failed`, response.status, (await response.text()).slice(0, 300));
    if (response.status === 429) return new Error("The voice service has no credit left or is rate limited. Check the OpenAI billing page.");
    if (response.status === 401) return new Error("The OpenAI key was rejected.");
    return new Error(`The voice service failed (${response.status}).`);
}

const EXTENSION_BY_MIME: Record<string, string> = {
    "audio/webm": "webm",
    "audio/mp4": "mp4",
    "audio/mpeg": "mp3",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
};

export function audioExtension(mime: string): string | null {
    return EXTENSION_BY_MIME[mime.split(";")[0].trim().toLowerCase()] ?? null;
}

export async function transcribeAudio(input: { audio: Blob; extension: string; vocabulary: string }): Promise<string> {
    const form = new FormData();
    form.append("model", TRANSCRIBE_MODEL);
    form.append("file", input.audio, `command.${input.extension}`);
    form.append("response_format", "json");
    // No language is forced: staff mix Arabic and English in one sentence.
    form.append(
        "prompt",
        `Tyre trading company in the UAE. Speakers may mix Arabic and English. Tyre sizes are spoken like "two fifteen fifty-five R seventeen" and written 215/55R17. Lot names look like M-2026. ${input.vocabulary}`.slice(0, 1200)
    );

    const response = await fetch(`${BASE}/v1/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey()}` },
        body: form,
        signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) throw await failure(response, "transcription");
    const data = (await response.json()) as { text?: string };
    return (data.text ?? "").trim();
}

export async function synthesizeSpeech(text: string): Promise<ArrayBuffer> {
    const response = await fetch(`${BASE}/v1/audio/speech`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey()}`, "Content-Type": "application/json" },
        body: JSON.stringify({
            model: TTS_MODEL,
            voice: TTS_VOICE,
            input: text,
            response_format: "mp3",
            instructions:
                "Speak clearly at a natural, calm pace like a helpful colleague. In Arabic use a neutral Gulf (UAE) accent. Read prices and sizes carefully, digit by digit where needed.",
        }),
        signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) throw await failure(response, "speech");
    return response.arrayBuffer();
}
