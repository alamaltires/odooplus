"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, ChevronDown, ChevronRight, Download, Pause, RefreshCw } from "lucide-react";
import { getPaymentPlan, getPaymentTracking, savePaymentBudget, savePaymentPlanEntry } from "@/lib/client-odoo";
import { writeWorkbook } from "@/lib/client-activity";
import { useI18n } from "@/lib/i18n/provider";
import { fmtDate, fmtNumber } from "@/lib/i18n/format";
import type { MessageKey } from "@/lib/i18n/messages/en";
import type { PayItem, PaymentPlan, PaymentTrackingResponse, PlanEntry } from "@/lib/payment-tracking";

type Row = PayItem & { effective: string; planned: boolean; hold: boolean; note: string; bucket: string };
type View = "months" | "vendors" | "weeks";

// Number formatters follow the language of the page (Western digits in both languages).
const full = { format: (value: number) => fmtNumber(value, { maximumFractionDigits: 0 }) };
const exact = { format: (value: number) => fmtNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) };
const compact = { format: (value: number) => fmtNumber(value, { notation: "compact", maximumFractionDigits: 2 }) };

const KIND_LABEL: Record<PayItem["kind"], MessageKey> = { bill: "pt.kind.bill", draft: "pt.kind.draft", po: "pt.kind.po" };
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
    return fmtDate(new Date(Date.UTC(year, month - 1, 1)), { month: long ? "long" : "short", year: long ? "numeric" : "2-digit", timeZone: "UTC" });
}

function monthName(key: string) {
    const [year, month] = key.split("-").map(Number);
    return fmtDate(new Date(Date.UTC(year, month - 1, 1)), { month: "long", timeZone: "UTC" });
}

function dayLabel(iso: string) {
    return fmtDate(new Date(`${iso}T00:00:00Z`), { day: "numeric", month: "short", timeZone: "UTC" });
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
    const { t, tn } = useI18n();
    const [data, setData] = useState<PaymentTrackingResponse | null>(null);
    const [plan, setPlan] = useState<(PaymentPlan & { canEdit: boolean }) | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [includeOrders, setIncludeOrders] = useState(false);
    const [includeDrafts, setIncludeDrafts] = useState(false);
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
            const [result, saved] = await Promise.all([getPaymentTracking({ includeOrders, includeDrafts }), getPaymentPlan()]);
            setData(result);
            setPlan(saved);
        } catch (loadError) {
            setError(loadError instanceof Error ? loadError.message : t("pt.loadFailed"));
        } finally {
            setLoading(false);
        }
    }, [includeOrders, includeDrafts, t]);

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

    async function savePlan(key: string, entry: PlanEntry | null) {
        setSaving(true);
        try {
            setPlan(await savePaymentPlanEntry(key, entry));
            setEditing(null);
        } catch (saveError) {
            setError(saveError instanceof Error ? saveError.message : t("pt.saveFailed"));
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
            setError(saveError instanceof Error ? saveError.message : t("pt.budgetFailed"));
        }
    }

    async function exportExcel() {
        if (!data) return;
        const XLSX = await import("xlsx");
        const sheet = visibleRows.map((row) => ({
            [t("pt.xl.duePlan")]: row.effective,
            [t("pt.xl.odooDue")]: row.dueDate,
            [t("pt.xl.month")]: row.bucket === "overdue" ? t("pt.overdue") : row.bucket === "hold" ? t("pt.onHold") : row.effective.slice(0, 7),
            [t("pt.xl.vendor")]: row.vendorName,
            [t("pt.xl.type")]: t(KIND_LABEL[row.kind]),
            [t("pt.xl.reference")]: row.ref,
            [t("pt.xl.vendorRef")]: row.supplierRef,
            [t("pt.xl.company")]: row.companyName,
            [t("pt.xl.amount", { currency: data.currency })]: row.amount,
            [t("pt.xl.gross")]: row.gross,
            [t("pt.xl.origCurrency")]: row.foreignCurrency,
            [t("pt.xl.origAmount")]: row.foreignAmount ?? "",
            [t("pt.xl.term")]: row.term,
            [t("pt.xl.instalment")]: row.installment,
            [t("pt.xl.estimated")]: row.estimated ? t("pt.xl.yes") : "",
            [t("pt.xl.note")]: row.note,
        }));
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(sheet), t("pt.xl.sheet"));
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
          ? t("pt.headline.overdue", { currency: "AED", total: full.format(kpis.overdue + kpis.restOfMonth), month: monthName(thisMonth), overdue: full.format(kpis.overdue) })
          : t("pt.headline.ok", { currency: "AED", rest: full.format(kpis.restOfMonth), next: full.format(kpis.nextMonth) });

    return (
        <section>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("pt.title")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">{t("pt.subtitle")}</p>
                </div>
                <div className="flex items-center gap-2">
                    <button type="button" onClick={() => void exportExcel()} disabled={!data} className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium disabled:opacity-50">
                        <Download className="h-4 w-4" aria-hidden="true" /> {t("pt.export")}
                    </button>
                    <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
                        <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" /> {loading ? t("pt.loading") : t("pt.refresh")}
                    </button>
                </div>
            </div>

            {error ? <p className="mt-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}
            {loading && !data ? <p className="mt-6 text-sm text-(--ink-soft)">{t("pt.reading")}</p> : null}

            {data && plan ? (
                <>
                    <div className="mt-5 rounded-2xl border border-(--line) bg-(--card) p-5">
                        <p className="flex items-center gap-2 font-display text-xl">
                            <CalendarClock className="h-5 w-5 text-(--brand)" aria-hidden="true" />
                            {headline}
                        </p>
                        {data.unconverted.length > 0 ? <p className="mt-3 text-xs text-amber-700">{t("pt.noRate", { list: data.unconverted.join(t("cs.list.sep")) })}</p> : null}
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
                        <Kpi label={t("pt.kpi.overdue")} value={kpis.overdue} tone="red" hint={t("pt.kpi.vendors", { count: fmtNumber(kpis.overdueVendors) })} onClick={() => { setView("months"); setSelected("overdue"); }} />
                        <Kpi label={t("pt.kpi.week")} value={kpis.week} onClick={() => setView("weeks")} />
                        <Kpi label={t("pt.kpi.rest")} value={kpis.restOfMonth} onClick={() => { setView("months"); setSelected(thisMonth); }} />
                        <Kpi label={nextMonth ? monthName(nextMonth) : t("pt.kpi.nextMonth")} value={kpis.nextMonth} onClick={() => { setView("months"); setSelected(nextMonth); }} />
                        <Kpi label={t("pt.kpi.ninety")} value={kpis.ninety} />
                        <Kpi label={t("pt.kpi.hold")} value={kpis.held} tone="muted" hint={t("pt.kpi.notCounted")} onClick={() => { setView("months"); setSelected("hold"); }} />
                    </div>

                    <div className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border border-(--line) bg-(--card) p-4 text-sm">
                        <div className="inline-flex rounded-xl border border-(--line) bg-white p-1">
                            {([["months", "pt.view.months"], ["weeks", "pt.view.weeks"], ["vendors", "pt.view.vendors"]] as const).map(([key, label]) => (
                                <button key={key} type="button" onClick={() => setView(key)} className={`rounded-lg px-3 py-1.5 font-medium ${view === key ? "bg-(--brand) text-white" : "text-(--ink-soft)"}`}>
                                    {t(label)}
                                </button>
                            ))}
                        </div>
                        <label className="block min-w-48 flex-1">
                            <span className="mb-1 block text-xs text-(--ink-soft)">{t("pt.find")}</span>
                            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("pt.findPh")} className="w-full rounded-xl border border-(--line) bg-white px-3 py-2" />
                        </label>
                        {[
                            { label: t("pt.openPos"), on: includeOrders, set: setIncludeOrders },
                            { label: t("pt.draftBills"), on: includeDrafts, set: setIncludeDrafts },
                        ].map((toggle) => (
                            <button key={toggle.label} type="button" role="switch" aria-checked={toggle.on} onClick={() => toggle.set((current) => !current)} className="flex items-center gap-3 pb-2 text-sm font-medium">
                                <span className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-300 ${toggle.on ? "bg-(--brand)" : "bg-(--line)"}`}>
                                    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform duration-300 ${toggle.on ? "translate-x-5.5 rtl:-translate-x-5.5" : "translate-x-0.5 rtl:-translate-x-0.5"}`} />
                                </span>
                                {toggle.label}
                            </button>
                        ))}
                    </div>

                    {view === "months" ? (
                        <>
                            <div className="mt-4 rounded-2xl border border-(--line) bg-(--card) p-5">
                                <div className="flex items-baseline justify-between gap-3">
                                    <h2 className="font-display text-xl">{t("pt.cashTitle")}</h2>
                                    <p className="flex items-center gap-3 text-xs text-(--ink-soft)">
                                        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-(--brand)" /> {t("pt.legend.bills")}</span>
                                        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border border-(--brand) bg-(--brand-soft)" /> {t("pt.legend.estimates")}</span>
                                        <span className="inline-flex items-center gap-1"><span className="h-0 w-4 border-t-2 border-dashed border-gray-800" /> {t("pt.legend.setAside")}</span>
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
                                                    {budget !== undefined ? <span className="absolute inset-x-0 border-t-2 border-dashed border-gray-800" style={{ bottom: height(budget) }} /> : null}
                                                </span>
                                                <span className="text-xs font-medium">{key === "overdue" ? t("pt.overdue") : key === "later" ? t("pt.later") : monthLabel(key)}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="mt-4 rounded-2xl border border-(--line) bg-(--card) p-5">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div>
                                        <h2 className="font-display text-xl">{activeKey === "overdue" ? t("pt.overdue") : activeKey === "later" ? t("pt.laterThan") : activeKey === "hold" ? t("pt.onHold") : monthLabel(activeKey, true)}</h2>
                                        <p className="text-sm text-(--ink-soft)">
                                            {currency} {exact.format(selectedTotal)} · {tn("pt.vendors", vendorGroups.length)} · {tn("pt.payments", selectedRows.length)}
                                        </p>
                                    </div>
                                    {months.includes(activeKey) ? (
                                        <BudgetBox key={activeKey} month={activeKey} budget={selectedBudget} total={selectedTotal} canEdit={plan.canEdit} onSave={saveBudget} />
                                    ) : null}
                                </div>

                                <div className="mt-4 divide-y divide-(--line) rounded-xl border border-(--line) bg-white">
                                    {vendorGroups.length === 0 ? <p className="p-4 text-sm text-(--ink-soft)">{t("pt.nothing")}</p> : null}
                                    {vendorGroups.map((group) => {
                                        const open = openVendors.has(group.id) || search.trim().length > 0;
                                        return (
                                            <Fragment key={group.id}>
                                                <button type="button" onClick={() => setOpenVendors((current) => { const next = new Set(current); if (next.has(group.id)) next.delete(group.id); else next.add(group.id); return next; })} className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-(--chip)/50">
                                                    {open ? <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 shrink-0 rtl:rotate-180" aria-hidden="true" />}
                                                    <span className="min-w-0 flex-1 truncate font-medium">{group.name}</span>
                                                    <span className="text-xs text-(--ink-soft)">{tn("pt.items", group.rows.length)}</span>
                                                    <span className="w-32 text-end font-semibold">{exact.format(group.total)}</span>
                                                </button>
                                                {open ? (
                                                    <div className="bg-(--chip)/40 px-4 pb-3">
                                                        <table className="w-full text-start text-sm">
                                                            <thead className="text-xs text-(--ink-soft)">
                                                                <tr>
                                                                    <th className="py-2 pe-3 font-medium">{t("pt.col.due")}</th>
                                                                    <th className="py-2 pe-3 font-medium">{t("pt.col.document")}</th>
                                                                    <th className="py-2 pe-3 font-medium">{t("pt.col.terms")}</th>
                                                                    <th className="py-2 pe-3 text-end font-medium">{t("pt.col.amount")}</th>
                                                                    <th className="py-2 font-medium">{t("pt.col.plan")}</th>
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
                        {t("pt.footnote")}
                    </p>
                </>
            ) : null}
        </section>
    );
}

function Kpi({ label, value, hint, tone, onClick }: { label: string; value: number; hint?: string; tone?: "red" | "muted"; onClick?: () => void }) {
    const color = tone === "red" && value > 0 ? "text-red-600" : tone === "muted" ? "text-(--ink-soft)" : "";
    return (
        <button type="button" onClick={onClick} disabled={!onClick} className="rounded-xl border border-(--line) bg-(--card) p-3 text-start enabled:hover:bg-(--brand-soft)/40">
            <p className="text-xs text-(--ink-soft)">{label}</p>
            <p className={`text-xl font-semibold ${color}`}>{compact.format(value)}</p>
            <p className="text-xs text-(--ink-soft)">{hint ?? "AED"}</p>
        </button>
    );
}

function BudgetBox({ month, budget, total, canEdit, onSave }: { month: string; budget: number | undefined; total: number; canEdit: boolean; onSave: (month: string, text: string) => void }) {
    const [text, setText] = useState(budget !== undefined ? String(budget) : "");
    const gap = budget !== undefined ? budget - total : null;
    const { t } = useI18n();
    return (
        <div className="flex flex-wrap items-end gap-3 text-sm">
            <label className="block">
                <span className="mb-1 block text-xs text-(--ink-soft)">{t("pt.budgetLabel", { month: monthLabel(month) })}</span>
                <input value={text} disabled={!canEdit} onChange={(event) => setText(event.target.value)} onBlur={() => onSave(month, text)} onKeyDown={(event) => event.key === "Enter" && (event.target as HTMLInputElement).blur()} inputMode="decimal" placeholder={t("pt.notSet")} className="w-40 rounded-xl border border-(--line) bg-white px-3 py-2 disabled:opacity-60" />
            </label>
            {gap !== null ? (
                <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${gap < 0 ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"}`}>
                    {gap < 0 ? t("pt.short", { amount: full.format(-gap) }) : t("pt.spare", { amount: full.format(gap) })}
                </span>
            ) : null}
        </div>
    );
}

function ItemRow({ row, today, currency, canEdit, editing, saving, onEdit, onSave }: { row: Row; today: string; currency: string; canEdit: boolean; editing: boolean; saving: boolean; onEdit: () => void; onSave: (entry: PlanEntry | null) => void }) {
    const [date, setDate] = useState(row.planned ? row.effective : "");
    const [note, setNote] = useState(row.note);
    const [hold, setHold] = useState(row.hold);
    const { t, tn } = useI18n();
    const late = row.effective < today ? Math.round((Date.parse(today) - Date.parse(row.effective)) / 86400000) : 0;
    return (
        <>
            <tr className="border-t border-(--line) align-top">
                <td className="whitespace-nowrap py-2 pe-3">
                    <span className={late > 0 ? "font-medium text-red-600" : ""}>{dayLabel(row.effective)}</span>
                    {late > 0 ? <span className="block text-xs text-red-600">{tn("pt.daysLate", late)}</span> : null}
                    {row.planned ? <span className="block text-xs text-(--ink-soft)">{t("pt.was", { date: dayLabel(row.dueDate) })}</span> : null}
                    {row.movedToToday && !row.planned ? <span className="block text-xs text-(--ink-soft)">{t("pt.anyDay")}</span> : null}
                </td>
                <td className="py-2 pe-3">
                    <span className={`me-2 rounded-full px-2 py-0.5 text-xs font-semibold ${KIND_STYLE[row.kind]}`}>{t(KIND_LABEL[row.kind])}</span>
                    <span className="font-medium">{row.ref}</span>
                    {row.installment ? <span className="ms-1 text-xs text-(--ink-soft)">({row.installment})</span> : null}
                    {row.basis ? <span className="ms-2 rounded-full bg-(--chip) px-2 py-0.5 text-[11px] font-medium text-(--ink-soft)">{t("pt.basisDate", { basis: row.basis })}</span> : null}
                    <span className="block text-xs text-(--ink-soft)">{[row.supplierRef, row.companyName].filter(Boolean).join(" · ")}</span>
                    {row.note ? <span className="block text-xs italic text-(--ink-soft)">{row.note}</span> : null}
                </td>
                <td className="py-2 pe-3 text-xs text-(--ink-soft)">{row.term || "-"}</td>
                <td className="whitespace-nowrap py-2 pe-3 text-end">
                    <span className="font-medium">{exact.format(row.amount)}</span>
                    {row.creditApplied > 0 ? <span className="block text-xs text-green-700">{t("pt.creditLine", { amount: exact.format(row.creditApplied) })}</span> : null}
                    {row.foreignAmount !== null && row.foreignCurrency && row.foreignCurrency !== currency ? <span className="block text-xs text-(--ink-soft)">{row.foreignCurrency} {exact.format(row.foreignAmount)}</span> : null}
                </td>
                <td className="py-2">
                    {row.hold ? <span className="me-2 inline-flex items-center gap-1 rounded-full bg-gray-200 px-2 py-0.5 text-xs font-semibold"><Pause className="h-3 w-3" aria-hidden="true" /> {t("pt.hold")}</span> : null}
                    {canEdit ? (
                        <button type="button" onClick={onEdit} className="rounded-lg border border-(--line) bg-white px-2.5 py-1 text-xs font-medium">
                            {editing ? t("pt.close") : row.planned || row.note || row.hold ? t("pt.editPlan") : t("pt.plan")}
                        </button>
                    ) : null}
                </td>
            </tr>
            {editing ? (
                <tr className="bg-white">
                    <td colSpan={5} className="px-3 py-3">
                        <div className="flex flex-wrap items-end gap-3 text-sm">
                            <label className="block">
                                <span className="mb-1 block text-xs text-(--ink-soft)">{t("pt.payOn")}</span>
                                <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="rounded-xl border border-(--line) px-3 py-2" />
                            </label>
                            <label className="block min-w-56 flex-1">
                                <span className="mb-1 block text-xs text-(--ink-soft)">{t("pt.note")}</span>
                                <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} placeholder={t("pt.notePh")} className="w-full rounded-xl border border-(--line) px-3 py-2" />
                            </label>
                            <label className="flex items-center gap-2 pb-2">
                                <input type="checkbox" checked={hold} onChange={(event) => setHold(event.target.checked)} /> {t("pt.putOnHold")}
                            </label>
                            <button type="button" disabled={saving} onClick={() => onSave({ plannedDate: date || undefined, note, hold })} className="rounded-xl bg-(--brand) px-4 py-2 font-medium text-white disabled:opacity-60">
                                {t("pt.save")}
                            </button>
                            <button type="button" disabled={saving} onClick={() => onSave(null)} className="rounded-xl border border-(--line) px-4 py-2 font-medium disabled:opacity-60">
                                {t("pt.backToOdoo")}
                            </button>
                        </div>
                    </td>
                </tr>
            ) : null}
        </>
    );
}

function WeeksView({ rows, today, currency }: { rows: Row[]; today: string; currency: string }) {
    const { t } = useI18n();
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
            <h2 className="font-display text-xl">{t("pt.weeks.title")}</h2>
            <p className="text-sm text-(--ink-soft)">{t("pt.weeks.sub")}</p>
            <div className="mt-4 space-y-3">
                {overdue.length > 0 ? (
                    <div className="rounded-xl border border-red-200 bg-red-50 p-3">
                        <p className="flex justify-between font-medium text-red-700"><span>{t("pt.overdue")}</span><span>{currency} {exact.format(overdue.reduce((sum, row) => sum + row.amount, 0))}</span></p>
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
                                    {top.length > 5 ? t("pt.more", { count: top.length - 5 }) : ""}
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
    const { t } = useI18n();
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
        if (!value) return <td key={key} className="px-2 py-1.5 text-end text-(--ink-soft)/40">·</td>;
        const alpha = 0.12 + 0.55 * Math.min(1, value / peak);
        const color = key === "overdue" ? `rgba(239, 68, 68, ${alpha})` : `rgba(37, 99, 235, ${alpha})`;
        return (
            <td key={key} className="px-2 py-1.5 text-end" style={{ background: color }}>
                {key !== "overdue" && key !== "later" ? <button type="button" onClick={() => onPick(key)} className="font-medium">{compact.format(value)}</button> : <span className="font-medium">{compact.format(value)}</span>}
            </td>
        );
    };
    return (
        <div className="mt-4 rounded-2xl border border-(--line) bg-(--card) p-5">
            <h2 className="font-display text-xl">{t("pt.matrix.title")}</h2>
            <p className="text-sm text-(--ink-soft)">{t("pt.matrix.sub")}</p>
            <div className="mt-4 overflow-x-auto rounded-xl border border-(--line) bg-white">
                <table className="w-full text-sm">
                    <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                        <tr>
                            <th className="sticky start-0 bg-(--chip) px-3 py-2 text-start font-medium">{t("pt.matrix.vendor")}</th>
                            {columns.map((key) => (
                                <th key={key} className="px-2 py-2 text-end font-medium">{key === "overdue" ? t("pt.overdue") : key === "later" ? t("pt.later") : monthLabel(key)}</th>
                            ))}
                            <th className="px-3 py-2 text-end font-medium">{t("pt.matrix.total")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {matrix.map((vendor) => (
                            <tr key={vendor.name} className="border-t border-(--line)">
                                <td className="sticky start-0 max-w-56 truncate bg-white px-3 py-1.5 font-medium">{vendor.name}</td>
                                {columns.map((key) => cell(vendor.cells[key], key))}
                                <td className="px-3 py-1.5 text-end font-semibold">{full.format(vendor.total)}</td>
                            </tr>
                        ))}
                        {matrix.length === 0 ? (
                            <tr>
                                <td colSpan={columns.length + 2} className="p-4 text-center text-(--ink-soft)">{t("pt.matrix.nothing")}</td>
                            </tr>
                        ) : (
                            <tr className="border-t-2 border-(--line) bg-(--chip) font-semibold">
                                <td className="sticky start-0 bg-(--chip) px-3 py-2">{t("pt.matrix.all")}</td>
                                {columns.map((key) => (
                                    <td key={key} className="px-2 py-2 text-end">{full.format(matrix.reduce((sum, vendor) => sum + (vendor.cells[key] ?? 0), 0))}</td>
                                ))}
                                <td className="px-3 py-2 text-end">{full.format(matrix.reduce((sum, vendor) => sum + vendor.total, 0))}</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
