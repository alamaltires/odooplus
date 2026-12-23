import { NextResponse } from "next/server";
import { getMyInvoiceDetails, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCustomerTagScope, getIncludeUnassigned, getSeeAllDocuments } from "@/lib/server/salesperson-scope";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";

/** Full details of one of the signed-in user's own posted invoices / credit notes. */
export async function POST(request: Request) {
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const { invoiceId } = (await request.json().catch(() => ({}))) as { invoiceId?: number };
        const includeUnassigned = await getIncludeUnassigned(request);
        const tagFilter = await getCustomerTagScope(request);
        const anySalesperson = await getSeeAllDocuments(request);
        const invoice = await runWithCompanyIds(companyIds, () => getMyInvoiceDetails(credentials, Number(invoiceId), { includeUnassigned, tagFilter, anySalesperson }));
        return NextResponse.json({ invoice });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the invoice" }, { status: 400 });
    }
}
