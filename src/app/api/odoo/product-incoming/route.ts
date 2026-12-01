import { NextResponse } from "next/server";
import { getImportedPurchaseOrdersForTracking, getProductIncoming, runWithCompanyIds, type ProductIncomingShipment } from "@/lib/server/odoo-client";
import { getCompanyIdsFromRequest, getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";
import { getSavedPoTracking } from "@/lib/server/po-tracking-saved";

type SavedTracking = {
    status?: string;
    destination?: { arrival?: string } | null;
    transshipments?: Array<{ name?: string; arrival?: string }>;
    containers?: Array<{ events?: Array<{ isActual?: boolean; description?: string }> }>;
};

const validDate = (value: string | undefined | null) => (value && !Number.isNaN(new Date(value).getTime()) ? value : "");

/** Same idea as the PO Tracking page: the carrier's arrival at the destination, else the last announced stop. */
function trackedEta(tracking: SavedTracking): string {
    const destination = validDate(tracking.destination?.arrival);
    if (destination) return destination;
    const stop = [...(tracking.transshipments ?? [])].reverse().find((item) => validDate(item.arrival));
    return stop ? validDate(stop.arrival) : "";
}

/** The shipment has already reached the destination port (or been delivered), so its date is no longer an estimate. */
function hasArrived(tracking: SavedTracking): boolean {
    if ((tracking.status ?? "").toUpperCase().includes("DELIVER")) return true;
    const actual = (tracking.containers ?? []).flatMap((container) => container.events ?? []).filter((event) => event.isActual);
    return actual.some((event) => /Arrival at Port of Discharg|Unloaded.*Discharg|Empty Container Returned|Delivery to Consignee/i.test(event.description ?? ""));
}

/**
 * Incoming purchase shipments (open quantity per PO) for one product. The estimated arrival comes from the
 * PO Tracking records we saved from the carrier API (by B/L); the PO's own expected date is only the fallback.
 * Vendors are never exposed here.
 */
export async function POST(request: Request) {
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const companyIds = await getCompanyIdsFromRequest(request);
        const { productId } = (await request.json()) as { productId: number };
        const shipments = await runWithCompanyIds(companyIds, () => getProductIncoming(credentials, Number(productId)));

        let enriched: ProductIncomingShipment[] = shipments;
        try {
            const [{ orders }, saved] = await Promise.all([
                runWithCompanyIds(companyIds, () => getImportedPurchaseOrdersForTracking(credentials)),
                getSavedPoTracking(),
            ]);
            const orderById = new Map(orders.map((order) => [order.id, order]));
            enriched = shipments.map((shipment) => {
                const blNumbers = Array.from(new Set((orderById.get(shipment.orderId)?.containers ?? []).map((container) => container.blNumber).filter(Boolean)));
                const tracked = blNumbers
                    .map((bl) => ({ bl, tracking: saved.tracked[bl] as SavedTracking | undefined }))
                    .map(({ bl, tracking }) => ({ bl, date: tracking ? trackedEta(tracking) : "", arrived: tracking ? hasArrived(tracking) : false }))
                    .filter((item) => item.date);
                if (tracked.length === 0) return { ...shipment, etaSource: "po" as const, blNumbers };
                const earliest = [...tracked].sort((a, b) => a.date.localeCompare(b.date))[0];
                return { ...shipment, expectedDate: earliest.date, etaSource: "tracking" as const, arrived: tracked.every((item) => item.arrived), blNumbers };
            });
        } catch {
            // PO Tracking data unavailable: the PO's own expected dates still show.
        }
        enriched.sort((a, b) => (a.expectedDate || "9999").localeCompare(b.expectedDate || "9999") || a.orderName.localeCompare(b.orderName));
        return NextResponse.json({ shipments: enriched });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the incoming shipments" }, { status: 400 });
    }
}
