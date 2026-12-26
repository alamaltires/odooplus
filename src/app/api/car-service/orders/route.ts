import { NextResponse } from "next/server";
import { getUserIdFromRequest } from "@/lib/server/auth-helpers";
import { assertCarServiceAccess, createJobOrder, listJobOrders } from "@/lib/server/car-service-store";
import { recordActivity } from "@/lib/server/activity-log";
import type { JobOrderInput } from "@/lib/car-service-types";

export async function GET(request: Request) {
    try {
        const userId = await getUserIdFromRequest(request);
        await assertCarServiceAccess(userId);
        const url = new URL(request.url);
        const orders = await listJobOrders({
            query: url.searchParams.get("q") ?? "",
            status: url.searchParams.get("status") ?? "",
            limit: Number(url.searchParams.get("limit")) || 200,
        });
        return NextResponse.json({ orders });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load job orders" }, { status: 400 });
    }
}

export async function POST(request: Request) {
    try {
        const userId = await getUserIdFromRequest(request);
        const { name } = await assertCarServiceAccess(userId);
        const body = (await request.json()) as { order?: JobOrderInput };
        if (!body.order) throw new Error("Missing job order.");
        const order = await createJobOrder(body.order, userId, name);
        await recordActivity(userId, request, { action: "Created a job order", category: "write", target: order.number, detail: order.vehicle.plate });
        return NextResponse.json({ order });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to save the job order" }, { status: 400 });
    }
}
