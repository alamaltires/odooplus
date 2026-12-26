import { NextResponse } from "next/server";
import { listCompanyPricelists } from "@/lib/server/odoo-client";
import { getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";
import { assertCarServiceAccess, getCarServiceConfig } from "@/lib/server/car-service-store";
import { resolveCarServiceCompanyId } from "@/lib/server/car-service-company";

export async function GET(request: Request) {
    try {
        const { userId, credentials } = await getOdooCredentialsFromRequest(request);
        await assertCarServiceAccess(userId);
        const config = await getCarServiceConfig();
        const companyId = await resolveCarServiceCompanyId(credentials, config);
        return NextResponse.json({ pricelists: await listCompanyPricelists(credentials, companyId) });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load pricelists" }, { status: 400 });
    }
}
