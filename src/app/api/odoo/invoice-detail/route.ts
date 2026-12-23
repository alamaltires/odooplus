import { NextResponse } from "next/server";
import { getMyInvoiceDetails, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCustomerTagScope, getIncludeUnassigned, getOwnSalespersonScope, getSeeAllDocuments } from "@/lib/server/salesperson-scope";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";

/**
 * One posted invoice / credit note, for the Payment Follow-up report. Salespeople are still limited
 * to their own invoices and customer tags; every other role can open any salesperson's invoice.
 */
export async function POST(request: Request) {
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const ownUserId = await getOwnSalespersonScope(request, credentials);
        const companyIds = await getCompanyIdsFromRequest(request);
        const { invoiceId } = (await request.json().catch(() => ({}))) as { invoiceId?: number };
        const includeUnassigned = await getIncludeUnassigned(request);
        const tagFilter = await getCustomerTagScope(request);
        const seeAll = await getSeeAllDocuments(request);
        const invoice = await runWithCompanyIds(companyIds, () =>
            getMyInvoiceDetails(credentials, Number(invoiceId), { includeUnassigned, tagFilter, anySalesperson: ownUserId === null || seeAll })
        );
        return NextResponse.json({ invoice });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the invoice" }, { status: 400 });
    }
}
