import { NextResponse } from "next/server";
import { createSalesQuotations, runWithCompanyIds, writeSaleOrderDetails } from "@/lib/server/odoo-client";
import { resolveCarServiceCompanyId } from "@/lib/server/car-service-company";
import type { SalesQuotationLine } from "@/lib/server/odoo-client";
import { getOdooCredentialsFromRequest, getOdooSystemSettings } from "@/lib/server/auth-helpers";
import { assertCarServiceAccess, getCarServiceConfig, getJobOrder, updateJobOrder } from "@/lib/server/car-service-store";
import { recordActivity } from "@/lib/server/activity-log";

type RouteContext = { params: Promise<{ id: string }> };

/** Turns the job order into an Odoo sales order (quotation) in the shop's company. */
export async function POST(request: Request, context: RouteContext) {
    try {
        const { userId, credentials } = await getOdooCredentialsFromRequest(request);
        const { name: byName } = await assertCarServiceAccess(userId);
        const body = (await request.json().catch(() => ({}))) as { invoicingType?: string };
        const order = await getJobOrder((await context.params).id);
        if (!order) throw new Error("Job order not found.");
        if (order.odoo) throw new Error(`Already converted to ${order.odoo.name}.`);
        if (!order.customer.odooCustomerId) throw new Error("Link an Odoo customer to this job order first.");

        // The sales order always goes to the Car Service company.
        const config = await getCarServiceConfig();
        const companyId = await resolveCarServiceCompanyId(credentials, config);

        const warnings: string[] = [];
        const lines: SalesQuotationLine[] = [];
        for (const tire of order.tires) {
            lines.push({ productId: tire.productId, quantity: tire.qty, priceUnit: tire.price, companyId });
        }
        for (const service of order.services) {
            if (!service.odooProductId) {
                warnings.push(`"${service.label}" has no Odoo product in Config, so it was left out of the sales order.`);
                continue;
            }
            lines.push({
                productId: service.odooProductId,
                quantity: service.qty,
                priceUnit: service.price,
                description: `${service.label} - ${order.vehicle.plate} (${order.number})`,
                companyId,
            });
        }
        if (lines.length === 0) throw new Error("Nothing to send to Odoo: no tires, and no service is linked to an Odoo product.");

        const result = await runWithCompanyIds([companyId], () =>
            createSalesQuotations(credentials, {
                customerId: order.customer.odooCustomerId as number,
                invoicingType: body.invoicingType === "cash" || body.invoicingType === "credit" ? body.invoicingType : undefined,
                lines,
            })
        );
        const created = result.orders[0];

        // Put the car and the job card on the sales order, so whoever opens it in Odoo knows what it is for.
        const vehicle = order.vehicle;
        try {
            await writeSaleOrderDetails(credentials, {
                orderId: created.id,
                companyId,
                clientRef: `${order.number} · ${vehicle.plate}`,
                noteLines: [
                    `Job card ${order.number} (${order.shop.name})`,
                    `Vehicle: ${vehicle.plate}${[vehicle.make, vehicle.model, vehicle.year].filter(Boolean).length ? ` · ${[vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(" ")}` : ""}`,
                    ...(vehicle.odometer !== null ? [`Odometer: ${vehicle.odometer.toLocaleString("en-US")} km`] : []),
                    `Customer WhatsApp: +${order.customer.phone}`,
                    ...(order.notes ? [`Notes: ${order.notes}`] : []),
                ],
            });
        } catch (error) {
            warnings.push(`The sales order was created, but its reference and note could not be written: ${error instanceof Error ? error.message : "unknown error"}`);
        }

        const system = await getOdooSystemSettings().catch(() => null);
        const url = system?.url ? `${system.url.replace(/\/+$/, "")}/web#id=${created.id}&model=sale.order&view_type=form` : undefined;
        const updated = await updateJobOrder(order.id, { odoo: { orderId: created.id, name: created.name, ...(url ? { url } : {}) } }, byName);
        await recordActivity(userId, request, { action: "Converted a job order to a sales order", category: "write", target: order.number, detail: created.name });
        return NextResponse.json({ order: updated, warnings: [...warnings, ...result.warnings] });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to convert the job order" }, { status: 400 });
    }
}
