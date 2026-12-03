import { NextResponse } from "next/server";
import { updateMyQuotationLines, runWithCompanyIds, type QuotationLineEdit } from "@/lib/server/odoo-client";
import { recordActivity } from "@/lib/server/activity-log";
import { getCustomerTagScope, getIncludeUnassigned } from "@/lib/server/salesperson-scope";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";

/** Edits the lines of one of the signed-in user's own unlocked quotations. */
export async function POST(request: Request) {
    try {
        const { userId, credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const { orderId, edits } = (await request.json().catch(() => ({}))) as { orderId?: number; edits?: QuotationLineEdit[] };
        const includeUnassigned = await getIncludeUnassigned(request);
        const tagFilter = await getCustomerTagScope(request);
        const clean = (Array.isArray(edits) ? edits : []).map((edit) => ({
            lineId: Number(edit.lineId),
            quantity: edit.quantity === undefined ? undefined : Number(edit.quantity),
            priceUnit: edit.priceUnit === undefined ? undefined : Number(edit.priceUnit),
            discount: edit.discount === undefined ? undefined : Number(edit.discount),
            remove: edit.remove === true,
        }));
        const order = await runWithCompanyIds(companyIds, () => updateMyQuotationLines(credentials, Number(orderId), clean, { includeUnassigned, tagFilter }));
        await recordActivity(userId, request, { action: "Edited a quotation", category: "write", target: order.name, detail: `${clean.length} line change(s)` });
        return NextResponse.json({ order });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to update the quotation" }, { status: 400 });
    }
}
