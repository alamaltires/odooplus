import { NextResponse } from "next/server";
import { getQuotationForCart, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCustomerTagScope, getIncludeUnassigned } from "@/lib/server/salesperson-scope";
import { getUserRoleFromRequest, getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";

/** Reads one of the signed-in user's own unlocked quotations so it can be loaded into the cart. */
export async function POST(request: Request) {
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const { orderId } = (await request.json().catch(() => ({}))) as { orderId?: number };
        const quotation = await runWithCompanyIds(companyIds, async () =>
            getQuotationForCart(credentials, Number(orderId), { includeUnassigned: await getIncludeUnassigned(request), tagFilter: await getCustomerTagScope(request), createdByOnly: (await getUserRoleFromRequest(request)) === "customer_service" })
        );
        return NextResponse.json({ quotation });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the quotation" }, { status: 400 });
    }
}
