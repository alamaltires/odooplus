import { NextResponse } from "next/server";
import { getJobOrderByToken, toPublicOrder } from "@/lib/server/car-service-store";

/** The customer's view of a job card, opened from the WhatsApp link. The long random token is the only key. */
export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
    try {
        const order = await getJobOrderByToken((await context.params).token);
        if (!order) return NextResponse.json({ error: "This job card was not found." }, { status: 404 });
        return NextResponse.json({ order: toPublicOrder(order) });
    } catch {
        return NextResponse.json({ error: "Could not load this job card." }, { status: 400 });
    }
}
