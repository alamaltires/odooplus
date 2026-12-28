import { NextResponse } from "next/server";
import { getProductsPerformanceReport, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";

export async function POST(request: Request) {
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const body = (await request.json()) as {
            purchaseOrderId?: number | null;
            productId?: number | null;
            productIds?: number[];
            brandId?: number | null;
            categoryId?: number | null;
            categoryIds?: number[];
            originIds?: number[];
            rimIds?: number[];
            widthValues?: string[];
            ratioValues?: string[];
            startDate: string;
            endDate: string;
            dateBasis?: "order" | "transaction" | null;
        };

        const report = await runWithCompanyIds(companyIds, () =>
            getProductsPerformanceReport(credentials, body)
        );
        return NextResponse.json(report);
    } catch (error) {
        return NextResponse.json(
            {
                error:
                    error instanceof Error
                        ? error.message
                        : "Failed to generate products performance report",
            },
            { status: 400 }
        );
    }
}
