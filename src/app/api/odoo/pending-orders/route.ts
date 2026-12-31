import { NextResponse } from "next/server";
import { getPendingOrders, runWithCompanyIds } from "@/lib/server/odoo-client";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";

const PENDING_ORDERS_DISABLED = true as boolean;

export async function POST(request: Request) {
    // Pending Orders is switched off for everyone (see DISABLED_APP_PREFIXES in app-permissions).
    if (PENDING_ORDERS_DISABLED) return NextResponse.json({ error: "Pending Orders has been disabled." }, { status: 410 });
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const orders = await runWithCompanyIds(companyIds, () => getPendingOrders(credentials));
        return NextResponse.json({ orders });
    } catch (error) {
        return NextResponse.json(
            {
                error:
                    error instanceof Error ? error.message : "Failed to load pending orders",
            },
            { status: 400 }
        );
    }
}
