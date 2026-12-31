import { NextResponse } from "next/server";
import { getTransitPurchaseOrder, runWithCompanyIds, searchPurchaseOrders, searchTransitProducts } from "@/lib/server/odoo-client";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";
import { assertTransitAccess } from "@/lib/server/transit-store";

/** Odoo lookups for Transit Orders Costing: find purchase orders, read one as it is, search products with their CBM. */
export async function POST(request: Request) {
    try {
        const { userId, credentials } = await getOdooCredentialsFromRequest(request);
        await assertTransitAccess(userId);
        const companyIds = await getCompanyIdsFromRequest(request);
        const body = (await request.json()) as { action?: string; query?: string; purchaseOrderId?: number };
        if (body.action === "po-search") {
            const result = await runWithCompanyIds(companyIds, () => searchPurchaseOrders(credentials, String(body.query ?? ""), { limit: 20 }));
            return NextResponse.json({ purchaseOrders: result.purchaseOrders });
        }
        if (body.action === "po-import") {
            const id = Number(body.purchaseOrderId);
            if (!(id > 0)) throw new Error("Choose a purchase order.");
            return NextResponse.json({ purchaseOrder: await runWithCompanyIds(companyIds, () => getTransitPurchaseOrder(credentials, id)) });
        }
        if (body.action === "products") {
            const query = String(body.query ?? "").trim();
            if (query.length < 2) return NextResponse.json({ products: [] });
            return NextResponse.json({ products: await runWithCompanyIds(companyIds, () => searchTransitProducts(credentials, query)) });
        }
        throw new Error("Unknown request.");
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Odoo request failed" }, { status: 400 });
    }
}
