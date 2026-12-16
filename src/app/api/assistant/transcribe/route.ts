import { NextResponse } from "next/server";
import { guardAuthenticatedRequest } from "@/lib/server/request-guard";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest, getUserRoleFromRequest } from "@/lib/server/auth-helpers";
import { getBrands, getPricelistOptions, runWithCompanyIds } from "@/lib/server/odoo-client";
import { recordActivity } from "@/lib/server/activity-log";
import { audioExtension, transcribeAudio } from "@/lib/server/assistant/openai-audio";

export const maxDuration = 60;

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

// Brand and pricelist names help the recogniser with words like "Fortune" or "Whole Sales". Refreshed hourly.
let vocabularyCache: { at: number; text: string } | null = null;

async function vocabularyFor(request: Request): Promise<string> {
    if (vocabularyCache && Date.now() - vocabularyCache.at < 3_600_000) return vocabularyCache.text;
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const [brands, pricelists] = await runWithCompanyIds(companyIds, () =>
            Promise.all([getBrands(credentials), getPricelistOptions(credentials, null)])
        );
        const brandNames = (brands as Array<{ name?: string }>).map((brand) => brand.name ?? "").filter(Boolean).slice(0, 60);
        const text = `Brands: ${brandNames.join(", ")}. Pricelists: ${pricelists.map((list) => list.name).slice(0, 20).join(", ")}.`;
        vocabularyCache = { at: Date.now(), text };
        return text;
    } catch {
        return "";
    }
}

export async function POST(request: Request) {
    const guard = await guardAuthenticatedRequest(request, { rateLimit: { key: "assistant-transcribe", maxRequests: 30, windowMs: 60_000 } });
    if (!guard.ok) return guard.response;

    try {
        if ((await getUserRoleFromRequest(request)) !== "admin") {
            return NextResponse.json({ error: "The assistant is only available to admins." }, { status: 403, headers: guard.headers });
        }

        const form = await request.formData();
        const file = form.get("audio");
        if (!(file instanceof Blob) || file.size === 0) {
            return NextResponse.json({ error: "No audio was received." }, { status: 400, headers: guard.headers });
        }
        if (file.size > MAX_AUDIO_BYTES) {
            return NextResponse.json({ error: "The recording is too long. Keep it under about a minute." }, { status: 413, headers: guard.headers });
        }
        const extension = audioExtension(file.type);
        if (!extension) {
            return NextResponse.json({ error: "This audio format is not supported." }, { status: 415, headers: guard.headers });
        }

        const text = await transcribeAudio({ audio: file, extension, vocabulary: await vocabularyFor(request) });
        await recordActivity(guard.userId, request, { action: "Voice transcription (assistant)", category: "report", detail: `${Math.round(file.size / 1024)} KB audio` });
        return NextResponse.json({ text }, { headers: guard.headers });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Transcription failed." }, { status: 400, headers: guard.headers });
    }
}
