import { NextResponse } from "next/server";
import { runWithCompanyIds, saveQuotationFromCart, type QuotationCartLine } from "@/lib/server/odoo-client";
import { recordActivity } from "@/lib/server/activity-log";
import { getCustomerTagScope, getIncludeUnassigned } from "@/lib/server/salesperson-scope";
import { getUserRoleFromRequest, getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";

/** Saves the cart back onto an existing, unlocked quotation (it keeps its number). */
export async function POST(request: Request) {
    try {
        const { userId, credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const body = (await request.json().catch(() => ({}))) as { orderId?: number; invoicingType?: string; lines?: QuotationCartLine[] };
        const lines = (Array.isArray(body.lines) ? body.lines : []).map((line) => ({
            lineId: line.lineId ? Number(line.lineId) : undefined,
            productId: Number(line.productId),
            quantity: Number(line.quantity),
            description: typeof line.description === "string" ? line.description : undefined,
            companyId: line.companyId ? Number(line.companyId) : null,
            priceUnit: line.priceUnit === undefined || line.priceUnit === null ? undefined : Number(line.priceUnit),
            quantId: line.quantId && Number(line.quantId) > 0 ? Number(line.quantId) : undefined,
            lotName: typeof line.lotName === "string" ? line.lotName : undefined,
        }));
        const result = await runWithCompanyIds(companyIds, async () =>
            saveQuotationFromCart(
                credentials,
                Number(body.orderId),
                { invoicingType: body.invoicingType === "cash" || body.invoicingType === "credit" ? body.invoicingType : undefined, lines },
                { includeUnassigned: await getIncludeUnassigned(request), tagFilter: await getCustomerTagScope(request), createdByOnly: (await getUserRoleFromRequest(request)) === "customer_service" }
            )
        );
        await recordActivity(userId, request, { action: "Edited a quotation", category: "write", target: result.order.name, detail: `${lines.length} line(s)` });
        return NextResponse.json(result);
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to save the quotation" }, { status: 400 });
    }
}
