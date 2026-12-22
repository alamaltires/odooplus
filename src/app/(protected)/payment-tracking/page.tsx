"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, ChevronDown, ChevronRight, Download, Pause, RefreshCw } from "lucide-react";
import { getPaymentPlan, getPaymentTracking, savePaymentBudget, savePaymentPlanEntry } from "@/lib/client-odoo";
import { writeWorkbook } from "@/lib/client-activity";
import type { PayItem, PaymentPlan, PaymentTrackingResponse, PlanEntry } from "@/lib/payment-tracking";

type Row = PayItem & { effective: string; planned: boolean; hold: boolean; note: string; bucket: string };
type View = "months" | "vendors" | "weeks";

const full = new Intl.NumberFormat("en-AE", { maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat("en-AE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-AE", { notation: "compact", maximumFractionDigits: 2 });

const KIND_LABEL: Record<PayItem["kind"], string> = { bill: "Bill", draft: "Draft bill", po: "PO estimate" };
const KIND_STYLE: Record<PayItem["kind"], string> = {
    bill: "bg-(--brand-soft) text-(--ink)",
    draft: "bg-amber-100 text-amber-800",
    po: "bg-sky-100 text-sky-800",
};

function addDays(iso: string, days: number) {
    // Before the data has loaded there is no date yet ("" -> invalid), and toISOString would throw on it.
    const time = Date.parse(`${iso}T00:00:00Z`);
    return Number.isFinite(time) ? new Date(time + days * 86400000).toISOString().slice(0, 10) : "";
}

function monthLabel(key: string, long = false) {
    const [year, month] = key.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-US", { month: long ? "long" : "short", year: long ? "numeric" : "2-digit", timeZone: "UTC" });
}

function dayLabel(iso: string) {
    return new Date(`${iso}T00:00:00Z`).toLocaleString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });
}

function monthsFrom(today: string, count: number) {
    const [year, month] = today.split("-").map(Number);
    return Array.from({ length: count }, (_, index) => {
        const date = new Date(Date.UTC(year, month - 1 + index, 1));
        return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    });
}

function mondayOf(iso: string) {
    if (!iso) return "";
    const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
    return addDays(iso, -((day + 6) % 7));
}

export default function PaymentTrackingPage() {
    const [data, setData] = useState<PaymentTrackingResponse | null>(null);
    const [plan, setPlan] = useState<(PaymentPlan & { canEdit: boolean }) | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [poAnchor, setPoAnchor] = useState<"arrival" | "order">("arrival");
    const [includeOrders, setIncludeOrders] = useState(true);
    const [includeDrafts, setIncludeDrafts] = useState(true);
    const [view, setView] = useState<View>("months");
    const [selected, setSelected] = useState<string>("auto");
    const [search, setSearch] = useState("");
    const [openVendors, setOpenVendors] = useState<Set<number>>(new Set());
    const [editing, setEditing] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [result, saved] = await Promise.all([getPaymentTracking({ poAnchor, includeOrders, includeDrafts }), getPaymentPlan()]);
            setData(result);
            setPlan(saved);
        } catch (loadError) {
            setError(loadError instanceof Error ? loadError.message : "Could not load the vendor payments.");
        } finally {
            setLoading(false);
        }
    }, [poAnchor, includeOrders, includeDrafts]);

    useEffect(() => {
        void load();
    }, [load]);

    const today = data?.asOf ?? "";
    const months = useMemo(() => (today ? monthsFrom(today, 12) : []), [today]);

    // Every item with the date the CEO's plan gives it (or Odoo's date when nothing was changed).
    const rows = useMemo<Row[]>(() => {
        if (!data || !plan) return [];
        return data.items.map((item) => {
            const entry = plan.entries[item.key];
            const effective = entry?.plannedDate || item.dueDate;
            const hold = Boolean(entry?.hold);
            const month = effective.slice(0, 7);
            const bucket = hold ? "hold" : effective < today ? "overdue" : months.includes(month) ? month : "later";
            return { ...item, effective, planned: Boolean(entry?.plannedDate) && entry?.plannedDate !== item.dueDate, hold, note: entry?.note ?? "", bucket };
        });
    }, [data, plan, today, months]);

    const visibleRows = useMemo(() => {
        const query = search.trim().toLowerCase();
        return query ? rows.filter((row) => `${row.vendorName} ${row.ref} ${row.supplierRef} ${row.companyName}`.toLowerCase().includes(query)) : rows;
    }, [rows, search]);

    const totalOf = (list: Row[]) => list.reduce((sum, row) => sum + row.amount, 0);
    const buckets = useMemo(() => {
        const result = new Map<string, { confirmed: number; estimated: number; rows: Row[] }>();
        for (const row of visibleRows) {
            const entry = result.get(row.bucket) ?? { confirmed: 0, estimated: 0, rows: [] };
            if (row.estimated) entry.estimated += row.amount;
            else entry.confirmed += row.amount;
            entry.rows.push(row);
            result.set(row.bucket, entry);
        }
        return result;
    }, [visibleRows]);

    const bucketTotal = (key: string) => (buckets.get(key)?.confirmed ?? 0) + (buckets.get(key)?.estimated ?? 0);
    const thisMonth = months[0] ?? "";
    const nextMonth = months[1] ?? "";

    const kpis = useMemo(() => {
        const active = visibleRows.filter((row) => !row.hold);
        const weekEnd = addDays(today, 7);
        const monthEnd = months[1] ? addDays(`${months[1]}-01`, -1) : today;
        const horizon = addDays(today, 90);
        const overdue = active.filter((row) => row.bucket === "overdue");
        return {
            overdue: totalOf(overdue),
            overdueVendors: new Set(overdue.map((row) => row.vendorId)).size,
            week: totalOf(active.filter((row) => row.effective >= today && row.effective <= weekEnd)),
            restOfMonth: totalOf(active.filter((row) => row.effective >= today && row.effective <= monthEnd)),
            nextMonth: totalOf(active.filter((row) => row.bucket === nextMonth)),
            ninety: totalOf(active.filter((row) => row.effective >= today && row.effective <= horizon)),
            held: totalOf(visibleRows.filter((row) => row.hold)),
            estimated: totalOf(active.filter((row) => row.estimated)),
            oldestOverdue: overdue.reduce((max, row) => Math.max(max, Math.round((Date.parse(today) - Date.parse(row.effective)) / 86400000)), 0),
        };
    }, [visibleRows, today, months, nextMonth]);

    const activeKey = selected === "auto" ? thisMonth : selected;
    const maxBar = Math.max(1, ...["overdue", ...months, "later"].map((key) => bucketTotal(key)), ...months.map((month) => plan?.budgets[month] ?? 0));

    const insights = useMemo(() => {
        const notes: Array<{ text: string; tone: "warn" | "info" }> = [];
        if (!data) return notes;
        const heaviest = months.map((month) => ({ month, total: bucketTotal(month) })).sort((a, b) => b.total - a.total)[0];
        if (heaviest && heaviest.total > 0) notes.push({ text: `Heaviest month ahead: ${monthLabel(heaviest.month, true)} with AED ${full.format(heaviest.total)}.`, tone: "info" });
        const byVendor = new Map<number, { name: string; total: number }>();
        for (const row of visibleRows) {
            if (row.hold || row.effective < today || row.effective > addDays(today, 90)) continue;
            const entry = byVendor.get(row.vendorId) ?? { name: row.vendorName, total: 0 };
            entry.total += row.amount;
            byVendor.set(row.vendorId, entry);
        }
        const ninety = Array.from(byVendor.values()).reduce((sum, vendor) => sum + vendor.total, 0);
        const top = Array.from(byVendor.values()).sort((a, b) => b.total - a.total)[0];
        if (top && ninety > 0) notes.push({ text: `${top.name} is ${Math.round((top.total / ninety) * 100)}% of the next 90 days (AED ${full.format(top.total)}).`, tone: "info" });
        if (kpis.overdue > 0) notes.push({ text: `AED ${full.format(kpis.overdue)} is already overdue to ${kpis.overdueVendors} vendor${kpis.overdueVendors === 1 ? "" : "s"}; the oldest by ${kpis.oldestOverdue} days.`, tone: "warn" });
        for (const month of months) {
            const budget = plan?.budgets[month];
            if (budget !== undefined && bucketTotal(month) > budget) notes.push({ text: `${monthLabel(month, true)} needs AED ${full.format(bucketTotal(month) - budget)} more than the cash set aside.`, tone: "warn" });
        }
        if (kpis.estimated > 0) notes.push({ text: `AED ${full.format(kpis.estimated)} of what is ahead is an estimate (open purchase orders and draft bills that are not posted yet).`, tone: "info" });
        if (data.creditsApplied > 0 || data.creditsLeft > 0) notes.push({ text: `Vendor credit already reduces what you owe by AED ${full.format(data.creditsApplied)}${data.creditsLeft > 0 ? `; another AED ${full.format(data.creditsLeft)} is unused credit` : ""}.`, tone: "info" });
        return notes;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data, plan, visibleRows, months, kpis]);

    async function savePlan(key: string, entry: PlanEntry | null) {
        setSaving(true);
        try {
            setPlan(await savePaymentPlanEntry(key, entry));
            setEditing(null);
        } catch (saveError) {
            setError(saveError instanceof Error ? saveError.message : "Could not save.");
        } finally {
            setSaving(false);
        }
    }

    async function saveBudget(month: string, text: string) {
        const amount = text.trim() === "" ? null : Number(text.replace(/,/g, ""));
        if (amount !== null && !Number.isFinite(amount)) return;
        try {
            setPlan(await savePaymentBudget(month, amount));
        } catch (saveError) {
            setError(saveError instanceof Error ? saveError.message : "Could not save the budget.");
        }
    }

    async function exportExcel() {
        if (!data) return;
        const XLSX = await import("xlsx");
        const sheet = visibleRows.map((row) => ({
            "Due date (plan)": row.effective,
            "Odoo due date": row.dueDate,
            Month: row.bucket === "overdue" ? "Overdue" : row.bucket === "hold" ? "On hold" : row.effective.slice(0, 7),
            Vendor: row.vendorName,
            Type: KIND_LABEL[row.kind],
            Reference: row.ref,
            "Vendor reference": row.supplierRef,
            Company: row.companyName,
            [`Amount (${data.currency})`]: row.amount,
            "Before vendor credit": row.gross,
            "Original currency": row.foreignCurrency,
            "Original amount": row.foreignAmount ?? "",
            "Payment term": row.term,
            Instalment: row.installment,
            Estimated: row.estimated ? "Yes" : "",
            Note: row.note,
        }));
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(sheet), "Vendor payments");
        writeWorkbook(XLSX, workbook, `vendor-payments-${today}.xlsx`);
    }

    const selectedRows = useMemo(() => buckets.get(activeKey)?.rows ?? [], [buckets, activeKey]);
    const selectedTotal = bucketTotal(activeKey);
    const selectedBudget = months.includes(activeKey) ? plan?.budgets[activeKey] : undefined;
    const vendorGroups = useMemo(() => {
        const groups = new Map<number, { id: number; name: string; total: number; rows: Row[] }>();
        for (const row of selectedRows) {
            const group = groups.get(row.vendorId) ?? { id: row.vendorId, name: row.vendorName, total: 0, rows: [] };
            group.total += row.amount;
            group.rows.push(row);
            groups.set(row.vendorId, group);
        }
        return Array.from(groups.values()).sort((a, b) => b.total - a.total);
    }, [selectedRows]);

    const currency = data?.currency ?? "AED";
    const headline = !data
        ? ""
        : kpis.overdue > 0
          ? `AED ${full.format(kpis.overdue + kpis.restOfMonth)} to pay by the end of ${monthLabel(thisMonth, true).split(" ")[0]} — AED ${full.format(kpis.overdue)} of it already overdue.`
          : `AED ${full.format(kpis.restOfMonth)} still to pay this month, AED ${full.format(kpis.nextMonth)} next month.`;

    return (
        <section>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">Payment Tracking</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">What we owe our vendors and when it falls due, straight from Odoo — bills, draft bills and open purchase orders.</p>
                </div>
                <div className="flex items-center gap-2">
                    <button type="button" onClick={() => void exportExcel()} disabled={!data} className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium disabled:opacity-50">
                        <Download className="h-4 w-4" aria-hidden="true" /> Export
                    </button>
                    <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
                        <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" /> {loading ? "Loading..." : "Refresh"}
                    </button>
                </div>
            </div>

            {error ? <p className="mt-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}
            {loading && !data ? <p className="mt-6 text-sm text-(--ink-soft)">Reading the vendor ledger from Odoo... this can take a little while.</p> : null}

            {data && plan ? (
                <>
                    <div className="mt-5 rounded-2xl border border-(--line) bg-(--card) p-5">
                        <p className="flex items-center gap-2 font-display text-xl">
                            <CalendarClock className="h-5 w-5 text-(--brand)" aria-hidden="true" />
                            {headline}
                        </p>
                        {insights.length > 0 ? (
                            <ul className="mt-3 space-y-1 text-sm">
                                {insights.map((note) => (
                                    <li key={note.text} className={`flex items-start gap-2 ${note.tone === "warn" ? "text-red-700" : "text-(--ink-soft)"}`}>
                                        {note.tone === "warn" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-(--brand)" aria-hidden="true" />}
                                        {note.text}
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                        {data.unconverted.length > 0 ? <p className="mt-3 text-xs text-amber-700">No exchange rate for {data.unconverted.join(", ")}: those amounts are shown unconverted.</p> : null}
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
                        <Kpi label="Overdue" value={kpis.overdue} tone="red" hint={`${kpis.overdueVendors} vendors`} onClick={() => { setView("months"); setSelected("overdue"); }} />
                        <Kpi label="Next 7 days" value={kpis.week} onClick={() => setView("weeks")} />
                        <Kpi label="Rest of this month" value={kpis.restOfMonth} onClick={() => { setView("months"); setSelected(thisMonth); }} />
                        <Kpi label={nextMonth ? monthLabel(nextMonth, true).split(" ")[0] : "Next month"} value={kpis.nextMonth} onClick={() => { setView("months"); setSelected(nextMonth); }} />
                        <Kpi label="Next 90 days" value={kpis.ninety} />
                        <Kpi label="On hold" value={kpis.held} tone="muted" hint="not counted" onClick={() => { setView("months"); setSelected("hold"); }} />
                    </div>

                    <div className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border border-(--line) bg-(--card) p-4 text-sm">
                        <div className="inline-flex rounded-xl border border-(--line) bg-white p-1">
                            {([["months", "By month"], ["weeks", "Next 8 weeks"], ["vendors", "Vendor × month"]] as const).map(([key, label]) => (
                                <button key={key} type="button" onClick={() => setView(key)} className={`rounded-lg px-3 py-1.5 font-medium ${view === key ? "bg-(--brand) text-white" : "text-(--ink-soft)"}`}>
                                    {label}
                                </button>
                            ))}
                        </div>
                        <label className="block min-w-48 flex-1">
                            <span className="mb-1 block text-xs text-(--ink-soft)">Find a vendor, bill or PO</span>
                            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="e.g. Hankook or PO00123" className="w-full rounded-xl border border-(--line) bg-white px-3 py-2" />
                        </label>
                        <label className="flex items-center gap-2">
                            <input type="checkbox" checked={includeOrders} onChange={(event) => setIncludeOrders(event.target.checked)} /> Open purchase orders
                        </label>
                        <label className="flex items-center gap-2">
                            <input type="checkbox" checked={includeDrafts} onChange={(event) => setIncludeDrafts(event.target.checked)} /> Draft bills
                        </label>
                        {includeOrders ? (
                            <label className="block">
                                <span className="mb-1 block text-xs text-(--ink-soft)">Count PO payment terms from</span>
                                <select value={poAnchor} onChange={(event) => setPoAnchor(event.target.value as "arrival" | "order")} className="rounded-xl border border-(--line) bg-white px-3 py-2">
                                    <option value="arrival">Expected arrival</option>
                                    <option value="order">Order date</option>
                                </select>
                            </label>
                        ) : null}
                    </div>

                    {view === "months" ? (
                        <>
                            <div className="mt-4 rounded-2xl border border-(--line) bg-(--card) p-5">
                                <div className="flex items-baseline justify-between gap-3">
                                    <h2 className="font-display text-xl">Cash needed, month by month</h2>
                                    <p className="flex items-center gap-3 text-xs text-(--ink-soft)">
                                        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-(--brand)" /> Bills</span>
                                        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border border-(--brand) bg-(--brand-soft)" /> Estimates</span>
                                        <span className="inline-flex items-center gap-1"><span className="h-0 w-4 border-t-2 border-dashed border-gray-800" /> Cash set aside</span>
                                    </p>
                                </div>
                                <div className="mt-4 flex items-end gap-1.5 overflow-x-auto pb-1 sm:gap-3">
                                    {["overdue", ...months, "later"].map((key) => {
                                        const entry = buckets.get(key);
                                        const total = bucketTotal(key);
                                        const budget = months.includes(key) ? plan.budgets[key] : undefined;
                                        const over = budget !== undefined && total > budget;
                                        const height = (value: number) => `${Math.max(value > 0 ? 3 : 0, (value / maxBar) * 170)}px`;
                                        return (
                                            <button key={key} type="button" onClick={() => setSelected(key)} className={`flex min-w-14 flex-1 flex-col items-center gap-1 rounded-xl px-1 pb-2 pt-2 ${activeKey === key ? "bg-(--brand-soft)" : "hover:bg-(--chip)"}`}>
                                                <span className={`text-xs font-semibold ${over ? "text-red-600" : key === "overdue" && total > 0 ? "text-red-600" : ""}`}>{total > 0 ? compact.format(total) : "-"}</span>
                                                <span className="relative flex h-[170px] w-full flex-col justify-end">
                                                    <span className="flex w-full flex-col justify-end overflow-hidden rounded-t-md" style={{ height: height(total) }}>
                                                        <span className={key === "overdue" ? "bg-red-300" : "border border-(--brand) bg-(--brand-soft)"} style={{ height: total > 0 ? `${((entry?.estimated ?? 0) / total) * 100}%` : 0 }} />
                                                        <span className={key === "overdue" ? "bg-red-500" : "bg-(--brand)"} style={{ height: total > 0 ? `${((entry?.confirmed ?? 0) / total) * 100}%` : 0 }} />
                                                    </span>
                                                    {budget !== undefined ? <span className="absolute left-0 right-0 border-t-2 border-dashed border-gray-800" style={{ bottom: height(budget) }} /> : null}
                                                </span>
                                                <span className="text-xs font-medium">{key === "overdue" ? "Overdue" : key === "later" ? "Later" : monthLabel(key)}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="mt-4 rounded-2xl border border-(--line) bg-(--card) p-5">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div>
                                        <h2 className="font-display text-xl">{activeKey === "overdue" ? "Overdue" : activeKey === "later" ? "Later than 12 months" : activeKey === "hold" ? "On hold" : monthLabel(activeKey, true)}</h2>
                                        <p className="text-sm text-(--ink-soft)">
                                            {currency} {exact.format(selectedTotal)} · {vendorGroups.length} vendor{vendorGroups.length === 1 ? "" : "s"} · {selectedRows.length} payment{selectedRows.length === 1 ? "" : "s"}
                                        </p>
                                    </div>
                                    {months.includes(activeKey) ? (
                                        <BudgetBox key={activeKey} month={activeKey} budget={selectedBudget} total={selectedTotal} canEdit={plan.canEdit} onSave={saveBudget} />
                                    ) : null}
                                </div>

                                <div className="mt-4 divide-y divide-(--line) rounded-xl border border-(--line) bg-white">
                                    {vendorGroups.length === 0 ? <p className="p-4 text-sm text-(--ink-soft)">Nothing to pay here.</p> : null}
                                    {vendorGroups.map((group) => {
                                        const open = openVendors.has(group.id) || search.trim().length > 0;
                                        return (
                                            <Fragment key={group.id}>
                                                <button type="button" onClick={() => setOpenVendors((current) => { const next = new Set(current); if (next.has(group.id)) next.delete(group.id); else next.add(group.id); return next; })} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-(--chip)/50">
                                                    {open ? <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />}
                                                    <span className="min-w-0 flex-1 truncate font-medium">{group.name}</span>
                                                    <span className="text-xs text-(--ink-soft)">{group.rows.length} item{group.rows.length === 1 ? "" : "s"}</span>
                                                    <span className="w-32 text-right font-semibold">{exact.format(group.total)}</span>
                                                </button>
                                                {open ? (
                                                    <div className="bg-(--chip)/40 px-4 pb-3">
                                                        <table className="w-full text-left text-sm">
                                                            <thead className="text-xs text-(--ink-soft)">
                                                                <tr>
                                                                    <th className="py-2 pr-3 font-medium">Due</th>
                                                                    <th className="py-2 pr-3 font-medium">Document</th>
                                                                    <th className="py-2 pr-3 font-medium">Terms</th>
                                                                    <th className="py-2 pr-3 text-right font-medium">Amount</th>
                                                                    <th className="py-2 font-medium">Plan</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {group.rows.map((row) => (
                                                                    <ItemRow key={row.key} row={row} today={today} currency={currency} canEdit={plan.canEdit} editing={editing === row.key} saving={saving} onEdit={() => setEditing(editing === row.key ? null : row.key)} onSave={(entry) => void savePlan(row.key, entry)} />
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                ) : null}
                                            </Fragment>
                                        );
                                    })}
                                </div>
                            </div>
                        </>
                    ) : null}

                    {view === "weeks" ? <WeeksView rows={visibleRows.filter((row) => !row.hold)} today={today} currency={currency} /> : null}
                    {view === "vendors" ? <VendorMatrix rows={visibleRows.filter((row) => !row.hold)} months={months} onPick={(month) => { setSelected(month); setView("months"); }} /> : null}

                    <p className="mt-4 text-xs text-(--ink-soft)">
                        Bills are exact: every unpaid instalment in Odoo&apos;s vendor ledger, with vendor credit (advances, refunds) already set against the oldest ones. Draft bills and open purchase orders are estimates: an order is counted for what has not been billed yet, split by its payment term and counted from the date chosen above; a date already in the past is moved to today. Changing a date or putting a payment on hold here only changes this plan, not Odoo.
                    </p>
                </>
            ) : null}
        </section>
    );
}

function Kpi({ label, value, hint, tone, onClick }: { label: string; value: number; hint?: string; tone?: "red" | "muted"; onClick?: () => void }) {
    const color = tone === "red" && value > 0 ? "text-red-600" : tone === "muted" ? "text-(--ink-soft)" : "";
    return (
        <button type="button" onClick={onClick} disabled={!onClick} className="rounded-xl border border-(--line) bg-(--card) p-3 text-left enabled:hover:bg-(--brand-soft)/40">
            <p className="text-xs text-(--ink-soft)">{label}</p>
            <p className={`text-xl font-semibold ${color}`}>{compact.format(value)}</p>
            <p className="text-xs text-(--ink-soft)">{hint ?? "AED"}</p>
        </button>
    );
}

function BudgetBox({ month, budget, total, canEdit, onSave }: { month: string; budget: number | undefined; total: number; canEdit: boolean; onSave: (month: string, text: string) => void }) {
    const [text, setText] = useState(budget !== undefined ? String(budget) : "");
    const gap = budget !== undefined ? budget - total : null;
    return (
        <div className="flex flex-wrap items-end gap-3 text-sm">
            <label className="block">
                <span className="mb-1 block text-xs text-(--ink-soft)">Cash set aside for vendors in {monthLabel(month)}</span>
                <input value={text} disabled={!canEdit} onChange={(event) => setText(event.target.value)} onBlur={() => onSave(month, text)} onKeyDown={(event) => event.key === "Enter" && (event.target as HTMLInputElement).blur()} inputMode="decimal" placeholder="not set" className="w-40 rounded-xl border border-(--line) bg-white px-3 py-2 disabled:opacity-60" />
            </label>
            {gap !== null ? (
                <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${gap < 0 ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"}`}>
                    {gap < 0 ? `Short by ${full.format(-gap)}` : `${full.format(gap)} to spare`}
                </span>
            ) : null}
        </div>
    );
}

function ItemRow({ row, today, currency, canEdit, editing, saving, onEdit, onSave }: { row: Row; today: string; currency: string; canEdit: boolean; editing: boolean; saving: boolean; onEdit: () => void; onSave: (entry: PlanEntry | null) => void }) {
    const [date, setDate] = useState(row.planned ? row.effective : "");
    const [note, setNote] = useState(row.note);
    const [hold, setHold] = useState(row.hold);
    const late = row.effective < today ? Math.round((Date.parse(today) - Date.parse(row.effective)) / 86400000) : 0;
    return (
        <>
            <tr className="border-t border-(--line) align-top">
                <td className="whitespace-nowrap py-2 pr-3">
                    <span className={late > 0 ? "font-medium text-red-600" : ""}>{dayLabel(row.effective)}</span>
                    {late > 0 ? <span className="block text-xs text-red-600">{late} days late</span> : null}
                    {row.planned ? <span className="block text-xs text-(--ink-soft)">was {dayLabel(row.dueDate)}</span> : null}
                    {row.movedToToday && !row.planned ? <span className="block text-xs text-(--ink-soft)">expected any day</span> : null}
                </td>
                <td className="py-2 pr-3">
                    <span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-semibold ${KIND_STYLE[row.kind]}`}>{KIND_LABEL[row.kind]}</span>
                    <span className="font-medium">{row.ref}</span>
                    {row.installment ? <span className="ml-1 text-xs text-(--ink-soft)">({row.installment})</span> : null}
                    <span className="block text-xs text-(--ink-soft)">{[row.supplierRef, row.companyName].filter(Boolean).join(" · ")}</span>
                    {row.note ? <span className="block text-xs italic text-(--ink-soft)">{row.note}</span> : null}
                </td>
                <td className="py-2 pr-3 text-xs text-(--ink-soft)">{row.term || "-"}</td>
                <td className="whitespace-nowrap py-2 pr-3 text-right">
                    <span className="font-medium">{exact.format(row.amount)}</span>
                    {row.creditApplied > 0 ? <span className="block text-xs text-green-700">credit −{exact.format(row.creditApplied)}</span> : null}
                    {row.foreignAmount !== null && row.foreignCurrency && row.foreignCurrency !== currency ? <span className="block text-xs text-(--ink-soft)">{row.foreignCurrency} {exact.format(row.foreignAmount)}</span> : null}
                </td>
                <td className="py-2">
                    {row.hold ? <span className="mr-2 inline-flex items-center gap-1 rounded-full bg-gray-200 px-2 py-0.5 text-xs font-semibold"><Pause className="h-3 w-3" aria-hidden="true" /> Hold</span> : null}
                    {canEdit ? (
                        <button type="button" onClick={onEdit} className="rounded-lg border border-(--line) bg-white px-2.5 py-1 text-xs font-medium">
                            {editing ? "Close" : row.planned || row.note || row.hold ? "Edit plan" : "Plan"}
                        </button>
                    ) : null}
                </td>
            </tr>
            {editing ? (
                <tr className="bg-white">
                    <td colSpan={5} className="px-3 py-3">
                        <div className="flex flex-wrap items-end gap-3 text-sm">
                            <label className="block">
                                <span className="mb-1 block text-xs text-(--ink-soft)">Pay on</span>
                                <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="rounded-xl border border-(--line) px-3 py-2" />
                            </label>
                            <label className="block min-w-56 flex-1">
                                <span className="mb-1 block text-xs text-(--ink-soft)">Note</span>
                                <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder="e.g. agreed to pay in two parts" className="w-full rounded-xl border border-(--line) px-3 py-2" />
                            </label>
                            <label className="flex items-center gap-2 pb-2">
                                <input type="checkbox" checked={hold} onChange={(event) => setHold(event.target.checked)} /> Put on hold
                            </label>
                            <button type="button" disabled={saving} onClick={() => onSave({ plannedDate: date || undefined, note, hold })} className="rounded-xl bg-(--brand) px-4 py-2 font-medium text-white disabled:opacity-60">
                                Save
                            </button>
                            <button type="button" disabled={saving} onClick={() => onSave(null)} className="rounded-xl border border-(--line) px-4 py-2 font-medium disabled:opacity-60">
                                Back to Odoo&apos;s date
                            </button>
                        </div>
                    </td>
                </tr>
            ) : null}
        </>
    );
}

function WeeksView({ rows, today, currency }: { rows: Row[]; today: string; currency: string }) {
    const overdue = rows.filter((row) => row.effective < today);
    const start = mondayOf(today);
    const weeks = Array.from({ length: 8 }, (_, index) => {
        const from = addDays(start, index * 7);
        const to = addDays(from, 6);
        const list = rows.filter((row) => row.effective >= today && row.effective >= from && row.effective <= to);
        return { from, to, list, total: list.reduce((sum, row) => sum + row.amount, 0) };
    });
    const max = Math.max(1, ...weeks.map((week) => week.total));
    return (
        <div className="mt-4 rounded-2xl border border-(--line) bg-(--card) p-5">
            <h2 className="font-display text-xl">Next 8 weeks</h2>
            <p className="text-sm text-(--ink-soft)">What falls due each week. Overdue payments are listed first.</p>
            <div className="mt-4 space-y-3">
                {overdue.length > 0 ? (
                    <div className="rounded-xl border border-red-200 bg-red-50 p-3">
                        <p className="flex justify-between font-medium text-red-700"><span>Overdue</span><span>{currency} {exact.format(overdue.reduce((sum, row) => sum + row.amount, 0))}</span></p>
                        <p className="mt-1 text-xs text-red-700">{Array.from(new Set(overdue.map((row) => row.vendorName))).slice(0, 6).join(", ")}{new Set(overdue.map((row) => row.vendorName)).size > 6 ? "..." : ""}</p>
                    </div>
                ) : null}
                {weeks.map((week) => {
                    const byVendor = new Map<string, number>();
                    for (const row of week.list) byVendor.set(row.vendorName, (byVendor.get(row.vendorName) ?? 0) + row.amount);
                    const top = Array.from(byVendor.entries()).sort((a, b) => b[1] - a[1]);
                    return (
                        <div key={week.from} className="rounded-xl border border-(--line) bg-white p-3">
                            <div className="flex items-center justify-between gap-3">
                                <p className="font-medium">{dayLabel(week.from)} – {dayLabel(week.to)}</p>
                                <p className="font-semibold">{week.total > 0 ? `${currency} ${exact.format(week.total)}` : "-"}</p>
                            </div>
                            <div className="mt-2 h-2 overflow-hidden rounded-full bg-(--chip)">
                                <div className="h-full bg-(--brand)" style={{ width: `${(week.total / max) * 100}%` }} />
                            </div>
                            {top.length > 0 ? (
                                <p className="mt-2 text-xs text-(--ink-soft)">
                                    {top.slice(0, 5).map(([name, amount]) => `${name} ${compact.format(amount)}`).join(" · ")}
                                    {top.length > 5 ? ` · +${top.length - 5} more` : ""}
                                </p>
                            ) : null}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

function VendorMatrix({ rows, months, onPick }: { rows: Row[]; months: string[]; onPick: (month: string) => void }) {
    const matrix = useMemo(() => {
        const vendors = new Map<number, { name: string; cells: Record<string, number>; total: number }>();
        for (const row of rows) {
            const key = row.bucket === "overdue" ? "overdue" : months.includes(row.bucket) ? row.bucket : "later";
            const vendor = vendors.get(row.vendorId) ?? { name: row.vendorName, cells: {}, total: 0 };
            vendor.cells[key] = (vendor.cells[key] ?? 0) + row.amount;
            vendor.total += row.amount;
            vendors.set(row.vendorId, vendor);
        }
        return Array.from(vendors.values()).sort((a, b) => b.total - a.total);
    }, [rows, months]);
    const peak = Math.max(1, ...matrix.flatMap((vendor) => Object.values(vendor.cells)));
    const columns = ["overdue", ...months, "later"];
    const cell = (value: number | undefined, key: string) => {
        if (!value) return <td key={key} className="px-2 py-1.5 text-right text-(--ink-soft)/40">·</td>;
        const alpha = 0.12 + 0.55 * Math.min(1, value / peak);
        const color = key === "overdue" ? `rgba(239, 68, 68, ${alpha})` : `rgba(37, 99, 235, ${alpha})`;
        return (
            <td key={key} className="px-2 py-1.5 text-right" style={{ background: color }}>
                {key !== "overdue" && key !== "later" ? <button type="button" onClick={() => onPick(key)} className="font-medium">{compact.format(value)}</button> : <span className="font-medium">{compact.format(value)}</span>}
            </td>
        );
    };
    return (
        <div className="mt-4 rounded-2xl border border-(--line) bg-(--card) p-5">
            <h2 className="font-display text-xl">Who we pay, and in which month</h2>
            <p className="text-sm text-(--ink-soft)">Darker means more money. Click a figure to see the payments behind it.</p>
            <div className="mt-4 overflow-x-auto rounded-xl border border-(--line) bg-white">
                <table className="w-full text-sm">
                    <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                        <tr>
                            <th className="sticky left-0 bg-(--chip) px-3 py-2 text-left font-medium">Vendor</th>
                            {columns.map((key) => (
                                <th key={key} className="px-2 py-2 text-right font-medium">{key === "overdue" ? "Overdue" : key === "later" ? "Later" : monthLabel(key)}</th>
                            ))}
                            <th className="px-3 py-2 text-right font-medium">Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        {matrix.map((vendor) => (
                            <tr key={vendor.name} className="border-t border-(--line)">
                                <td className="sticky left-0 max-w-56 truncate bg-white px-3 py-1.5 font-medium">{vendor.name}</td>
                                {columns.map((key) => cell(vendor.cells[key], key))}
                                <td className="px-3 py-1.5 text-right font-semibold">{full.format(vendor.total)}</td>
                            </tr>
                        ))}
                        {matrix.length === 0 ? (
                            <tr>
                                <td colSpan={columns.length + 2} className="p-4 text-center text-(--ink-soft)">Nothing to pay.</td>
                            </tr>
                        ) : (
                            <tr className="border-t-2 border-(--line) bg-(--chip) font-semibold">
                                <td className="sticky left-0 bg-(--chip) px-3 py-2">All vendors</td>
                                {columns.map((key) => (
                                    <td key={key} className="px-2 py-2 text-right">{full.format(matrix.reduce((sum, vendor) => sum + (vendor.cells[key] ?? 0), 0))}</td>
                                ))}
                                <td className="px-3 py-2 text-right">{full.format(matrix.reduce((sum, vendor) => sum + vendor.total, 0))}</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
