import { NextResponse } from "next/server";
import { getPaymentTracking, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";
import { assertPaymentTrackingAccess } from "@/lib/server/payment-access";

export const maxDuration = 90;

export async function POST(request: Request) {
    try {
        await assertPaymentTrackingAccess(request);
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const body = (await request.json().catch(() => ({}))) as { poAnchor?: string; includeOrders?: boolean; includeDrafts?: boolean };
        const result = await runWithCompanyIds(companyIds, () =>
            getPaymentTracking(credentials, {
                poAnchor: body.poAnchor === "order" ? "order" : "arrival",
                includeOrders: body.includeOrders !== false,
                includeDrafts: body.includeDrafts !== false,
            })
        );
        return NextResponse.json(result);
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load vendor payments" }, { status: 400 });
    }
}
