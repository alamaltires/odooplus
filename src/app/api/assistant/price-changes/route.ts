import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/server/firebase-admin";
import { getUserIdFromRequest, getUserRoleFromRequest } from "@/lib/server/auth-helpers";
import { recordActivity } from "@/lib/server/activity-log";
import { decidePriceChangeRequest, listPriceChangeRequests } from "@/lib/server/assistant/price-changes-store";

async function requireAdmin(request: Request) {
    const userId = await getUserIdFromRequest(request);
    if ((await getUserRoleFromRequest(request)) !== "admin") {
        throw new Error("Only admins can use the assistant.");
    }
    return userId;
}

export async function GET(request: Request) {
    try {
        await requireAdmin(request);
        return NextResponse.json({ requests: await listPriceChangeRequests() });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load requests" }, { status: 403 });
    }
}

export async function POST(request: Request) {
    try {
        const userId = await requireAdmin(request);
        const body = (await request.json()) as { id?: unknown; decision?: unknown; note?: unknown };
        if (typeof body.id !== "string" || (body.decision !== "approved" && body.decision !== "rejected")) {
            throw new Error("A request id and a decision are required.");
        }
        const email = String((await getAdminDb().collection("users").doc(userId).get()).data()?.email ?? "");
        const updated = await decidePriceChangeRequest({
            id: body.id,
            decision: body.decision,
            decidedByEmail: email,
            note: typeof body.note === "string" ? body.note : "",
        });
        await recordActivity(userId, request, {
            action: `${body.decision === "approved" ? "Approved" : "Rejected"} a price change request`,
            category: "write",
            target: updated.productName,
            detail: `${updated.currentPrice ?? "?"} -> ${updated.newPrice} ${updated.currency} (Odoo not changed)`,
        });
        return NextResponse.json({ request: updated });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to save the decision" }, { status: 400 });
    }
}
