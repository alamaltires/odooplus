import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/server/firebase-admin";
import { defaultAppHrefsForRole, type AppUserRole } from "@/lib/app-permissions";
import {
    DEFAULT_CONFIG,
    uid,
    type CargoVehicle,
    type ContainerType,
    type DeliveryMode,
    type DeliveryTruck,
    type ExtraFee,
    type FeeDef,
    type FeeOrigin,
    type TransitConfig,
    type TransitLine,
    type TransitOrder,
    type TransitOrderInput,
    type TransitStage2,
} from "@/lib/transit-costing";

const ORDERS = "transit-orders";
const META = "transit-meta";
export const TRANSIT_APP_HREF = "/transit-orders";

const str = (value: unknown, max = 300) => String(value ?? "").trim().slice(0, max);
const num = (value: unknown, fallback = 0, max = 1e12) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(Math.max(n, 0), max) : fallback;
};
const slug = (value: unknown, fallback: string) => {
    const cleaned = str(value, 40).replace(/[^A-Za-z0-9_-]/g, "");
    return cleaned || fallback;
};

/** Throws unless the signed-in user may open Transit Orders Costing (admin, or the app is enabled for them). */
export async function assertTransitAccess(userId: string): Promise<{ role: AppUserRole; name: string }> {
    const snapshot = await getAdminDb().collection("users").doc(userId).get();
    const data = snapshot.data() ?? {};
    const role = (String(data.role ?? "user").toLowerCase() || "user") as AppUserRole;
    const enabled = Array.isArray(data.enabledApps) ? (data.enabledApps as string[]) : defaultAppHrefsForRole(role);
    // An admin has every app unless an override was saved for them in Settings.
    if (!enabled.includes(TRANSIT_APP_HREF)) {
        throw new Error("You don't have access to Transit Orders Costing.");
    }
    return { role, name: str(data.name) || str(data.email) || userId };
}

export const canEditTransitConfig = (role: AppUserRole) => role === "admin" || role === "manager";

// ---------- config ----------

function uniqueIds<T extends { id: string }>(items: T[]): T[] {
    const seen = new Set<string>();
    return items.map((item) => {
        let id = item.id;
        while (seen.has(id)) id = `${item.id}-${uid().slice(0, 3)}`;
        seen.add(id);
        return { ...item, id };
    });
}

export function sanitizeConfig(input: Partial<TransitConfig> | undefined): TransitConfig {
    if (!input) return DEFAULT_CONFIG;
    const origins: FeeOrigin[] = ["all", "free-zone", "immediate-transit"];

    const fees: FeeDef[] = uniqueIds(
        (Array.isArray(input.fees) ? input.fees : []).slice(0, 60).map((fee) => ({
            id: slug(fee?.id, `fee-${uid()}`),
            label: str(fee?.label, 80) || "Fee",
            labelAr: str(fee?.labelAr, 80),
            stage: fee?.stage === 2 ? (2 as const) : (1 as const),
            origin: origins.includes(fee?.origin as FeeOrigin) ? (fee.origin as FeeOrigin) : ("all" as const),
            perContainer: fee?.perContainer === true,
            defaultAmount: num(fee?.defaultAmount),
            enabled: fee?.enabled !== false,
        }))
    );
    const containers: ContainerType[] = uniqueIds(
        (Array.isArray(input.containers) ? input.containers : []).slice(0, 12).map((item) => ({
            id: slug(item?.id, `c-${uid()}`),
            label: str(item?.label, 40) || "Container",
            capacityCbm: num(item?.capacityCbm, 1, 1000) || 1,
            maxWeightKg: num(item?.maxWeightKg, 0, 1_000_000),
        }))
    );
    const cargoVehicles: CargoVehicle[] = uniqueIds(
        (Array.isArray(input.cargoVehicles) ? input.cargoVehicles : []).slice(0, 20).map((item) => ({
            id: slug(item?.id, `v-${uid()}`),
            label: str(item?.label, 40) || "Vehicle",
            labelAr: str(item?.labelAr, 40),
            defaultFee: num(item?.defaultFee),
        }))
    );
    const deliveryTrucks: DeliveryTruck[] = uniqueIds(
        (Array.isArray(input.deliveryTrucks) ? input.deliveryTrucks : []).slice(0, 20).map((item) => ({
            id: slug(item?.id, `t-${uid()}`),
            label: str(item?.label, 60) || "Truck",
            labelAr: str(item?.labelAr, 60),
            capacityTons: num(item?.capacityTons, 1, 1000) || 1,
            fee: num(item?.fee),
        }))
    );

    return {
        currency: str(input.currency, 8).toUpperCase() || DEFAULT_CONFIG.currency,
        fees: fees.length > 0 ? fees : DEFAULT_CONFIG.fees,
        containers: containers.length > 0 ? containers : DEFAULT_CONFIG.containers,
        cargoVehicles: cargoVehicles.length > 0 ? cargoVehicles : DEFAULT_CONFIG.cargoVehicles,
        deliveryTrucks: deliveryTrucks.length > 0 ? deliveryTrucks : DEFAULT_CONFIG.deliveryTrucks,
        borderMaxTons: num(input.borderMaxTons, DEFAULT_CONFIG.borderMaxTons, 1000) || DEFAULT_CONFIG.borderMaxTons,
        borderShipmentFee: num(input.borderShipmentFee),
    };
}

export async function getTransitConfig(): Promise<TransitConfig> {
    const snapshot = await getAdminDb().collection(META).doc("config").get();
    return sanitizeConfig(snapshot.exists ? (snapshot.data()?.config as Partial<TransitConfig>) : undefined);
}

export async function saveTransitConfig(input: Partial<TransitConfig>, userId: string): Promise<TransitConfig> {
    const config = sanitizeConfig(input);
    await getAdminDb().collection(META).doc("config").set({ config, updatedBy: userId, updatedAt: FieldValue.serverTimestamp() });
    return config;
}

// ---------- orders ----------

function sanitizeLine(line: Partial<TransitLine> | undefined): TransitLine {
    return {
        id: slug(line?.id, uid()),
        productId: Number(line?.productId) > 0 ? Number(line?.productId) : null,
        name: str(line?.name, 300) || "Product",
        qty: num(line?.qty, 0, 1e9),
        unitCost: num(line?.unitCost, 0, 1e9),
        cbm: num(line?.cbm, 0, 1000),
        weightKg: num(line?.weightKg, 0, 1e6),
        weightEstimated: line?.weightEstimated === true,
    };
}

function sanitizeFeeMap(input: unknown): Record<string, number> {
    const out: Record<string, number> = {};
    if (input && typeof input === "object") {
        for (const [key, value] of Object.entries(input as Record<string, unknown>).slice(0, 80)) out[slug(key, "x")] = num(value);
    }
    return out;
}

function sanitizeStage2(input: Partial<TransitStage2> | undefined): TransitStage2 {
    const modes: DeliveryMode[] = ["split", "fixed", "none"];
    return {
        enabled: input?.enabled === true,
        customerId: Number(input?.customerId) > 0 ? Number(input?.customerId) : null,
        customerName: str(input?.customerName, 200),
        fees: sanitizeFeeMap(input?.fees),
        cargoVehicleId: slug(input?.cargoVehicleId, ""),
        cargoRentalFee: num(input?.cargoRentalFee),
        deliveryMode: modes.includes(input?.deliveryMode as DeliveryMode) ? (input?.deliveryMode as DeliveryMode) : "split",
        fixedDeliveryFee: num(input?.fixedDeliveryFee),
        deliveryTruckId: slug(input?.deliveryTruckId, ""),
        deliveryTruckFee: num(input?.deliveryTruckFee),
        borderShipmentFee: num(input?.borderShipmentFee),
    };
}

export function sanitizeOrderInput(input: Partial<TransitOrderInput>, config: TransitConfig): TransitOrderInput {
    const containerIds = new Set(config.containers.map((item) => item.id));
    const extraFees: ExtraFee[] = (Array.isArray(input.extraFees) ? input.extraFees : []).slice(0, 30).map((fee) => ({
        id: slug(fee?.id, uid()),
        label: str(fee?.label, 80) || "Fee",
        amount: num(fee?.amount),
        stage: fee?.stage === 2 ? (2 as const) : (1 as const),
    }));
    return {
        title: str(input.title, 120),
        source: input.source === "odoo" ? "odoo" : "manual",
        odooPoId: Number(input.odooPoId) > 0 ? Number(input.odooPoId) : null,
        odooPoName: str(input.odooPoName, 120),
        vendorName: str(input.vendorName, 200),
        currency: str(input.currency, 8).toUpperCase() || config.currency,
        origin: input.origin === "immediate-transit" ? "immediate-transit" : "free-zone",
        containerTypeId: containerIds.has(String(input.containerTypeId)) ? String(input.containerTypeId) : (config.containers[0]?.id ?? ""),
        knownWeightKg: num(input.knownWeightKg, 0, 1e9),
        lines: (Array.isArray(input.lines) ? input.lines : []).slice(0, 1000).map(sanitizeLine),
        fees: sanitizeFeeMap(input.fees),
        extraFees,
        stage2: sanitizeStage2(input.stage2),
        notes: str(input.notes, 2000),
    };
}

const toIso = (value: unknown) => {
    const stamp = value as { toDate?: () => Date } | undefined;
    return stamp?.toDate ? stamp.toDate().toISOString() : typeof value === "string" ? value : "";
};

function toOrder(id: string, data: Record<string, unknown>, config: TransitConfig): TransitOrder {
    const base = sanitizeOrderInput(data as Partial<TransitOrderInput>, config);
    return {
        ...base,
        id,
        createdBy: str(data.createdBy),
        createdByName: str(data.createdByName),
        createdAt: toIso(data.createdAt),
        updatedAt: toIso(data.updatedAt),
    };
}

export async function listTransitOrders(): Promise<TransitOrder[]> {
    const [config, snapshot] = await Promise.all([getTransitConfig(), getAdminDb().collection(ORDERS).orderBy("updatedAt", "desc").limit(300).get()]);
    return snapshot.docs.map((doc) => toOrder(doc.id, doc.data(), config));
}

export async function getTransitOrder(id: string): Promise<TransitOrder> {
    const [config, doc] = await Promise.all([getTransitConfig(), getAdminDb().collection(ORDERS).doc(id).get()]);
    if (!doc.exists) throw new Error("Order not found.");
    return toOrder(doc.id, doc.data() ?? {}, config);
}

export async function createTransitOrder(input: Partial<TransitOrderInput>, userId: string, userName: string): Promise<TransitOrder> {
    const config = await getTransitConfig();
    const clean = sanitizeOrderInput(input, config);
    const ref = getAdminDb().collection(ORDERS).doc();
    await ref.set({ ...clean, createdBy: userId, createdByName: userName, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return getTransitOrder(ref.id);
}

export async function updateTransitOrder(id: string, input: Partial<TransitOrderInput>): Promise<TransitOrder> {
    const config = await getTransitConfig();
    const ref = getAdminDb().collection(ORDERS).doc(id);
    if (!(await ref.get()).exists) throw new Error("Order not found.");
    await ref.update({ ...sanitizeOrderInput(input, config), updatedAt: FieldValue.serverTimestamp() });
    return getTransitOrder(id);
}

export async function deleteTransitOrder(id: string): Promise<void> {
    await getAdminDb().collection(ORDERS).doc(id).delete();
}
