import { NextResponse } from "next/server";
import { confirmMyOrder, runWithCompanyIds } from "@/lib/server/odoo-client";
import { recordActivity } from "@/lib/server/activity-log";
import { getCustomerTagScope, getIncludeUnassigned } from "@/lib/server/salesperson-scope";
import { getUserRoleFromRequest, getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";

/** Confirms one of the signed-in user's own quotations, turning it into a sales order. */
export async function POST(request: Request) {
    try {
        const { userId, credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const { orderId } = (await request.json().catch(() => ({}))) as { orderId?: number };
        const includeUnassigned = await getIncludeUnassigned(request);
        const tagFilter = await getCustomerTagScope(request);
        const createdByOnly = (await getUserRoleFromRequest(request)) === "customer_service";
        const order = await runWithCompanyIds(companyIds, () => confirmMyOrder(credentials, Number(orderId), { includeUnassigned, tagFilter, createdByOnly }));
        await recordActivity(userId, request, { action: "Confirmed a sales order", category: "write", target: order.name, detail: `customer: ${order.customer}` });
        return NextResponse.json({ order });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to confirm the order" }, { status: 400 });
    }
}
