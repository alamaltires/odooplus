import { NextResponse } from "next/server";
import { getUserIdFromRequest } from "@/lib/server/auth-helpers";
import { assertCarServiceAccess, getCarServiceConfig, saveCarServiceConfig } from "@/lib/server/car-service-store";
import { ensureCarServiceCompany } from "@/lib/server/car-service-company";
import { recordActivity } from "@/lib/server/activity-log";

export async function GET(request: Request) {
    try {
        const userId = await getUserIdFromRequest(request);
        const [{ role }, loaded] = await Promise.all([assertCarServiceAccess(userId), getCarServiceConfig()]);
        const config = await ensureCarServiceCompany(request, loaded);
        return NextResponse.json({ config, canEdit: role === "admin" || role === "manager" });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the configuration" }, { status: 400 });
    }
}

export async function PUT(request: Request) {
    try {
        const userId = await getUserIdFromRequest(request);
        const { role } = await assertCarServiceAccess(userId);
        if (role !== "admin" && role !== "manager") throw new Error("Only an admin can change the Car Service configuration.");
        const body = (await request.json()) as { config?: Parameters<typeof saveCarServiceConfig>[0] };
        const config = await saveCarServiceConfig(body.config ?? {}, userId);
        await recordActivity(userId, request, { action: "Changed the Car Service configuration", category: "write", target: "car-service", detail: "" });
        return NextResponse.json({ config });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to save the configuration" }, { status: 400 });
    }
}
