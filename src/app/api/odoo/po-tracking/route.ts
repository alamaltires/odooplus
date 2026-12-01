import { NextResponse } from "next/server";
import { getImportedPurchaseOrdersForTracking, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest, getUserRoleFromRequest } from "@/lib/server/auth-helpers";

export async function POST(request: Request) {
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const body = (await request.json().catch(() => ({}))) as { includeReceived?: boolean; fresh?: boolean };

        const data = await runWithCompanyIds(companyIds, () =>
            getImportedPurchaseOrdersForTracking(credentials, { includeReceived: Boolean(body.includeReceived), fresh: Boolean(body.fresh) })
        );
        // Vendor names are for purchasing and admins only; they are removed here, not just hidden on screen.
        const role = await getUserRoleFromRequest(request);
        if (role !== "admin" && role !== "purchase") {
            return NextResponse.json({ ...data, orders: data.orders.map((order) => ({ ...order, vendorName: "" })) });
        }
        return NextResponse.json(data);
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to load imported purchase orders" },
            { status: 400 }
        );
    }
}
