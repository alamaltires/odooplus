import { NextResponse } from "next/server";
import { createCustomerFromJob, findCustomerMatches } from "@/lib/server/odoo-client";
import { getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";
import { assertCarServiceAccess } from "@/lib/server/car-service-store";
import { recordActivity } from "@/lib/server/activity-log";

/** Find Odoo customers matching a job order's phone or name, or create a new one from it. */
export async function POST(request: Request) {
    try {
        const { userId, credentials } = await getOdooCredentialsFromRequest(request);
        await assertCarServiceAccess(userId);
        const body = (await request.json()) as { action?: string; name?: string; phone?: string };
        const name = String(body.name ?? "").trim();
        const phone = String(body.phone ?? "").trim();
        if (body.action === "create") {
            if (!name) throw new Error("The customer needs a name.");
            const customer = await createCustomerFromJob(credentials, { name, phone });
            await recordActivity(userId, request, { action: "Created an Odoo customer from a job order", category: "write", target: customer.name, detail: String(customer.id) });
            return NextResponse.json({ customer });
        }
        return NextResponse.json({ matches: await findCustomerMatches(credentials, { phone, name }) });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Customer lookup failed" }, { status: 400 });
    }
}
