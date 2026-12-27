// Shared by the Payment Tracking page and its API.

export type PayItemKind = "bill" | "draft" | "po";

/** One amount we owe a vendor, due on one date. */
export type PayItem = {
    /** Stable id, used to keep a planned date / note against the item. */
    key: string;
    kind: PayItemKind;
    vendorId: number;
    vendorName: string;
    /** Bill number, or the PO number. */
    ref: string;
    /** The vendor's own invoice / PO reference. */
    supplierRef: string;
    /** Odoo record to open: the bill (account.move) or the purchase order. */
    recordId: number;
    companyId: number | null;
    companyName: string;
    /** YYYY-MM-DD the money is due. For a PO this is an estimate. */
    dueDate: string;
    /** What is left to pay after vendor credits were set against it, in the report currency. */
    amount: number;
    /** Before credits. */
    gross: number;
    creditApplied: number;
    /** The amount in the bill's own currency (only when that is not the report currency). */
    foreignAmount: number | null;
    foreignCurrency: string;
    term: string;
    /** True for money not billed yet (open purchase orders) or not posted yet (draft bills). */
    estimated: boolean;
    /** Estimated money whose date had already passed was moved to today. */
    movedToToday: boolean;
    /** "1/3" for the first of three instalments of a payment term. */
    installment: string;
    /** Which date a purchase order's terms were counted from, when it is the Bill of lading or Vendor invoice date ("" = the chosen default). */
    basis: string;
};

export type PaymentTrackingResponse = {
    asOf: string;
    currency: string;
    unconverted: string[];
    items: PayItem[];
    /** Vendor credit (advances, refunds) that was set against what we owe. */
    creditsApplied: number;
    /** Vendor credit left over once everything due was covered. */
    creditsLeft: number;
    counts: { bills: number; drafts: number; orders: number };
};

export type PlanEntry = { plannedDate?: string; note?: string; hold?: boolean; updatedBy?: string; updatedAt?: string };
export type PaymentPlan = {
    entries: Record<string, PlanEntry>;
    /** Cash the CEO has set aside for vendors, by month ("2026-12" -> amount). */
    budgets: Record<string, number>;
};
