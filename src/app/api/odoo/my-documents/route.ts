import { NextResponse } from "next/server";
import { getMyDocuments, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCustomerTagScope, getIncludeUnassigned, getSeeAllDocuments } from "@/lib/server/salesperson-scope";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";

/** The signed-in user's own sales orders or invoices (plus unassigned customers' ones, when allowed in their permissions). */
export async function POST(request: Request) {
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const body = (await request.json().catch(() => ({}))) as { kind?: string; status?: string; search?: string; limit?: number; offset?: number; sortKey?: string; sortDir?: string };
        const kind = body.kind === "invoices" ? "invoices" : body.kind === "quotations" ? "quotations" : "orders";

        const includeUnassigned = await getIncludeUnassigned(request);
        const tagFilter = await getCustomerTagScope(request);
        const seeAll = await getSeeAllDocuments(request);
        const result = await runWithCompanyIds(companyIds, () =>
            getMyDocuments(credentials, { kind, includeUnassigned, tagFilter, seeAll, status: body.status === "quotation" || body.status === "confirmed" || body.status === "cancelled" ? body.status : "all", search: body.search, limit: body.limit, offset: body.offset, sortKey: body.sortKey, sortDir: body.sortDir === "asc" ? "asc" : "desc" })
        );
        return NextResponse.json(result);
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load your documents" }, { status: 400 });
    }
}
