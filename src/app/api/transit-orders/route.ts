import { NextResponse } from "next/server";
import { getUserIdFromRequest } from "@/lib/server/auth-helpers";
import { assertTransitAccess, createTransitOrder, listTransitOrders } from "@/lib/server/transit-store";
import { recordActivity } from "@/lib/server/activity-log";
import type { TransitOrderInput } from "@/lib/transit-costing";

export async function GET(request: Request) {
    try {
        await assertTransitAccess(await getUserIdFromRequest(request));
        return NextResponse.json({ orders: await listTransitOrders() });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the orders" }, { status: 400 });
    }
}

export async function POST(request: Request) {
    try {
        const userId = await getUserIdFromRequest(request);
        const { name } = await assertTransitAccess(userId);
        const body = (await request.json()) as { order?: Partial<TransitOrderInput> };
        if (!body.order) throw new Error("Missing order.");
        const order = await createTransitOrder(body.order, userId, name);
        await recordActivity(userId, request, { action: "Created a transit costing order", category: "write", target: order.title || order.odooPoName || order.id, detail: order.source });
        return NextResponse.json({ order });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to save the order" }, { status: 400 });
    }
}
