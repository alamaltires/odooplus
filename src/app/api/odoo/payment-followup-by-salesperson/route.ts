import { NextResponse } from "next/server";
import { getPaymentFollowupForSalesperson, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";
import { resolveSalespersonId } from "@/lib/server/salesperson-scope";

export async function POST(request: Request) {
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const { salespersonId, asOfDate, dateBasis, agingSystem, currency } = (await request.json()) as {
            salespersonId: number;
            asOfDate?: string;
            dateBasis?: "due" | "invoice";
            agingSystem?: "day" | "month";
            currency?: string;
        };

        const scopedSalespersonId = await resolveSalespersonId(request, credentials, salespersonId);
        const report = await runWithCompanyIds(companyIds, () =>
            getPaymentFollowupForSalesperson(credentials, { salespersonId: scopedSalespersonId, asOfDate, dateBasis, agingSystem, currency })
        );

        return NextResponse.json(report);
    } catch (error) {
        return NextResponse.json(
            {
                error:
                    error instanceof Error
                        ? error.message
                        : "Failed to load payment followup report",
            },
            { status: 400 }
        );
    }
}
