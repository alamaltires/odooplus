import { NextResponse } from "next/server";
import { getCustomerReport, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";
import { assertCustomerInScope, getIncludeUnassigned, getOwnSalespersonScope } from "@/lib/server/salesperson-scope";

export async function POST(request: Request) {
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const ownUserId = await getOwnSalespersonScope(request, credentials);
        const companyIds = await getCompanyIdsFromRequest(request);
        const { customerId, startDate, endDate } = (await request.json()) as { customerId: number; startDate?: string; endDate?: string };
        await assertCustomerInScope(ownUserId, credentials, customerId, await getIncludeUnassigned(request));

        const report = await runWithCompanyIds(companyIds, () => getCustomerReport(credentials, customerId, startDate && endDate ? { startDate, endDate } : undefined));
        return NextResponse.json(report);
    } catch (error) {
        return NextResponse.json(
            {
                error:
                    error instanceof Error
                        ? error.message
                        : "Failed to load customer report",
            },
            { status: 400 }
        );
    }
}
