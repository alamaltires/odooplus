import type { MessageKey } from "@/lib/i18n/messages/en";

/**
 * Odoo state names as the server sends them (see `SELECTION_LABELS` in odoo-client.ts) mapped to message keys.
 * Anything not listed is shown exactly as Odoo sent it.
 */
const STATE_KEYS: Record<string, MessageKey> = {
    Quotation: "state.quotation",
    "Quotation sent": "state.quotationSent",
    "Sales order": "state.salesOrder",
    Locked: "state.locked",
    Cancelled: "state.cancelled",
    Posted: "state.posted",
    "Not paid": "state.notPaid",
    "In payment": "state.inPayment",
    Paid: "state.paid",
    "Partially paid": "state.partiallyPaid",
    Reversed: "state.reversed",
    Legacy: "state.legacy",
};

export function translateState(label: string, t: (key: MessageKey) => string): string {
    const key = STATE_KEYS[label];
    return key ? t(key) : label;
}
