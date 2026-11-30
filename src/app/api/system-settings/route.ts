import { NextResponse } from "next/server";
import { recordActivity } from "@/lib/server/activity-log";
import { getOdooSandboxSettings, getOdooSystemSettings, getUserIdFromRequest, getUserRoleFromRequest, saveOdooSandboxSettings, saveOdooSystemSettings } from "@/lib/server/auth-helpers";

export async function GET(request: Request) {
    try {
        const role = await getUserRoleFromRequest(request);
        if (role !== "admin") {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const [settings, sandbox] = await Promise.all([getOdooSystemSettings(), getOdooSandboxSettings()]);
        return NextResponse.json({ settings, sandbox });
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to load system settings" },
            { status: 400 }
        );
    }
}

export async function POST(request: Request) {
    try {
        const role = await getUserRoleFromRequest(request);
        if (role !== "admin") {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const actorId = await getUserIdFromRequest(request);
        const body = (await request.json()) as { url?: string; db?: string; target?: string };
        const isSandbox = body.target === "sandbox";

        const url = String(body.url ?? "").trim();
        const dbName = String(body.db ?? "").trim();

        if (!url) {
            throw new Error("Odoo URL is required.");
        }
        if (!dbName) {
            throw new Error("Database is required.");
        }

        if (isSandbox) {
            await saveOdooSandboxSettings({ url, db: dbName, updatedBy: actorId });
            await recordActivity(actorId, request, { action: "Changed the sandbox Odoo URL / database", category: "settings", detail: `${url} · ${dbName}` });
            return NextResponse.json({ settings: { url, db: dbName } });
        }

        await saveOdooSystemSettings({ url, db: dbName, updatedBy: actorId });
        await recordActivity(actorId, request, { action: "Changed the Odoo URL / database", category: "settings", detail: `${url} · ${dbName}` });

        return NextResponse.json({ settings: { url, db: dbName } });
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to save system settings" },
            { status: 400 }
        );
    }
}
