import { NextResponse } from "next/server";
import { getUserIdFromRequest } from "@/lib/server/auth-helpers";
import { assertTransitAccess, canEditTransitConfig, getTransitConfig, saveTransitConfig } from "@/lib/server/transit-store";
import { recordActivity } from "@/lib/server/activity-log";
import type { TransitConfig } from "@/lib/transit-costing";

export async function GET(request: Request) {
    try {
        const { role } = await assertTransitAccess(await getUserIdFromRequest(request));
        return NextResponse.json({ config: await getTransitConfig(), canEdit: canEditTransitConfig(role) });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the configuration" }, { status: 400 });
    }
}

export async function PUT(request: Request) {
    try {
        const userId = await getUserIdFromRequest(request);
        const { role } = await assertTransitAccess(userId);
        if (!canEditTransitConfig(role)) throw new Error("Only an admin can change the configuration.");
        const body = (await request.json()) as { config?: Partial<TransitConfig> };
        const config = await saveTransitConfig(body.config ?? {}, userId);
        await recordActivity(userId, request, { action: "Changed the Transit Orders Costing configuration", category: "write", target: "transit-orders", detail: "" });
        return NextResponse.json({ config });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to save the configuration" }, { status: 400 });
    }
}
