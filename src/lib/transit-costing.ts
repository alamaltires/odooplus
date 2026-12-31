/**
 * Transit Orders Costing: types, default configuration and the calculations.
 * Pure code (no React, no I/O) so the screens, the PDF and the server share it.
 *
 * Money is in one currency per order (USD by default). Every fee is added to the
 * products equally per unit: total fees / total units is the same amount on every tyre.
 */

export type TransitOrigin = "free-zone" | "immediate-transit";
export type FeeOrigin = "all" | TransitOrigin;
export type FeeStage = 1 | 2;

export type FeeDef = {
    id: string;
    label: string;
    labelAr: string;
    /** Stage 1 = costs until the goods are cleared; stage 2 = costs of moving them to a customer. */
    stage: FeeStage;
    /** Which orders this fee applies to ("all", or only free-zone / immediate transit ones). */
    origin: FeeOrigin;
    /** When on, the amount is per container and is multiplied by the number of containers. */
    perContainer: boolean;
    defaultAmount: number;
    enabled: boolean;
};

export type ContainerType = { id: string; label: string; capacityCbm: number; maxWeightKg: number };
export type CargoVehicle = { id: string; label: string; labelAr: string; defaultFee: number };
export type DeliveryTruck = { id: string; label: string; labelAr: string; capacityTons: number; fee: number };

export type TransitConfig = {
    currency: string;
    fees: FeeDef[];
    containers: ContainerType[];
    cargoVehicles: CargoVehicle[];
    deliveryTrucks: DeliveryTruck[];
    /** Border rule: the most one shipment may weigh to cross (tons). */
    borderMaxTons: number;
    /** Fee charged for each border shipment when the goods are split. */
    borderShipmentFee: number;
};

export const DEFAULT_CONFIG: TransitConfig = {
    currency: "USD",
    fees: [
        { id: "station", label: "Station Fee", labelAr: "رسوم المحطة", stage: 1, origin: "all", perContainer: false, defaultAmount: 0, enabled: true },
        { id: "tajreem", label: "Tajreem Fee", labelAr: "رسوم التجريم", stage: 1, origin: "all", perContainer: false, defaultAmount: 0, enabled: true },
        { id: "carPass", label: "Car Pass Fee", labelAr: "رسوم تصريح السيارة", stage: 1, origin: "all", perContainer: false, defaultAmount: 0, enabled: true },
        { id: "transitStamp", label: "Transit Stamp Fee", labelAr: "رسوم ختم الترانزيت", stage: 1, origin: "all", perContainer: false, defaultAmount: 0, enabled: true },
        { id: "yard", label: "Yard Fee", labelAr: "رسوم الساحة", stage: 1, origin: "all", perContainer: false, defaultAmount: 0, enabled: true },
        { id: "freeZoneEntry", label: "FreeZone Entry Fee", labelAr: "رسوم دخول المنطقة الحرة", stage: 1, origin: "free-zone", perContainer: false, defaultAmount: 0, enabled: true },
        { id: "customsEscort", label: "Customs Escort Fee", labelAr: "رسوم مرافقة الجمارك", stage: 1, origin: "all", perContainer: false, defaultAmount: 0, enabled: true },
        { id: "demurrage", label: "Demurrage Fee", labelAr: "رسوم تأخير الحاويات (ديمرج)", stage: 1, origin: "all", perContainer: false, defaultAmount: 0, enabled: true },
        { id: "goodsLoading", label: "Goods Loading Fee", labelAr: "رسوم تحميل البضائع", stage: 2, origin: "all", perContainer: false, defaultAmount: 0, enabled: true },
        { id: "customsClearance", label: "Customs Clearance Fee", labelAr: "رسوم التخليص الجمركي", stage: 2, origin: "all", perContainer: false, defaultAmount: 0, enabled: true },
    ],
    containers: [
        { id: "40ft", label: "40 ft", capacityCbm: 67, maxWeightKg: 26000 },
        { id: "20ft", label: "20 ft", capacityCbm: 33, maxWeightKg: 28000 },
    ],
    cargoVehicles: [
        { id: "truck", label: "Truck", labelAr: "شاحنة", defaultFee: 0 },
        { id: "van", label: "Van", labelAr: "فان", defaultFee: 0 },
        { id: "pickup", label: "Pickup", labelAr: "بيك أب", defaultFee: 0 },
    ],
    deliveryTrucks: [
        { id: "trailer60", label: "Large truck (60 ft)", labelAr: "شاحنة كبيرة (60 قدم)", capacityTons: 40, fee: 0 },
        { id: "trailer40", label: "Trailer (40 ft)", labelAr: "مقطورة (40 قدم)", capacityTons: 28, fee: 0 },
    ],
    borderMaxTons: 12,
    borderShipmentFee: 0,
};

export type TransitLine = {
    id: string;
    productId: number | null;
    name: string;
    qty: number;
    /** Cost price per unit. */
    unitCost: number;
    /** Volume of one unit in cubic metres (from Odoo, editable). */
    cbm: number;
    /** Weight of one unit in kg (from Odoo, editable). */
    weightKg: number;
    /** True when the weight was worked out from the known cargo weight instead of coming from Odoo. */
    weightEstimated?: boolean;
};

export type ExtraFee = { id: string; label: string; amount: number; stage: FeeStage };

export type DeliveryMode = "split" | "fixed" | "none";

export type TransitStage2 = {
    enabled: boolean;
    customerId: number | null;
    customerName: string;
    fees: Record<string, number>;
    cargoVehicleId: string;
    cargoRentalFee: number;
    deliveryMode: DeliveryMode;
    fixedDeliveryFee: number;
    deliveryTruckId: string;
    /** Fee per large delivery truck (starts from the configured truck fee). */
    deliveryTruckFee: number;
    /** Fee per border shipment (starts from the configured fee). */
    borderShipmentFee: number;
};

export type TransitOrder = {
    id: string;
    title: string;
    source: "odoo" | "manual";
    odooPoId: number | null;
    odooPoName: string;
    vendorName: string;
    currency: string;
    origin: TransitOrigin;
    containerTypeId: string;
    /** Real weight of the whole cargo (kg) from the shipping papers; 0 when not known. Used to estimate missing product weights. */
    knownWeightKg: number;
    lines: TransitLine[];
    fees: Record<string, number>;
    extraFees: ExtraFee[];
    stage2: TransitStage2;
    notes: string;
    createdBy: string;
    createdByName: string;
    createdAt: string;
    updatedAt: string;
};

export type TransitOrderInput = Omit<TransitOrder, "id" | "createdBy" | "createdByName" | "createdAt" | "updatedAt">;

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function emptyStage2(config: TransitConfig): TransitStage2 {
    const truck = config.deliveryTrucks[0];
    const fees: Record<string, number> = {};
    for (const fee of config.fees) if (fee.stage === 2) fees[fee.id] = fee.defaultAmount;
    return {
        enabled: false,
        customerId: null,
        customerName: "",
        fees,
        cargoVehicleId: config.cargoVehicles[0]?.id ?? "",
        cargoRentalFee: config.cargoVehicles[0]?.defaultFee ?? 0,
        deliveryMode: "split",
        fixedDeliveryFee: 0,
        deliveryTruckId: truck?.id ?? "",
        deliveryTruckFee: truck?.fee ?? 0,
        borderShipmentFee: config.borderShipmentFee,
    };
}

export function emptyOrder(config: TransitConfig, source: "odoo" | "manual"): TransitOrderInput {
    const fees: Record<string, number> = {};
    for (const fee of config.fees) if (fee.stage === 1) fees[fee.id] = fee.defaultAmount;
    return {
        title: "",
        source,
        odooPoId: null,
        odooPoName: "",
        vendorName: "",
        currency: config.currency,
        origin: "free-zone",
        containerTypeId: config.containers[0]?.id ?? "",
        knownWeightKg: 0,
        lines: [],
        fees,
        extraFees: [],
        stage2: emptyStage2(config),
        notes: "",
    };
}

export const feeLabel = (fee: { label: string; labelAr?: string }, locale: string) => (locale === "ar" && fee.labelAr ? fee.labelAr : fee.label);

// ---------- calculations ----------

const EPS = 1e-9;
const round = (value: number, digits = 4) => {
    const factor = 10 ** digits;
    return Math.round((value + Number.EPSILON) * factor) / factor;
};
const positive = (value: unknown) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
};

export type ContainerFill = {
    index: number;
    usedCbm: number;
    capacityCbm: number;
    weightKg: number;
    overweight: boolean;
    segments: Array<{ lineId: string; name: string; cbm: number; qty: number }>;
};

/** Fills containers one after another with the lines' volume (a line may continue into the next container). */
export function fillContainers(lines: TransitLine[], container: ContainerType | undefined): ContainerFill[] {
    const capacity = container?.capacityCbm ?? 0;
    if (!container || capacity <= 0) return [];
    const fills: ContainerFill[] = [];
    let current = null as ContainerFill | null;
    const open = () => {
        current = { index: fills.length, usedCbm: 0, capacityCbm: capacity, weightKg: 0, overweight: false, segments: [] };
        fills.push(current);
        return current;
    };
    for (const line of lines) {
        const unitCbm = positive(line.cbm);
        const unitKg = positive(line.weightKg);
        let remainingQty = positive(line.qty);
        if (remainingQty <= 0) continue;
        if (unitCbm <= 0) {
            // No volume known: it takes no space, shown on the last container so nothing disappears.
            const target: ContainerFill = current ?? open();
            target.segments.push({ lineId: line.id, name: line.name, cbm: 0, qty: remainingQty });
            target.weightKg += remainingQty * unitKg;
            continue;
        }
        while (remainingQty > EPS) {
            const target: ContainerFill = current && capacity - current.usedCbm > EPS ? current : open();
            const room = capacity - target.usedCbm;
            const fitUnits = Math.min(remainingQty, Math.max(room / unitCbm, 0));
            // A single unit bigger than the container still gets placed (alone) so the loop ends.
            const units = fitUnits <= EPS ? Math.min(remainingQty, 1) : fitUnits;
            const cbm = units * unitCbm;
            target.usedCbm += cbm;
            target.weightKg += units * unitKg;
            const last = target.segments[target.segments.length - 1];
            if (last && last.lineId === line.id) {
                last.cbm += cbm;
                last.qty += units;
            } else {
                target.segments.push({ lineId: line.id, name: line.name, cbm, qty: units });
            }
            remainingQty -= units;
            if (fitUnits <= EPS) current = null;
        }
    }
    for (const fill of fills) {
        fill.usedCbm = round(fill.usedCbm);
        fill.weightKg = round(fill.weightKg, 2);
        fill.overweight = container.maxWeightKg > 0 && fill.weightKg > container.maxWeightKg;
    }
    return fills;
}

export type BorderShipment = {
    index: number;
    weightKg: number;
    items: Array<{ lineId: string; name: string; qty: number; weightKg: number }>;
};
export type DeliveryGroup = { index: number; weightKg: number; shipments: number[] };

/** Splits the goods into shipments of at most `maxKg` (the border limit), by units. */
export function splitForBorder(lines: TransitLine[], maxKg: number): BorderShipment[] {
    const limit = maxKg > 0 ? maxKg : Infinity;
    const shipments: BorderShipment[] = [];
    let current = null as BorderShipment | null;
    const open = () => {
        current = { index: shipments.length, weightKg: 0, items: [] };
        shipments.push(current);
        return current;
    };
    for (const line of lines) {
        const unitKg = positive(line.weightKg);
        let remaining = Math.floor(positive(line.qty) + EPS);
        while (remaining > 0) {
            const target: BorderShipment = current ?? open();
            let units: number;
            if (unitKg <= 0) units = remaining;
            else {
                units = Math.min(remaining, Math.floor((limit - target.weightKg + EPS) / unitKg));
                if (units <= 0) {
                    if (target.items.length > 0) {
                        current = null;
                        continue;
                    }
                    units = 1; // one unit heavier than the limit still travels alone
                }
            }
            const kg = units * unitKg;
            const last = target.items[target.items.length - 1];
            if (last && last.lineId === line.id) {
                last.qty += units;
                last.weightKg += kg;
            } else {
                target.items.push({ lineId: line.id, name: line.name, qty: units, weightKg: kg });
            }
            target.weightKg += kg;
            remaining -= units;
            if (limit - target.weightKg < unitKg - EPS || target.weightKg >= limit - EPS) current = null;
        }
    }
    for (const shipment of shipments) shipment.weightKg = round(shipment.weightKg, 2);
    return shipments;
}

/** Puts the border shipments, in order, onto the larger delivery trucks. */
export function groupIntoTrucks(shipments: BorderShipment[], capacityKg: number): DeliveryGroup[] {
    const groups: DeliveryGroup[] = [];
    let current = null as DeliveryGroup | null;
    for (const shipment of shipments) {
        if (!current || (capacityKg > 0 && current.weightKg + shipment.weightKg > capacityKg + EPS && current.shipments.length > 0)) {
            current = { index: groups.length, weightKg: 0, shipments: [] };
            groups.push(current);
        }
        current.shipments.push(shipment.index);
        current.weightKg = round(current.weightKg + shipment.weightKg, 2);
    }
    return groups;
}

/**
 * Spreads the known total cargo weight over the products that have no real weight, in proportion to their volume:
 * (known total - weight of the products that do have one) / their CBM = kg per CBM. Returns null when it cannot be done.
 */
export function estimateMissingWeights(lines: TransitLine[], knownWeightKg: number): { lines: TransitLine[]; density: number; estimated: number } | null {
    const isReal = (line: TransitLine) => positive(line.weightKg) > 0 && line.weightEstimated !== true;
    const realKg = lines.filter(isReal).reduce((sum, line) => sum + positive(line.qty) * positive(line.weightKg), 0);
    const missing = lines.filter((line) => !isReal(line) && positive(line.qty) > 0);
    const missingCbm = missing.reduce((sum, line) => sum + positive(line.qty) * positive(line.cbm), 0);
    const remaining = positive(knownWeightKg) - realKg;
    if (missing.length === 0 || missingCbm <= 0 || remaining <= 0) return null;
    const density = remaining / missingCbm;
    const ids = new Set(missing.map((line) => line.id));
    return {
        density: round(density, 2),
        estimated: missing.length,
        lines: lines.map((line) => (ids.has(line.id) ? { ...line, weightKg: round(positive(line.cbm) * density, 3), weightEstimated: true } : line)),
    };
}

export type FeeLine = { id: string; label: string; labelAr: string; amount: number; note?: string };

export type TransitResult = {
    totalQty: number;
    totalCbm: number;
    totalWeightKg: number;
    totalCost: number;
    container: ContainerType | undefined;
    containerCount: number;
    fills: ContainerFill[];
    stage1Fees: FeeLine[];
    stage1Total: number;
    stage1PerUnit: number;
    shipments: BorderShipment[];
    groups: DeliveryGroup[];
    truck: DeliveryTruck | undefined;
    stage2Fees: FeeLine[];
    stage2Total: number;
    stage2PerUnit: number;
    lines: Array<{ lineId: string; qty: number; unitCost: number; stage1Unit: number; stage2Unit: number; finalUnit: number; finalTotal: number }>;
    averageFinalUnit: number;
    grandTotal: number;
    missingCbm: number;
    missingWeight: number;
};

export function computeTransit(order: TransitOrder | TransitOrderInput, config: TransitConfig): TransitResult {
    const lines = order.lines.filter((line) => positive(line.qty) > 0);
    const totalQty = lines.reduce((sum, line) => sum + positive(line.qty), 0);
    const totalCbm = lines.reduce((sum, line) => sum + positive(line.qty) * positive(line.cbm), 0);
    const totalWeightKg = lines.reduce((sum, line) => sum + positive(line.qty) * positive(line.weightKg), 0);
    const totalCost = lines.reduce((sum, line) => sum + positive(line.qty) * positive(line.unitCost), 0);

    const container = config.containers.find((item) => item.id === order.containerTypeId) ?? config.containers[0];
    const fills = fillContainers(lines, container);
    const containerCount = fills.length;

    // Stage 1: fees that apply to this origin, per container when marked so.
    const stage1Fees: FeeLine[] = [];
    for (const fee of config.fees) {
        if (fee.stage !== 1 || !fee.enabled) continue;
        if (fee.origin !== "all" && fee.origin !== order.origin) continue;
        const base = positive(order.fees[fee.id]);
        const amount = fee.perContainer ? base * containerCount : base;
        stage1Fees.push({ id: fee.id, label: fee.label, labelAr: fee.labelAr, amount: round(amount, 2), note: fee.perContainer ? `${containerCount} × ${round(base, 2)}` : undefined });
    }
    for (const extra of order.extraFees) {
        if (extra.stage === 1 && positive(extra.amount) > 0) stage1Fees.push({ id: extra.id, label: extra.label, labelAr: extra.label, amount: round(positive(extra.amount), 2) });
    }
    const stage1Total = round(stage1Fees.reduce((sum, fee) => sum + fee.amount, 0), 2);
    const stage1PerUnit = totalQty > 0 ? stage1Total / totalQty : 0;

    // Stage 2: customer fees, cargo rental and the delivery (split by the border rule, or a fixed fee).
    const stage2 = order.stage2;
    const stage2Fees: FeeLine[] = [];
    let shipments: BorderShipment[] = [];
    let groups: DeliveryGroup[] = [];
    const truck = config.deliveryTrucks.find((item) => item.id === stage2.deliveryTruckId) ?? config.deliveryTrucks[0];
    if (stage2.enabled) {
        for (const fee of config.fees) {
            if (fee.stage !== 2 || !fee.enabled) continue;
            if (fee.origin !== "all" && fee.origin !== order.origin) continue;
            stage2Fees.push({ id: fee.id, label: fee.label, labelAr: fee.labelAr, amount: round(positive(stage2.fees[fee.id]), 2) });
        }
        const vehicle = config.cargoVehicles.find((item) => item.id === stage2.cargoVehicleId);
        if (vehicle) stage2Fees.push({ id: "cargoRental", label: `Cargo rental (${vehicle.label})`, labelAr: `إيجار الشحن (${vehicle.labelAr || vehicle.label})`, amount: round(positive(stage2.cargoRentalFee), 2) });
        if (stage2.deliveryMode === "split") {
            shipments = splitForBorder(lines, config.borderMaxTons * 1000);
            groups = groupIntoTrucks(shipments, (truck?.capacityTons ?? 0) * 1000);
            const borderAmount = shipments.length * positive(stage2.borderShipmentFee);
            const truckAmount = groups.length * positive(stage2.deliveryTruckFee);
            stage2Fees.push({ id: "borderShipments", label: "Border shipments", labelAr: "شحنات العبور الحدودي", amount: round(borderAmount, 2), note: `${shipments.length} × ${round(positive(stage2.borderShipmentFee), 2)}` });
            stage2Fees.push({ id: "deliveryTrucks", label: `Delivery (${truck?.label ?? ""})`, labelAr: `التوصيل (${truck?.labelAr || truck?.label || ""})`, amount: round(truckAmount, 2), note: `${groups.length} × ${round(positive(stage2.deliveryTruckFee), 2)}` });
        } else if (stage2.deliveryMode === "fixed") {
            stage2Fees.push({ id: "fixedDelivery", label: "Delivery (fixed fee)", labelAr: "التوصيل (رسم ثابت)", amount: round(positive(stage2.fixedDeliveryFee), 2) });
        }
        for (const extra of order.extraFees) {
            if (extra.stage === 2 && positive(extra.amount) > 0) stage2Fees.push({ id: extra.id, label: extra.label, labelAr: extra.label, amount: round(positive(extra.amount), 2) });
        }
    }
    const stage2Total = round(stage2Fees.reduce((sum, fee) => sum + fee.amount, 0), 2);
    const stage2PerUnit = totalQty > 0 ? stage2Total / totalQty : 0;

    const resultLines = order.lines.map((line) => {
        const qty = positive(line.qty);
        const unitCost = positive(line.unitCost);
        const finalUnit = unitCost + stage1PerUnit + stage2PerUnit;
        return {
            lineId: line.id,
            qty,
            unitCost,
            stage1Unit: round(stage1PerUnit),
            stage2Unit: round(stage2PerUnit),
            finalUnit: round(finalUnit),
            finalTotal: round(finalUnit * qty, 2),
        };
    });
    const grandTotal = round(totalCost + stage1Total + stage2Total, 2);

    return {
        totalQty,
        totalCbm: round(totalCbm),
        totalWeightKg: round(totalWeightKg, 2),
        totalCost: round(totalCost, 2),
        container,
        containerCount,
        fills,
        stage1Fees,
        stage1Total,
        stage1PerUnit: round(stage1PerUnit),
        shipments,
        groups,
        truck,
        stage2Fees,
        stage2Total,
        stage2PerUnit: round(stage2PerUnit),
        lines: resultLines,
        averageFinalUnit: totalQty > 0 ? round(grandTotal / totalQty) : 0,
        grandTotal,
        missingCbm: lines.filter((line) => positive(line.cbm) <= 0).length,
        missingWeight: lines.filter((line) => positive(line.weightKg) <= 0).length,
    };
}

/** A stable colour per line (golden-angle hues) so the same product keeps its colour in every animation. */
export function lineColor(index: number): string {
    return `hsl(${Math.round((index * 137.508) % 360)} 62% 52%)`;
}
