import { NextResponse } from "next/server";
import { getUserIdFromRequest } from "@/lib/server/auth-helpers";
import { assertTransitAccess, deleteTransitOrder, getTransitOrder, updateTransitOrder } from "@/lib/server/transit-store";
import { recordActivity } from "@/lib/server/activity-log";
import type { TransitOrderInput } from "@/lib/transit-costing";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
    try {
        await assertTransitAccess(await getUserIdFromRequest(request));
        return NextResponse.json({ order: await getTransitOrder((await context.params).id) });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the order" }, { status: 400 });
    }
}

export async function PUT(request: Request, context: RouteContext) {
    try {
        const userId = await getUserIdFromRequest(request);
        await assertTransitAccess(userId);
        const body = (await request.json()) as { order?: Partial<TransitOrderInput> };
        if (!body.order) throw new Error("Missing order.");
        const order = await updateTransitOrder((await context.params).id, body.order);
        await recordActivity(userId, request, { action: "Updated a transit costing order", category: "write", target: order.title || order.odooPoName || order.id, detail: "" });
        return NextResponse.json({ order });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to save the order" }, { status: 400 });
    }
}

export async function DELETE(request: Request, context: RouteContext) {
    try {
        const userId = await getUserIdFromRequest(request);
        await assertTransitAccess(userId);
        const id = (await context.params).id;
        const order = await getTransitOrder(id);
        await deleteTransitOrder(id);
        await recordActivity(userId, request, { action: "Deleted a transit costing order", category: "write", target: order.title || order.odooPoName || id, detail: "" });
        return NextResponse.json({ ok: true });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to delete the order" }, { status: 400 });
    }
}
