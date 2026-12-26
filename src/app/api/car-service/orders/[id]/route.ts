import { NextResponse } from "next/server";
import { getUserIdFromRequest } from "@/lib/server/auth-helpers";
import { assertCarServiceAccess, editJobOrder, getJobOrder, updateJobOrder } from "@/lib/server/car-service-store";
import type { JobOrderInput } from "@/lib/car-service-types";
import { recordActivity } from "@/lib/server/activity-log";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
    try {
        const userId = await getUserIdFromRequest(request);
        await assertCarServiceAccess(userId);
        const order = await getJobOrder((await context.params).id);
        if (!order) throw new Error("Job order not found.");
        return NextResponse.json({ order });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the job order" }, { status: 400 });
    }
}

export async function PATCH(request: Request, context: RouteContext) {
    try {
        const userId = await getUserIdFromRequest(request);
        const { name } = await assertCarServiceAccess(userId);
        const body = (await request.json()) as { status?: unknown; postChecks?: unknown; odooCustomerId?: unknown; odooCustomerName?: unknown };
        const order = await updateJobOrder((await context.params).id, body, name);
        await recordActivity(userId, request, { action: "Updated a job order", category: "write", target: order.number, detail: String(body.status ?? "") });
        return NextResponse.json({ order });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to update the job order" }, { status: 400 });
    }
}

/** Reopen and edit: replaces the content of a saved job order (not allowed once it is in Odoo). */
export async function PUT(request: Request, context: RouteContext) {
    try {
        const userId = await getUserIdFromRequest(request);
        const { name } = await assertCarServiceAccess(userId);
        const body = (await request.json()) as { order?: JobOrderInput };
        if (!body.order) throw new Error("Missing job order.");
        const order = await editJobOrder((await context.params).id, body.order, name);
        await recordActivity(userId, request, { action: "Edited a job order", category: "write", target: order.number, detail: order.vehicle.plate });
        return NextResponse.json({ order });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to save the job order" }, { status: 400 });
    }
}
