import { NextResponse } from "next/server";
import { getUserIdFromRequest } from "@/lib/server/auth-helpers";
import { assertCarServiceAccess, lookupPreviousJob } from "@/lib/server/car-service-store";

/** Finds the newest earlier job for a phone number or plate, to prefill returning customers. */
export async function GET(request: Request) {
    try {
        const userId = await getUserIdFromRequest(request);
        await assertCarServiceAccess(userId);
        const order = await lookupPreviousJob(new URL(request.url).searchParams.get("q") ?? "");
        return NextResponse.json({ match: order ? { customer: order.customer, vehicle: order.vehicle } : null });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Lookup failed" }, { status: 400 });
    }
}
