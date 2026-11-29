import { NextResponse } from "next/server";
import { getCustomerActivityReport, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest, getUserRoleFromRequest } from "@/lib/server/auth-helpers";
import { assertCustomerInScope, getIncludeUnassigned, getOwnSalespersonScope } from "@/lib/server/salesperson-scope";

export async function POST(request: Request) {
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const role = await getUserRoleFromRequest(request);
        const ownUserId = await getOwnSalespersonScope(request, credentials);
        const companyIds = await getCompanyIdsFromRequest(request);
        const { customerId, startDate, endDate } = (await request.json()) as {
            customerId: number;
            startDate: string;
            endDate: string;
        };
        await assertCustomerInScope(ownUserId, credentials, customerId, await getIncludeUnassigned(request));

        const report = await runWithCompanyIds(companyIds, () =>
            getCustomerActivityReport(credentials, { customerId, startDate, endDate, includeCost: role !== "salesperson" })
        );
        return NextResponse.json(report);
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to load customer activity" },
            { status: 400 }
        );
    }
}
