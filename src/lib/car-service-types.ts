// Shared (client + server) types and helpers for the Car Service app.

export type StepKind = "company" | "customer" | "vehicle" | "photos" | "services" | "tires" | "inspection" | "notes";

export type StepConfig = {
    id: StepKind;
    label: string;
    enabled: boolean;
    mandatory: boolean;
};

export type ServiceItem = {
    id: string;
    label: string;
    /** Price before VAT. */
    price: number;
    /** Odoo service product used when the job order is converted to a sales order (empty = not sent to Odoo). */
    odooProductId: number | null;
    /** Name of that Odoo product, for display in Config only. */
    odooProductName?: string;
    active: boolean;
};

export type ChecklistItem = {
    id: string;
    label: string;
    active: boolean;
};

/** A branch (workshop location) of the Car Service company. Added, edited and removed in Config. */
export type ShopProfile = {
    id: string;
    name: string;
    phone: string;
    address: string;
    trn: string;
};

/** The one Odoo company Car Service works for. The app only opens while this company is active in the company selector. */
export const CAR_SERVICE_COMPANY_NAME = "ROYAL POWER TYRE AUTO SERVICES L.L.C";

export const normalizeCompanyName = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

export type CarServiceConfig = {
    steps: StepConfig[];
    services: ServiceItem[];
    checklist: ChecklistItem[];
    /** Branches the technician can choose from. */
    shops: ShopProfile[];
    /** Odoo company of the Car Service (null until it is matched by name or chosen in Config). */
    companyId: number | null;
    companyName: string;
    /** Odoo pricelist the tire prices come from (the company's Retail pricelist). Null = found by name. */
    pricelistId: number | null;
    pricelistName: string;
    vatPercent: number;
    /** Message sent with the WhatsApp share. {customer}, {plate}, {number} and {shop} are replaced. */
    whatsappMessage: string;
};

export const STEP_DESCRIPTIONS: Record<StepKind, string> = {
    company: "Which branch is doing the job (added in Config)",
    customer: "Customer name and WhatsApp number",
    vehicle: "Plate, make, model, year and odometer",
    photos: "Photos of the car before the job",
    services: "Pick the services to do",
    tires: "Pick tires from your Odoo products",
    inspection: "Quick vehicle check",
    notes: "Notes and next service reminder",
};

export const DEFAULT_CONFIG: CarServiceConfig = {
    steps: [
        { id: "company", label: "Branch", enabled: true, mandatory: true },
        { id: "customer", label: "Customer", enabled: true, mandatory: true },
        { id: "vehicle", label: "Vehicle", enabled: true, mandatory: true },
        { id: "photos", label: "Car photos", enabled: true, mandatory: false },
        { id: "services", label: "Services", enabled: true, mandatory: false },
        { id: "tires", label: "Tires", enabled: true, mandatory: false },
        { id: "inspection", label: "Inspection", enabled: true, mandatory: false },
        { id: "notes", label: "Notes", enabled: true, mandatory: false },
    ],
    services: [
        { id: "tire-change", label: "Tire change", price: 0, odooProductId: null, active: true },
        { id: "wheel-alignment", label: "Wheel alignment", price: 0, odooProductId: null, active: true },
        { id: "wheel-balancing", label: "Wheel balancing", price: 0, odooProductId: null, active: true },
        { id: "tire-rotation", label: "Tire rotation", price: 0, odooProductId: null, active: true },
        { id: "puncture-repair", label: "Puncture repair", price: 0, odooProductId: null, active: true },
        { id: "nitrogen-fill", label: "Nitrogen inflation", price: 0, odooProductId: null, active: true },
        { id: "tpms-reset", label: "TPMS sensor reset", price: 0, odooProductId: null, active: true },
        { id: "valve-replacement", label: "Valve replacement", price: 0, odooProductId: null, active: true },
    ],
    checklist: [
        { id: "tire-condition", label: "Tire condition", active: true },
        { id: "tire-pressure", label: "Tire pressure", active: true },
        { id: "wheel-rims", label: "Rims / wheels", active: true },
        { id: "brakes", label: "Brakes", active: true },
        { id: "suspension", label: "Suspension", active: true },
        { id: "existing-damage", label: "Existing body damage", active: true },
    ],
    shops: [{ id: "main", name: "Main branch", phone: "", address: "", trn: "" }],
    companyId: null,
    companyName: CAR_SERVICE_COMPANY_NAME,
    pricelistId: null,
    pricelistName: "",
    vatPercent: 5,
    whatsappMessage: "Hello {customer}, thank you for visiting {shop}. Your job card {number} for {plate} is attached.",
};

export const EMIRATES = ["Dubai", "Abu Dhabi", "Sharjah", "Ajman", "Umm Al Quwain", "Ras Al Khaimah", "Fujairah"] as const;

export type JobStatus = "open" | "in_progress" | "completed" | "cancelled";

export const JOB_STATUSES: Array<{ value: JobStatus; label: string }> = [
    { value: "open", label: "Open" },
    { value: "in_progress", label: "In progress" },
    { value: "completed", label: "Completed" },
    { value: "cancelled", label: "Cancelled" },
];

export type JobService = { serviceId: string; label: string; qty: number; price: number; odooProductId: number | null };
export type JobTire = { productId: number; name: string; qty: number; price: number; sku: string };
/** A photo of the car, stored as a compressed JPEG data URL. */
export type JobPhoto = { id: string; dataUrl: string; createdAt: string };
export const MAX_PHOTOS_PER_JOB = 12;

export type JobCheck = { id: string; label: string; result: "ok" | "attention" | "na" | "" };

/** Who did what and when: created, each status change, edits and the Odoo conversion. */
export type JobHistoryEntry = { action: "created" | "edited" | "converted" | JobStatus; by: string; at: string };

export type JobOrder = {
    id: string;
    number: string;
    shareToken: string;
    status: JobStatus;
    /** Branch details plus the company, copied at creation so an old job card never changes. */
    shop: { id: string; name: string; phone: string; address: string; trn: string; companyId: number | null; companyName?: string };
    customer: { name: string; phone: string; odooCustomerId: number | null; odooCustomerName: string };
    vehicle: { emirate: string; plateCode: string; plateNumber: string; plate: string; make: string; model: string; year: string; odometer: number | null };
    services: JobService[];
    tires: JobTire[];
    /** Inspection when the car came in (before the work). */
    checks: JobCheck[];
    /** Inspection filled in when the job is marked completed (after the work). */
    postChecks?: JobCheck[];
    notes: string;
    nextServiceDate: string;
    nextServiceKm: number | null;
    totals: { subtotal: number; vatPercent: number; vat: number; total: number };
    technician: string;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
    odoo: { orderId: number; name: string; url?: string } | null;
    /** Older job orders have no history: their creator is `technician` and `createdAt`. */
    history?: JobHistoryEntry[];
};

/** What the wizard sends to create a job order (totals, number and ids are made by the server). */
export type JobOrderInput = Pick<JobOrder, "customer" | "vehicle" | "services" | "tires" | "checks" | "notes" | "nextServiceDate" | "nextServiceKm"> & {
    shopId: string;
};

export function computeTotals(services: JobService[], tires: JobTire[], vatPercent: number) {
    const round = (value: number) => Math.round(value * 100) / 100;
    const subtotal = round(
        services.reduce((sum, line) => sum + line.qty * line.price, 0) + tires.reduce((sum, line) => sum + line.qty * line.price, 0)
    );
    const vat = round((subtotal * vatPercent) / 100);
    return { subtotal, vatPercent, vat, total: round(subtotal + vat) };
}

/** UAE mobile numbers to international digits only (971501234567). Other countries are kept as typed, digits only. */
export function normalizePhone(value: string): string {
    let digits = value.replace(/[^\d]/g, "");
    if (digits.startsWith("00")) digits = digits.slice(2);
    if (digits.startsWith("0") && digits.length === 10) digits = `971${digits.slice(1)}`;
    else if (digits.length === 9 && digits.startsWith("5")) digits = `971${digits}`;
    return digits;
}

export function isValidPhone(value: string): boolean {
    const digits = normalizePhone(value);
    return digits.length >= 10 && digits.length <= 15;
}

export function buildPlate(vehicle: { emirate: string; plateCode: string; plateNumber: string }): string {
    return [vehicle.emirate, vehicle.plateCode.trim().toUpperCase(), vehicle.plateNumber.trim()].filter(Boolean).join(" ");
}

/** Plate without spaces and case, so "A 12345" and "a12345" find the same car. */
export function plateKey(vehicle: { plateCode: string; plateNumber: string }): string {
    return `${vehicle.plateCode}${vehicle.plateNumber}`.replace(/[^a-z0-9]/gi, "").toUpperCase();
}

export function formatMoney(value: number): string {
    return value.toLocaleString("en-AE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function whatsappLink(phone: string, message: string): string {
    return `https://wa.me/${normalizePhone(phone)}?text=${encodeURIComponent(message)}`;
}

export function fillMessage(template: string, values: Record<string, string>): string {
    return template.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
}
