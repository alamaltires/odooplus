import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/server/firebase-admin";
import { assertPaymentTrackingAccess } from "@/lib/server/payment-access";
import type { PaymentPlan, PlanEntry } from "@/lib/payment-tracking";

// The CEO's plan layered over what Odoo says: a new date agreed with a vendor, a note, a hold, and the cash set aside per month.
// One shared document, so everyone who can open the page sees the same plan.
const DOC = () => getAdminDb().collection("payment-tracking").doc("plan");
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

async function read(): Promise<PaymentPlan> {
    const data = (await DOC().get()).data() ?? {};
    return { entries: (data.entries as PaymentPlan["entries"]) ?? {}, budgets: (data.budgets as PaymentPlan["budgets"]) ?? {} };
}

export async function GET(request: Request) {
    try {
        const { canEdit } = await assertPaymentTrackingAccess(request);
        return NextResponse.json({ ...(await read()), canEdit });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to load the plan" }, { status: 400 });
    }
}

export async function POST(request: Request) {
    try {
        const { userId, canEdit } = await assertPaymentTrackingAccess(request);
        if (!canEdit) throw new Error("Only admins, managers and accountants can change the plan.");
        const body = (await request.json()) as { key?: string; entry?: Partial<PlanEntry> | null; budget?: { month?: string; amount?: number | null } };
        const now = new Date().toISOString();

        if (body.budget) {
            const month = String(body.budget.month ?? "");
            if (!MONTH.test(month)) throw new Error("Invalid month.");
            const amount = body.budget.amount;
            await DOC().set({ budgets: { [month]: amount === null || amount === undefined || !Number.isFinite(Number(amount)) ? FieldValue.delete() : Math.max(0, Number(amount)) } }, { merge: true });
        } else {
            const key = String(body.key ?? "");
            if (!/^(bill|draft|po):[0-9]+(:[0-9]+)?$/.test(key)) throw new Error("Invalid item.");
            const entry = body.entry;
            const empty = !entry || (!entry.plannedDate && !entry.note?.trim() && !entry.hold);
            if (empty) {
                await DOC().set({ entries: { [key]: FieldValue.delete() } }, { merge: true });
            } else {
                const clean: PlanEntry = { updatedBy: userId, updatedAt: now };
                if (entry.plannedDate) {
                    if (!DATE.test(entry.plannedDate)) throw new Error("Invalid date.");
                    clean.plannedDate = entry.plannedDate;
                }
                if (entry.note?.trim()) clean.note = entry.note.trim().slice(0, 300);
                if (entry.hold) clean.hold = true;
                await DOC().set({ entries: { [key]: clean } }, { merge: true });
            }
        }
        return NextResponse.json({ ...(await read()), canEdit });
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Failed to save the plan" }, { status: 400 });
    }
}
