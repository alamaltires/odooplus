import { randomBytes } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/server/firebase-admin";
import { defaultAppHrefsForRole, type AppUserRole } from "@/lib/app-permissions";
import {
    DEFAULT_CONFIG,
    buildPlate,
    MAX_PHOTOS_PER_JOB,
    computeTotals,
    normalizePhone,
    plateKey,
    type CarServiceConfig,
    type JobCheck,
    type JobHistoryEntry,
    type JobPhoto,
    type JobOrder,
    type JobOrderInput,
    type JobService,
    type JobStatus,
    type JobTire,
    type StepKind,
} from "@/lib/car-service-types";

const ORDERS = "car-service-orders";
const META = "car-service-meta";
const APP_HREF = "/car-service";

const str = (value: unknown, max = 300) => String(value ?? "").trim().slice(0, max);
const num = (value: unknown, fallback = 0) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
};

/** Throws unless the signed-in user may open the Car Service app (admin, or the app is enabled for them). */
export async function assertCarServiceAccess(userId: string): Promise<{ role: AppUserRole; name: string }> {
    const snapshot = await getAdminDb().collection("users").doc(userId).get();
    const data = snapshot.data() ?? {};
    const role = (String(data.role ?? "user").toLowerCase() || "user") as AppUserRole;
    const enabled = Array.isArray(data.enabledApps) ? (data.enabledApps as string[]) : defaultAppHrefsForRole(role);
    // An admin has every app unless an override was saved for them in Settings.
    if (!enabled.includes(APP_HREF)) {
        throw new Error("You don't have access to Car Service.");
    }
    return { role, name: str(data.name) || str(data.email) || userId };
}

// ---------- config ----------

function sanitizeConfig(input: Partial<CarServiceConfig> | undefined): CarServiceConfig {
    const base = DEFAULT_CONFIG;
    if (!input) return base;

    // Steps keep the order the admin chose; any step missing from the saved list is appended so a new step kind never disappears.
    const savedSteps = Array.isArray(input.steps) ? input.steps : [];
    const seen = new Set<StepKind>();
    const steps = [] as CarServiceConfig["steps"];
    for (const step of savedSteps) {
        const template = base.steps.find((candidate) => candidate.id === step?.id);
        if (!template || seen.has(template.id)) continue;
        seen.add(template.id);
        steps.push({ id: template.id, label: str(step.label, 40) || template.label, enabled: step.enabled !== false, mandatory: step.mandatory === true });
    }
    for (const template of base.steps) if (!seen.has(template.id)) steps.push({ ...template });

    const services = (Array.isArray(input.services) ? input.services : base.services)
        .map((service) => ({
            id: str(service?.id, 60) || `svc-${randomBytes(4).toString("hex")}`,
            label: str(service?.label, 80),
            price: Math.max(0, num(service?.price)),
            odooProductId: num(service?.odooProductId) > 0 ? num(service?.odooProductId) : null,
            odooProductName: num(service?.odooProductId) > 0 ? str(service?.odooProductName, 160) : "",
            active: service?.active !== false,
        }))
        .filter((service) => service.label);

    const checklist = (Array.isArray(input.checklist) ? input.checklist : base.checklist)
        .map((item) => ({ id: str(item?.id, 60) || `chk-${randomBytes(4).toString("hex")}`, label: str(item?.label, 80), active: item?.active !== false }))
        .filter((item) => item.label);

    const shops = (Array.isArray(input.shops) ? input.shops : base.shops)
        .map((shop) => ({
            id: str(shop?.id, 60) || `shop-${randomBytes(4).toString("hex")}`,
            name: str(shop?.name, 120),
            phone: str(shop?.phone, 40),
            address: str(shop?.address, 200),
            trn: str(shop?.trn, 40),
        }))
        .filter((shop) => shop.name);

    return {
        steps,
        services,
        checklist,
        shops: shops.length > 0 ? shops : base.shops,
        companyId: num(input.companyId) > 0 ? num(input.companyId) : null,
        companyName: str(input.companyName, 160) || base.companyName,
        pricelistId: num(input.pricelistId) > 0 ? num(input.pricelistId) : null,
        pricelistName: num(input.pricelistId) > 0 ? str(input.pricelistName, 160) : "",
        vatPercent: Math.min(100, Math.max(0, num(input.vatPercent, base.vatPercent))),
        // The job card goes as an image: a {link} left over from an older message is dropped, so no internal address is ever shared.
        whatsappMessage: str(input.whatsappMessage, 600).replace(/\s*:?\s*\{link\}/g, "").trim() || base.whatsappMessage,
    };
}

// The config is read on almost every request, so it is kept in memory for a short time (and replaced on every save).
const CONFIG_TTL_MS = 30_000;
let configCache: { at: number; value: CarServiceConfig } | null = null;

export async function getCarServiceConfig(): Promise<CarServiceConfig> {
    if (configCache && Date.now() - configCache.at < CONFIG_TTL_MS) return configCache.value;
    const snapshot = await getAdminDb().collection(META).doc("config").get();
    const value = sanitizeConfig(snapshot.exists ? (snapshot.data() as Partial<CarServiceConfig>) : undefined);
    configCache = { at: Date.now(), value };
    return value;
}

/** Remembers the Odoo company once it has been found by name, so no page has to look it up again. */
export async function rememberCarServiceCompany(companyId: number, companyName: string): Promise<CarServiceConfig> {
    const current = await getCarServiceConfig();
    return saveCarServiceConfig({ ...current, companyId, companyName }, "system");
}

export async function saveCarServiceConfig(input: Partial<CarServiceConfig>, userId: string): Promise<CarServiceConfig> {
    const config = sanitizeConfig(input);
    await getAdminDb().collection(META).doc("config").set({ ...config, updatedAt: new Date().toISOString(), updatedBy: userId });
    configCache = { at: Date.now(), value: config };
    return config;
}

// ---------- orders ----------

function historyEntry(action: JobHistoryEntry["action"], by: string): JobHistoryEntry {
    return { action, by, at: new Date().toISOString() };
}

function toOrder(id: string, data: FirebaseFirestore.DocumentData): JobOrder {
    return { ...(data as Omit<JobOrder, "id">), id };
}

async function nextNumber(): Promise<string> {
    const db = getAdminDb();
    const ref = db.collection(META).doc("counter");
    const seq = await db.runTransaction(async (tx) => {
        const current = num((await tx.get(ref)).data()?.seq);
        tx.set(ref, { seq: current + 1 }, { merge: true });
        return current + 1;
    });
    return `JC-${String(seq).padStart(5, "0")}`;
}

/** Cleans what the wizard sent into the fields stored on a job order (used by both create and edit). */
function buildJobFields(input: JobOrderInput, config: CarServiceConfig) {
    const shop = config.shops.find((candidate) => candidate.id === input.shopId) ?? config.shops[0];

    const services: JobService[] = (Array.isArray(input.services) ? input.services : [])
        .map((line) => ({
            serviceId: str(line.serviceId, 60),
            label: str(line.label, 80),
            qty: Math.max(0, num(line.qty, 1)),
            price: Math.max(0, num(line.price)),
            odooProductId: num(line.odooProductId) > 0 ? num(line.odooProductId) : null,
        }))
        .filter((line) => line.label && line.qty > 0);

    const tires: JobTire[] = (Array.isArray(input.tires) ? input.tires : [])
        .map((line) => ({ productId: num(line.productId), name: str(line.name, 200), qty: Math.max(0, num(line.qty, 1)), price: Math.max(0, num(line.price)), sku: str(line.sku, 60) }))
        .filter((line) => line.productId > 0 && line.qty > 0);

    const checks: JobCheck[] = (Array.isArray(input.checks) ? input.checks : []).map((check) => ({
        id: str(check.id, 60),
        label: str(check.label, 80),
        result: check.result === "ok" || check.result === "attention" || check.result === "na" ? check.result : "",
    }));

    const customerName = str(input.customer?.name, 120);
    const phone = normalizePhone(str(input.customer?.phone, 40));
    if (!customerName) throw new Error("Customer name is required.");
    if (phone.length < 10) throw new Error("Enter a valid WhatsApp number.");

    const vehicleBase = {
        emirate: str(input.vehicle?.emirate, 40),
        plateCode: str(input.vehicle?.plateCode, 10).toUpperCase(),
        plateNumber: str(input.vehicle?.plateNumber, 12),
    };
    if (!vehicleBase.plateNumber) throw new Error("Plate number is required.");

    return {
        shop: { id: shop.id, name: shop.name, phone: shop.phone, address: shop.address, trn: shop.trn, companyId: config.companyId, companyName: config.companyName },
        customerName,
        phone,
        vehicle: {
            ...vehicleBase,
            plate: buildPlate(vehicleBase),
            make: str(input.vehicle?.make, 60),
            model: str(input.vehicle?.model, 60),
            year: str(input.vehicle?.year, 4),
            odometer: input.vehicle?.odometer === null || input.vehicle?.odometer === undefined ? null : Math.max(0, num(input.vehicle.odometer)),
        },
        services,
        tires,
        checks,
        notes: str(input.notes, 2000),
        nextServiceDate: str(input.nextServiceDate, 10),
        nextServiceKm: input.nextServiceKm === null || input.nextServiceKm === undefined ? null : Math.max(0, num(input.nextServiceKm)),
        totals: computeTotals(services, tires, config.vatPercent),
        // Search keys for the returning-customer lookup and for marketing exports.
        phoneKey: phone,
        plateKey: plateKey(vehicleBase),
    };
}

export async function createJobOrder(input: JobOrderInput, userId: string, technician: string): Promise<JobOrder> {
    const config = await getCarServiceConfig();
    const fields = buildJobFields(input, config);

    const now = new Date().toISOString();
    const order: Omit<JobOrder, "id"> & { phoneKey: string; plateKey: string } = {
        number: await nextNumber(),
        shareToken: randomBytes(16).toString("hex"),
        status: "open",
        shop: fields.shop,
        customer: {
            name: fields.customerName,
            phone: fields.phone,
            odooCustomerId: num(input.customer?.odooCustomerId) > 0 ? num(input.customer?.odooCustomerId) : null,
            odooCustomerName: str(input.customer?.odooCustomerName, 160),
        },
        vehicle: fields.vehicle,
        services: fields.services,
        tires: fields.tires,
        checks: fields.checks,
        notes: fields.notes,
        nextServiceDate: fields.nextServiceDate,
        nextServiceKm: fields.nextServiceKm,
        totals: fields.totals,
        technician,
        createdBy: userId,
        createdAt: now,
        updatedAt: now,
        odoo: null,
        history: [{ action: "created", by: technician, at: now }],
        phoneKey: fields.phoneKey,
        plateKey: fields.plateKey,
    };

    const ref = await getAdminDb().collection(ORDERS).add(order);
    return toOrder(ref.id, order);
}

/** Saves the edited wizard data over an existing job order. The number, share link, status and creator stay. */
export async function editJobOrder(id: string, input: JobOrderInput, byName: string): Promise<JobOrder> {
    const ref = getAdminDb().collection(ORDERS).doc(id);
    const existing = await ref.get();
    if (!existing.exists) throw new Error("Job order not found.");
    const current = toOrder(id, existing.data() ?? {});
    if (current.odoo) throw new Error(`This job order was converted to ${current.odoo.name} in Odoo. Change it there.`);

    const config = await getCarServiceConfig();
    const fields = buildJobFields(input, config);
    await ref.update({
        shop: fields.shop,
        customer: { ...current.customer, name: fields.customerName, phone: fields.phone },
        vehicle: fields.vehicle,
        services: fields.services,
        tires: fields.tires,
        checks: fields.checks,
        notes: fields.notes,
        nextServiceDate: fields.nextServiceDate,
        nextServiceKm: fields.nextServiceKm,
        totals: fields.totals,
        phoneKey: fields.phoneKey,
        plateKey: fields.plateKey,
        updatedAt: new Date().toISOString(),
        history: FieldValue.arrayUnion(historyEntry("edited", byName)),
    });
    return toOrder(id, (await ref.get()).data() ?? {});
}

// ---------- photos ----------

const PHOTO_PREFIX = "data:image/jpeg;base64,";
const MAX_PHOTO_CHARS = 700_000; // a Firestore document holds 1 MB

export async function listJobPhotos(orderId: string): Promise<JobPhoto[]> {
    const snapshot = await getAdminDb().collection(ORDERS).doc(orderId).collection("photos").orderBy("createdAt", "asc").get();
    return snapshot.docs.map((doc) => ({ id: doc.id, dataUrl: String(doc.data().dataUrl ?? ""), createdAt: String(doc.data().createdAt ?? "") }));
}

export async function addJobPhoto(orderId: string, dataUrl: string, userId: string): Promise<JobPhoto> {
    if (typeof dataUrl !== "string" || !dataUrl.startsWith(PHOTO_PREFIX)) throw new Error("The photo must be a JPEG.");
    if (dataUrl.length > MAX_PHOTO_CHARS) throw new Error("The photo is too large.");
    const order = getAdminDb().collection(ORDERS).doc(orderId);
    if (!(await order.get()).exists) throw new Error("Job order not found.");
    const photos = order.collection("photos");
    if ((await photos.count().get()).data().count >= MAX_PHOTOS_PER_JOB) throw new Error(`A job order can hold ${MAX_PHOTOS_PER_JOB} photos.`);
    const createdAt = new Date().toISOString();
    const ref = await photos.add({ dataUrl, createdAt, createdBy: userId });
    return { id: ref.id, dataUrl, createdAt };
}

export async function deleteJobPhoto(orderId: string, photoId: string): Promise<void> {
    await getAdminDb().collection(ORDERS).doc(orderId).collection("photos").doc(photoId).delete();
}

export async function listJobOrders(options: { query?: string; status?: string; limit?: number }): Promise<JobOrder[]> {
    const limit = Math.min(500, Math.max(1, options.limit ?? 200));
    const snapshot = await getAdminDb().collection(ORDERS).orderBy("createdAt", "desc").limit(limit).get();
    let orders = snapshot.docs.map((doc) => toOrder(doc.id, doc.data()));
    if (options.status) orders = orders.filter((order) => order.status === options.status);
    const query = (options.query ?? "").trim().toLowerCase();
    if (query) {
        const compact = query.replace(/[^a-z0-9]/g, "");
        orders = orders.filter(
            (order) =>
                order.number.toLowerCase().includes(query) ||
                order.customer.name.toLowerCase().includes(query) ||
                order.customer.phone.includes(compact) ||
                plateKey(order.vehicle).toLowerCase().includes(compact) ||
                `${order.vehicle.make} ${order.vehicle.model}`.toLowerCase().includes(query)
        );
    }
    return orders;
}

export async function getJobOrder(id: string): Promise<JobOrder | null> {
    const snapshot = await getAdminDb().collection(ORDERS).doc(id).get();
    return snapshot.exists ? toOrder(snapshot.id, snapshot.data() ?? {}) : null;
}

export async function getJobOrderByToken(token: string): Promise<JobOrder | null> {
    if (!/^[a-f0-9]{32}$/.test(token)) return null;
    const snapshot = await getAdminDb().collection(ORDERS).where("shareToken", "==", token).limit(1).get();
    const doc = snapshot.docs[0];
    return doc ? toOrder(doc.id, doc.data()) : null;
}

export async function updateJobOrder(
    id: string,
    patch: { status?: unknown; postChecks?: unknown; odooCustomerId?: unknown; odooCustomerName?: unknown; odoo?: { orderId: number; name: string; url?: string } },
    byName: string
): Promise<JobOrder> {
    const ref = getAdminDb().collection(ORDERS).doc(id);
    const existing = await ref.get();
    if (!existing.exists) throw new Error("Job order not found.");

    const update: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    const statuses: JobStatus[] = ["open", "in_progress", "completed", "cancelled"];
    if (typeof patch.status === "string") {
        if (!statuses.includes(patch.status as JobStatus)) throw new Error("Unknown status.");
        update.status = patch.status;
        if (patch.status === "completed") {
            // Finishing a job needs the inspection after the work: every line the car was checked on at the start (or every line of the checklist).
            const before = (existing.data()?.checks as JobCheck[] | undefined) ?? [];
            const expected = before.length > 0 ? before.map((check) => ({ id: check.id, label: check.label })) : (await getCarServiceConfig()).checklist.filter((item) => item.active).map((item) => ({ id: item.id, label: item.label }));
            const given = new Map((Array.isArray(patch.postChecks) ? (patch.postChecks as JobCheck[]) : []).map((check) => [str(check.id, 60), check.result]));
            const postChecks: JobCheck[] = expected.map((item) => {
                const result = given.get(item.id);
                return { id: item.id, label: item.label, result: result === "ok" || result === "attention" || result === "na" ? result : "" };
            });
            if (postChecks.some((check) => !check.result)) throw new Error("Fill in the inspection after the work before completing the job.");
            update.postChecks = postChecks;
        }
        if (patch.status !== existing.data()?.status) update.history = FieldValue.arrayUnion(historyEntry(patch.status as JobStatus, byName));
    }
    if (patch.odooCustomerId !== undefined) {
        update["customer.odooCustomerId"] = num(patch.odooCustomerId) > 0 ? num(patch.odooCustomerId) : null;
        update["customer.odooCustomerName"] = str(patch.odooCustomerName, 160);
    }
    if (patch.odoo) {
        update.odoo = patch.odoo;
        update.history = FieldValue.arrayUnion(historyEntry("converted", byName));
    }

    await ref.update(update);
    return toOrder(id, (await ref.get()).data() ?? {});
}

/** Returning customer / car: the newest earlier job for this phone number or plate. */
export async function lookupPreviousJob(query: string): Promise<JobOrder | null> {
    const compact = query.replace(/[^a-z0-9]/gi, "");
    if (compact.length < 4) return null;
    const isPhone = /^\d{7,}$/.test(compact);
    const field = isPhone ? "phoneKey" : "plateKey";
    const value = isPhone ? normalizePhone(compact) : compact.toUpperCase();
    const snapshot = await getAdminDb().collection(ORDERS).where(field, "==", value).limit(20).get();
    const orders = snapshot.docs.map((doc) => toOrder(doc.id, doc.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return orders[0] ?? null;
}

/** What the customer sees on the shared link: the job card without internal ids. */
export function toPublicOrder(order: JobOrder) {
    const completed = [...(order.history ?? [])].reverse().find((entry) => entry.action === "completed");
    return {
        completedBy: order.status === "completed" && completed ? completed.by : "",
        completedAt: order.status === "completed" && completed ? completed.at : "",
        number: order.number,
        status: order.status,
        shop: order.shop,
        customer: { name: order.customer.name, phone: order.customer.phone },
        vehicle: order.vehicle,
        services: order.services,
        tires: order.tires,
        checks: order.checks,
        postChecks: order.postChecks ?? [],
        notes: order.notes,
        nextServiceDate: order.nextServiceDate,
        nextServiceKm: order.nextServiceKm,
        totals: order.totals,
        technician: order.technician,
        createdAt: order.createdAt,
    };
}

export type PublicJobOrder = ReturnType<typeof toPublicOrder>;
