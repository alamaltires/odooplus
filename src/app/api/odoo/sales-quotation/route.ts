import { NextResponse } from "next/server";
import { createSalesQuotations, isCustomerInTagScope, runWithCompanyIds } from "@/lib/server/odoo-client";
import type { SalesQuotationLine } from "@/lib/server/odoo-client";
import { recordActivity } from "@/lib/server/activity-log";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";
import { assertCustomerInScope, getCustomerTagScope, getIncludeUnassigned, getOwnSalespersonScope } from "@/lib/server/salesperson-scope";

export async function POST(request: Request) {
    try {
        const { userId, credentials } = await getOdooCredentialsFromRequest(request);
        const ownUserId = await getOwnSalespersonScope(request, credentials);
        const companyIds = await getCompanyIdsFromRequest(request);
        const body = (await request.json()) as { customerId?: number; invoicingType?: string; lines?: SalesQuotationLine[] };

        const customerId = Number(body.customerId);
        if (!Number.isFinite(customerId) || customerId <= 0) {
            throw new Error("Select a customer first.");
        }
        await assertCustomerInScope(ownUserId, credentials, customerId, await getIncludeUnassigned(request));
        if (!(await isCustomerInTagScope(credentials, customerId, await getCustomerTagScope(request)))) {
            throw new Error("This customer is outside your customer tag permission.");
        }

        const { orders: quotations, warnings } = await runWithCompanyIds(companyIds, () =>
            createSalesQuotations(credentials, {
                customerId,
                invoicingType: body.invoicingType === "cash" || body.invoicingType === "credit" ? body.invoicingType : undefined,
                lines: Array.isArray(body.lines)
                    ? body.lines.map((line) => ({
                          productId: Number(line.productId),
                          quantity: Number(line.quantity),
                          description: typeof line.description === "string" ? line.description : undefined,
                          companyId: line.companyId ? Number(line.companyId) : null,
                          priceUnit: line.priceUnit === undefined || line.priceUnit === null ? undefined : Number(line.priceUnit),
                          quantId: line.quantId ? Number(line.quantId) : undefined,
                          lotName: typeof line.lotName === "string" ? line.lotName : undefined,
                      }))
                    : [],
            })
        );

        await recordActivity(userId, request, {
            action: "Created a quotation",
            category: "write",
            target: quotations.map((quotation) => quotation.name).join(", "),
            detail: `customerId: ${customerId}, ${Array.isArray(body.lines) ? body.lines.length : 0} line(s)`,
        });
        return NextResponse.json({ quotations, warnings });
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to create quotation" },
            { status: 400 }
        );
    }
}
