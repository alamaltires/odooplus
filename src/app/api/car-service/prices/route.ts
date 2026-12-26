import { NextResponse } from "next/server";
import { getPricelistPrices } from "@/lib/server/odoo-client";
import { getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";
import { assertCarServiceAccess, getCarServiceConfig } from "@/lib/server/car-service-store";
import { resolveCarServiceCompanyId } from "@/lib/server/car-service-company";

/** Tire prices from the Car Service company's Retail pricelist (never the product's sales price). */
export async function POST(request: Request) {
    try {
        const { userId, credentials } = await getOdooCredentialsFromRequest(request);
        await assertCarServiceAccess(userId);
        const body = (await request.json()) as { productIds?: number[] };
        const config = await getCarServiceConfig();
        const companyId = await resolveCarServiceCompanyId(credentials, config);
        const result = await getPricelistPrices(credentials, {
            companyId,
            pricelistId: config.pricelistId,
            productIds: Array.isArray(body.productIds) ? body.productIds.slice(0, 100) : [],
        });
        return NextResponse.json(result);
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load prices" }, { status: 400 });
    }
}
