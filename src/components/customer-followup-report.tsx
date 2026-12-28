"use client";

import { Fragment, FormEvent, useEffect, useMemo, useState } from "react";
import { AlertCircle, ChevronDown, ChevronUp, Download, Eye, Loader2, Search, Users, X } from "lucide-react";
import { getCustomerFollowupReport, getFollowupCustomers, getFollowupOrderDetails, type FollowupCustomerList, type MyOrderDetails } from "@/lib/client-odoo";
import { LimitedMultiSelect } from "@/components/limited-multi-select";
import { getDisplayCurrency } from "@/lib/display-currency";
import { writeWorkbook } from "@/lib/client-activity";
import { maxFollowupEnd, validateFollowupRange } from "@/lib/followup-range";
import type { OdooCustomerFollowupReport, OdooCustomerFollowupRow, OdooCustomerOption } from "@/types/odoo";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { fmtDate } from "@/lib/i18n/format";

type SortKey = "customerName" | "paymentTerm" | "orderCount" | "salesTotal" | "grossProfit" | "periodPayments" | "totalDue";

function isoDate(date: Date) {
    return date.toISOString().slice(0, 10);
}

function todayISO() {
    return isoDate(new Date());
}

function formatNumber(value: number) {
    return value.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatCurrency(value: number) {
    return `${getDisplayCurrency()} ${formatNumber(value)}`;
}

function formatDate(value: string) {
    if (!value) return "-";
    const date = new Date(value.includes("T") || value.length <= 10 ? value : `${value.replace(" ", "T")}Z`);
    if (Number.isNaN(date.getTime())) return value;
    return fmtDate(date, { day: "numeric", month: "short", year: "numeric" });
}

function daysBetween(startDate: string, endDate: string) {
    return Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000) + 1;
}

/** Quick period choices; every one is within the one-month limit. */
const PRESETS: Array<{ label: MessageKey; range: () => [string, string] }> = [
    {
        label: "cfr.preset.thisMonth",
        range: () => {
            const now = new Date();
            return [isoDate(new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1))), todayISO()];
        },
    },
    {
        label: "cfr.preset.lastMonth",
        range: () => {
            const now = new Date();
            return [
                isoDate(new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1))),
                isoDate(new Date(Date.UTC(now.getFullYear(), now.getMonth(), 0))),
            ];
        },
    },
    {
        label: "cfr.preset.last7",
        range: () => [isoDate(new Date(Date.now() - 6 * 86_400_000)), todayISO()],
    },
    {
        label: "cfr.preset.last15",
        range: () => [isoDate(new Date(Date.now() - 14 * 86_400_000)), todayISO()],
    },
    {
        label: "cfr.preset.last30",
        range: () => [isoDate(new Date(Date.now() - 29 * 86_400_000)), todayISO()],
    },
];

const LISTS: Array<{ key: FollowupCustomerList; label: MessageKey; hint: MessageKey }> = [
    { key: "act", label: "cfr.list.act", hint: "cfr.list.act.hint" },
    { key: "assigned", label: "cfr.list.assigned", hint: "cfr.list.assigned.hint" },
    { key: "all", label: "cfr.list.all", hint: "cfr.list.all.hint" },
];

const ALL_CUSTOMERS = "all";

const DEFAULT_PRESET = PRESETS.find((preset) => preset.label === "cfr.preset.last7") ?? PRESETS[0];

function sanitizeFileName(value: string) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "report";
}

export function CustomerFollowupReport() {
    const { t, tn } = useI18n();
    const [customers, setCustomers] = useState<OdooCustomerOption[]>([]);
    const [customersLoading, setCustomersLoading] = useState(true);
    const [customersError, setCustomersError] = useState<string | null>(null);

    const [list, setList] = useState<FollowupCustomerList>("act");
    // The picked customer ids; the special ALL_CUSTOMERS entry stands for every customer in the list.
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const allSelected = selectedIds.includes(ALL_CUSTOMERS);
    const [startDate, setStartDate] = useState(() => DEFAULT_PRESET.range()[0]);
    const [endDate, setEndDate] = useState(() => DEFAULT_PRESET.range()[1]);

    const [report, setReport] = useState<OdooCustomerFollowupReport | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [filter, setFilter] = useState("");
    const [sortKey, setSortKey] = useState<SortKey>("salesTotal");
    const [sortDesc, setSortDesc] = useState(true);
    const [detail, setDetail] = useState<OdooCustomerFollowupRow | null>(null);
    // The order opened inside the details window (one at a time), with the lines already fetched so reopening is instant.
    const [openOrderId, setOpenOrderId] = useState<number | null>(null);
    const [orderDetails, setOrderDetails] = useState<Record<number, MyOrderDetails>>({});
    const [orderErrors, setOrderErrors] = useState<Record<number, string>>({});
    const [orderLoading, setOrderLoading] = useState<number | null>(null);

    // Loads the customer list for the chosen list type; a newer choice makes an older, slower answer be ignored.
    useEffect(() => {
        let stale = false;
        setCustomersLoading(true);
        setCustomersError(null);
        getFollowupCustomers(list)
            .then((data) => {
                if (stale) return;
                setCustomers(data.customers);
                // Keep only the picked customers that are still in the new list.
                const available = new Set(data.customers.map((customer) => String(customer.id)));
                setSelectedIds((current) => current.filter((id) => id === ALL_CUSTOMERS || available.has(id)));
            })
            .catch((loadError) => {
                if (!stale) setCustomersError(loadError instanceof Error ? loadError.message : t("cfr.failedToLoadCustomers"));
            })
            .finally(() => {
                if (!stale) setCustomersLoading(false);
            });
        return () => {
            stale = true;
        };
    }, [list, t]);

    useEffect(() => {
        if (!detail) return undefined;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") setDetail(null);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [detail]);

    const rangeError = validateFollowupRange(startDate, endDate);
    const customerCount = allSelected ? customers.length : selectedIds.length;
    const canGenerate = !loading && !rangeError && customerCount > 0;

    function changeStart(value: string) {
        setStartDate(value);
        if (!value) return;
        // Keep the end date inside the one-month limit by moving it, instead of leaving the form invalid.
        const limit = maxFollowupEnd(value);
        if (endDate < value) setEndDate(value);
        else if (endDate > limit) setEndDate(limit);
    }

    function toggleOrder(orderId: number) {
        if (openOrderId === orderId) {
            setOpenOrderId(null);
            return;
        }
        setOpenOrderId(orderId);
        if (orderDetails[orderId]) return;
        setOrderLoading(orderId);
        setOrderErrors((current) => {
            const next = { ...current };
            delete next[orderId];
            return next;
        });
        getFollowupOrderDetails(orderId)
            .then((data) => setOrderDetails((current) => ({ ...current, [orderId]: data.order })))
            .catch((loadError) =>
                setOrderErrors((current) => ({ ...current, [orderId]: loadError instanceof Error ? loadError.message : t("cfr.couldNotLoadThis") }))
            )
            .finally(() => setOrderLoading((current) => (current === orderId ? null : current)));
    }

    // Back to how the tab opens: nothing chosen, last 7 days, no report.
    function handleClear() {
        const [from, to] = DEFAULT_PRESET.range();
        setList("act");
        setSelectedIds([]);
        setStartDate(from);
        setEndDate(to);
        setReport(null);
        setError(null);
        setFilter("");
        setDetail(null);
        setOpenOrderId(null);
        setInactiveOnly(false);
    }

    const [inactiveOnly, setInactiveOnly] = useState(false);

    async function runReport(ids: number[], allCustomers: boolean, inactive: boolean) {
        setLoading(true);
        setError(null);
        try {
            const data = await getCustomerFollowupReport({
                customerIds: ids,
                onlyWithOrders: allCustomers && !inactive,
                onlyInactive: inactive,
                startDate,
                endDate,
            });
            setReport(data);
            setInactiveOnly(inactive);
            setFilter("");
            setDetail(null);
            setOpenOrderId(null);
        } catch (generateError) {
            setReport(null);
            setError(generateError instanceof Error ? generateError.message : t("cfr.failedToBuildThe"));
        } finally {
            setLoading(false);
        }
    }

    async function handleGenerate(event: FormEvent) {
        event.preventDefault();
        if (!canGenerate) return;
        const ids = allSelected ? customers.map((customer) => customer.id) : selectedIds.map(Number);
        await runReport(ids, allSelected, false);
    }

    // Every customer of the chosen list that was not invoiced in the period: only the dates are needed.
    async function handleNotActive() {
        if (loading || rangeError || customers.length === 0) return;
        await runReport(customers.map((customer) => customer.id), true, true);
    }

    const rows = useMemo(() => {
        if (!report) return [];
        const query = filter.trim().toLowerCase();
        const list = query
            ? report.rows.filter((row) => [row.customerName, row.paymentTerm, row.salespersonName].some((text) => text.toLowerCase().includes(query)))
            : report.rows;
        const direction = sortDesc ? -1 : 1;
        return [...list].sort((a, b) => {
            const left = a[sortKey] ?? 0;
            const right = b[sortKey] ?? 0;
            if (typeof left === "string" || typeof right === "string") return String(left).localeCompare(String(right)) * direction;
            return (left - right) * direction;
        });
    }, [report, filter, sortKey, sortDesc]);

    function sortBy(key: SortKey) {
        if (key === sortKey) setSortDesc((current) => !current);
        else {
            setSortKey(key);
            setSortDesc(key !== "customerName" && key !== "paymentTerm");
        }
    }

    async function handleExport() {
        if (!report) return;
        const XLSX = await import("xlsx");
        const workbook = XLSX.utils.book_new();
        const withGp = report.costAvailable;
        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.json_to_sheet(
                rows.map((row) => ({
                    [t("cfr.customerWord")]: row.customerName,
                    [t("cfr.h.paymentTerms")]: row.paymentTerm,
                    [t("cfr.salesperson")]: row.salespersonName,
                    [t("cfr.h.salesOrders")]: row.orderCount,
                    [t("cfr.h.salesTotal")]: row.salesTotal,
                    ...(withGp ? { [t("cfr.h.margin")]: row.grossProfit, [t("cfr.x.marginPct")]: row.gpPercent ?? "" } : {}),
                    [t("cfr.h.periodPayments")]: row.periodPayments,
                    [t("cfr.h.totalDue")]: row.totalDue ?? "",
                }))
            ),
            t("cfr.x.customersSheet")
        );
        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.json_to_sheet(
                rows.flatMap((row) =>
                    row.orders.map((order) => ({
                        [t("cfr.customerWord")]: row.customerName,
                        [t("cfr.order")]: order.name,
                        [t("cfr.date")]: formatDate(order.date),
                        [t("cfr.salesperson")]: order.salespersonName,
                        [t("cfr.amount")]: order.amount,
                        ...(withGp ? { [t("cfr.margin")]: order.grossProfit } : {}),
                    }))
                )
            ),
            t("cfr.x.ordersSheet")
        );
        writeWorkbook(XLSX, workbook, `customer-followup-${sanitizeFileName(`${report.startDate}-${report.endDate}`)}.xlsx`);
    }

    const periodDays = !startDate || !endDate || startDate > endDate ? 0 : daysBetween(startDate, endDate);
    const SortIcon = sortDesc ? ChevronDown : ChevronUp;

    function headerCell(label: string, key: SortKey, align: "left" | "right" = "left") {
        return (
            <th className={`px-3 py-2.5 font-medium ${align === "right" ? "text-end" : ""}`} aria-sort={sortKey === key ? (sortDesc ? "descending" : "ascending") : "none"}>
                <button type="button" onClick={() => sortBy(key)} className={`inline-flex items-center gap-1 ${align === "right" ? "flex-row-reverse" : ""} hover:text-(--ink)`}>
                    {label}
                    {sortKey === key ? <SortIcon className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                </button>
            </th>
        );
    }

    return (
        <section>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("cfr.customerFollowupReport")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("cfr.whatYourCustomersOrdered")}
                    </p>
                </div>
                <Users className="h-8 w-8 shrink-0 text-(--brand)" aria-hidden="true" />
            </div>

            <form onSubmit={handleGenerate} className="mt-6 space-y-5 rounded-2xl border border-(--line) bg-(--card) p-5">
                {/* Step 1 */}
                <div>
                    <p className="mb-2 text-sm font-medium">
                        <span className="me-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-(--brand) text-xs text-white">1</span>
                        {t("cfr.whichCustomers")}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        <span className="text-xs text-(--ink-soft)">{t("cfr.customerList")}</span>
                        {LISTS.map((item) => (
                            <button
                                key={item.key}
                                type="button"
                                onClick={() => setList(item.key)}
                                aria-pressed={list === item.key}
                                title={t(item.hint)}
                                className={`rounded-full border px-3 py-1.5 text-xs transition ${
                                    list === item.key ? "border-(--brand) bg-(--brand) font-medium text-white" : "border-(--line) bg-white hover:bg-(--chip)"
                                }`}
                            >
                                {t(item.label)}
                            </button>
                        ))}
                    </div>
                    <div className="mt-3 max-w-2xl">
                        <LimitedMultiSelect
                            values={selectedIds}
                            onChange={(next) => {
                                // "All customers" and individual customers don't mix: the last thing picked wins.
                                if (next.includes(ALL_CUSTOMERS) && !allSelected) setSelectedIds([ALL_CUSTOMERS]);
                                else setSelectedIds(next.filter((id) => id !== ALL_CUSTOMERS));
                            }}
                            options={[
                                {
                                    value: ALL_CUSTOMERS,
                                    label: `${t("cfr.allCustomers")}${customersLoading ? "" : ` (${customers.length})`}`,
                                    description: t("cfr.allCustomersDesc"),
                                },
                                ...customers.map((customer) => ({
                                    value: String(customer.id),
                                    label: customer.name,
                                    description: customer.salespersonName && customer.salespersonName !== "-" ? customer.salespersonName : undefined,
                                })),
                            ]}
                            max={Math.max(1, customers.length + 1)}
                            loading={customersLoading}
                            loadingText={t("cfr.loadingCustomers")}
                            placeholder={t("cfr.searchAndPickOne")}
                            searchPlaceholder={t("cfr.searchPh")}
                        />
                    </div>
                    {customersError ? <p className="mt-2 text-sm text-red-600">{customersError}</p> : null}
                </div>

                {/* Step 2 */}
                <div>
                    <p className="mb-2 text-sm font-medium">
                        <span className="me-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-(--brand) text-xs text-white">2</span>
                        {t("cfr.whichPeriod")}
                    </p>
                    <div className="flex flex-wrap items-end gap-3">
                        <label className="block">
                            <span className="mb-1 block text-xs text-(--ink-soft)">{t("cfr.from")}</span>
                            <input
                                type="date"
                                value={startDate}
                                onChange={(event) => changeStart(event.target.value)}
                                className="rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                            />
                        </label>
                        <label className="block">
                            <span className="mb-1 block text-xs text-(--ink-soft)">{t("cfr.to")}</span>
                            <input
                                type="date"
                                value={endDate}
                                min={startDate || undefined}
                                max={startDate ? maxFollowupEnd(startDate) : undefined}
                                onChange={(event) => setEndDate(event.target.value)}
                                className="rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                            />
                        </label>
                        <div className="flex flex-wrap gap-2">
                            {PRESETS.map((preset) => {
                                const [from, to] = preset.range();
                                // Lit while the dates match this period exactly; typing other dates turns it off.
                                const active = startDate === from && endDate === to;
                                return (
                                    <button
                                        key={preset.label}
                                        type="button"
                                        onClick={() => {
                                            setStartDate(from);
                                            setEndDate(to);
                                        }}
                                        aria-pressed={active}
                                        className={`rounded-full border px-3 py-1.5 text-xs transition ${
                                            active ? "border-(--brand) bg-(--brand) font-medium text-white" : "border-(--line) bg-white hover:bg-(--chip)"
                                        }`}
                                    >
                                        {t(preset.label)}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    {rangeError ? (
                        <p className="mt-2 flex items-center gap-1.5 text-sm text-red-600">
                            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" /> {rangeError}
                        </p>
                    ) : (
                        <p className="mt-2 text-xs text-(--ink-soft)">
                            {t("cfr.period", { start: formatDate(startDate), end: formatDate(endDate), days: tn("cfr.nDays", periodDays) })}
                        </p>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                    <button
                        type="submit"
                        disabled={!canGenerate}
                        className="inline-flex items-center gap-2 rounded-xl bg-(--brand) px-5 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                        {loading ? t("cfr.buildingReport") : t("cfr.generateReport")}
                    </button>
                    <button
                        type="button"
                        onClick={() => void handleNotActive()}
                        disabled={loading || !!rangeError || customersLoading || customers.length === 0}
                        title={t("cfr.listTheCustomersOf")}
                        className="inline-flex items-center gap-2 rounded-xl border border-(--brand) bg-white px-5 py-2.5 text-sm font-medium text-(--brand) hover:bg-(--chip) disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {t("cfr.notActiveCustomersOnly")}
                    </button>
                    <button
                        type="button"
                        onClick={handleClear}
                        disabled={loading}
                        className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-5 py-2.5 text-sm font-medium hover:bg-(--chip) disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {t("cfr.clear")}
                    </button>
                    {selectedIds.length === 0 ? (
                        <span className="text-xs text-(--ink-soft)">{t("cfr.pickAtLeastOne")}</span>
                    ) : null}
                </div>
            </form>

            {error ? <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p> : null}

            {report ? (
                <div className="mt-6 space-y-4">
                    {/* Summary */}
                    <div className={`grid grid-cols-2 gap-3 ${report.costAvailable ? "lg:grid-cols-6" : "lg:grid-cols-5"}`}>
                        <SummaryCard label={t("cfr.customers")} value={String(report.totals.customerCount)} />
                        <SummaryCard
                            label={t("cfr.salesOrders")}
                            value={String(report.totals.orderCount)}
                            note={`${formatDate(report.startDate)} – ${formatDate(report.endDate)}`}
                        />
                        <SummaryCard label={t("cfr.salesTotal")} value={formatCurrency(report.totals.salesTotal)} />
                        {report.costAvailable ? (
                            <SummaryCard
                                label={t("cfr.margin")}
                                value={formatCurrency(report.totals.grossProfit)}
                                note={report.totals.gpPercent !== null ? `${formatNumber(report.totals.gpPercent)}% of delivered` : undefined}
                            />
                        ) : null}
                        <SummaryCard label={t("cfr.periodPayments")} value={formatCurrency(report.totals.periodPayments)} note={t("cfr.receivedInPeriod")} />
                        <SummaryCard label={t("cfr.totalDue")} value={formatCurrency(report.totals.totalDue)} tone="due" />
                    </div>

                    {/* Table */}
                    <div className="rounded-2xl border border-(--line) bg-(--card)">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-(--line) p-3">
                            <div className="relative min-w-[14rem] flex-1 sm:max-w-sm">
                                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                                <input
                                    value={filter}
                                    onChange={(event) => setFilter(event.target.value)}
                                    placeholder={t("cfr.findACustomerPayment")}
                                    className="w-full rounded-xl border border-(--line) bg-white py-2 ps-9 pe-3 text-sm"
                                />
                            </div>
                            <div className="flex items-center gap-3">
                                <span className="text-xs text-(--ink-soft)">
                                    {rows.length === report.rows.length ? tn("cfr.customersCount", rows.length) : t("cfr.shownOf", { shown: rows.length, total: report.rows.length })}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => void handleExport()}
                                    disabled={rows.length === 0}
                                    className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-3 py-2 text-sm font-medium disabled:opacity-50"
                                >
                                    <Download className="h-4 w-4" aria-hidden="true" /> {t("cfr.export")}
                                </button>
                            </div>
                        </div>

                        {report.rows.length === 0 ? (
                            <p className="p-6 text-center text-sm text-(--ink-soft)">{inactiveOnly ? t("cfr.everyInvoiced") : t("cfr.noneInvoiced")}</p>
                        ) : rows.length === 0 ? (
                            <p className="p-6 text-center text-sm text-(--ink-soft)">{t("cfr.noMatch", { filter })}</p>
                        ) : (
                            <div className="max-h-[70vh] overflow-auto">
                                <table className="min-w-full text-start text-sm">
                                    <thead className="sticky top-0 z-10 bg-(--chip) text-(--ink-soft)">
                                        <tr>
                                            {headerCell(t("cfr.customerWord"), "customerName")}
                                            {headerCell(t("cfr.h.paymentTerms"), "paymentTerm")}
                                            {headerCell(t("cfr.h.salesOrders"), "orderCount", "right")}
                                            {headerCell(t("cfr.h.salesTotal"), "salesTotal", "right")}
                                            {report.costAvailable ? headerCell(t("cfr.h.margin"), "grossProfit", "right") : null}
                                            {headerCell(t("cfr.h.periodPayments"), "periodPayments", "right")}
                                            {headerCell(t("cfr.h.totalDue"), "totalDue", "right")}
                                            <th className="px-3 py-2.5 text-end font-medium">{t("cfr.details")}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {rows.map((row) => (
                                            <tr key={row.customerId} className="border-t border-(--line) hover:bg-(--chip)/40">
                                                <td className="max-w-64 px-3 py-2.5">
                                                    <span className="block truncate font-medium">{row.customerName}</span>
                                                    <span className="block truncate text-xs text-(--ink-soft)">{row.salespersonName}</span>
                                                </td>
                                                <td className="px-3 py-2.5 text-(--ink-soft)">{row.paymentTerm || t("cfr.notSet")}</td>
                                                <td className="px-3 py-2.5 text-end tabular-nums">{row.orderCount}</td>
                                                <td className="px-3 py-2.5 text-end font-medium tabular-nums">{formatCurrency(row.salesTotal)}</td>
                                                {report.costAvailable ? (
                                                    <td className={`px-3 py-2.5 text-end tabular-nums ${row.grossProfit < 0 ? "text-red-600" : ""}`}>
                                                        {row.deliveredRevenue > 0 ? (
                                                            <>
                                                                {formatCurrency(row.grossProfit)}
                                                                {row.gpPercent !== null ? <span className="block text-xs text-(--ink-soft)">{formatNumber(row.gpPercent)}%</span> : null}
                                                            </>
                                                        ) : (
                                                            <span className="text-xs text-(--ink-soft)">{row.orderCount > 0 ? t("cfr.notDeliveredYet") : "-"}</span>
                                                        )}
                                                    </td>
                                                ) : null}
                                                <td className={`px-3 py-2.5 text-end tabular-nums ${row.periodPayments > 0 ? "font-medium text-green-700" : "text-(--ink-soft)"}`}>
                                                    {formatCurrency(row.periodPayments)}
                                                </td>
                                                <td className={`px-3 py-2.5 text-end tabular-nums ${row.totalDue && row.totalDue > 0 ? "font-medium text-amber-700" : "text-(--ink-soft)"}`}>
                                                    {row.totalDue === null ? "-" : formatCurrency(row.totalDue)}
                                                </td>
                                                <td className="px-3 py-2.5 text-end">
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setOpenOrderId(null);
                                                            setDetail(row);
                                                        }}
                                                        disabled={row.orderCount === 0}
                                                        className="inline-flex items-center gap-1.5 rounded-lg border border-(--line) bg-white px-2.5 py-1 text-xs font-medium hover:bg-(--chip) disabled:cursor-not-allowed disabled:opacity-40"
                                                        title={row.orderCount === 0 ? t("cfr.noSalesOrdersIn") : t("cfr.seeThisCustomerS")}
                                                    >
                                                        <Eye className="h-3.5 w-3.5" aria-hidden="true" /> {t("cfr.details")}
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot className="sticky bottom-0 bg-(--chip) font-semibold">
                                        <tr className="border-t-2 border-(--line)">
                                            <td className="px-3 py-2.5" colSpan={2}>
                                                {t("cfr.totalCustomers", { count: tn("cfr.customersCount", rows.length) })}
                                            </td>
                                            <td className="px-3 py-2.5 text-end tabular-nums">{rows.reduce((sum, row) => sum + row.orderCount, 0)}</td>
                                            <td className="px-3 py-2.5 text-end tabular-nums">{formatCurrency(rows.reduce((sum, row) => sum + row.salesTotal, 0))}</td>
                                            {report.costAvailable ? (
                                                <td className="px-3 py-2.5 text-end tabular-nums">{formatCurrency(rows.reduce((sum, row) => sum + row.grossProfit, 0))}</td>
                                            ) : null}
                                            <td className="px-3 py-2.5 text-end tabular-nums">{formatCurrency(rows.reduce((sum, row) => sum + row.periodPayments, 0))}</td>
                                            <td className="px-3 py-2.5 text-end tabular-nums">{formatCurrency(rows.reduce((sum, row) => sum + (row.totalDue ?? 0), 0))}</td>
                                            <td />
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        )}
                    </div>
                    <p className="text-xs text-(--ink-soft)">
                        {t("cfr.footnote", { from: formatDate(report.startDate), to: formatDate(report.endDate) })}
                        {report.costAvailable ? t("cfr.footnoteMargin") : " "}
                        {t("cfr.footnotePayments")}
                    </p>
                </div>
            ) : null}

            {detail && report ? (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget) setDetail(null);
                    }}
                >
                    <div role="dialog" aria-modal="true" aria-label={t("cfr.ordersOfAria", { name: detail.customerName })} className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-2xl border border-(--line) bg-(--card) shadow-xl">
                        <div className="flex items-start justify-between gap-4 border-b border-(--line) p-5">
                            <div className="min-w-0">
                                <h2 className="truncate font-display text-xl">{detail.customerName}</h2>
                                <p className="mt-0.5 text-sm text-(--ink-soft)">
                                    {t("cfr.ordersFromTo", { from: formatDate(report.startDate), to: formatDate(report.endDate) })}
                                    {detail.paymentTerm ? ` · ${detail.paymentTerm}` : ""}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setDetail(null)}
                                className="rounded-lg border border-(--line) p-1.5 text-(--ink-soft) hover:bg-(--chip)"
                                aria-label={t("cfr.close")}
                                autoFocus
                            >
                                <X className="h-4 w-4" aria-hidden="true" />
                            </button>
                        </div>
                        <div className="overflow-auto p-5">
                            <table className="min-w-full text-start text-sm">
                                <thead className="text-(--ink-soft)">
                                    <tr>
                                        <th className="px-3 py-2 font-medium">{t("cfr.order")}</th>
                                        <th className="px-3 py-2 font-medium">{t("cfr.date")}</th>
                                        <th className="px-3 py-2 font-medium">{t("cfr.salesperson")}</th>
                                        <th className="px-3 py-2 text-end font-medium">{t("cfr.amount")}</th>
                                        {report.costAvailable ? <th className="px-3 py-2 text-end font-medium">{t("cfr.margin")}</th> : null}
                                    </tr>
                                </thead>
                                <tbody>
                                    {detail.orders.map((order) => {
                                        const open = openOrderId === order.id;
                                        const columns = report.costAvailable ? 5 : 4;
                                        return (
                                            <Fragment key={order.id}>
                                                <tr
                                                    onClick={() => toggleOrder(order.id)}
                                                    className={`cursor-pointer border-t border-(--line) hover:bg-(--chip)/40 ${open ? "bg-(--chip)/50" : ""}`}
                                                >
                                                    <td className="px-3 py-2 font-medium">
                                                        <button
                                                            type="button"
                                                            aria-expanded={open}
                                                            onClick={(event) => {
                                                                event.stopPropagation();
                                                                toggleOrder(order.id);
                                                            }}
                                                            className="inline-flex items-center gap-1.5 text-start"
                                                            title={open ? t("cfr.hideTheOrderLines") : t("cfr.showTheOrderLines")}
                                                        >
                                                            <ChevronDown className={`h-4 w-4 shrink-0 text-(--ink-soft) transition ${open ? "" : "-rotate-90"}`} aria-hidden="true" />
                                                            {order.name}
                                                        </button>
                                                    </td>
                                                    <td className="px-3 py-2 text-(--ink-soft)">{formatDate(order.date)}</td>
                                                    <td className="px-3 py-2 text-(--ink-soft)">{order.salespersonName}</td>
                                                    <td className="px-3 py-2 text-end tabular-nums">{formatCurrency(order.amount)}</td>
                                                    {report.costAvailable ? (
                                                        <td className={`px-3 py-2 text-end tabular-nums ${order.grossProfit < 0 ? "text-red-600" : ""}`}>
                                                            {order.deliveredRevenue > 0 ? (
                                                                <>
                                                                    {formatCurrency(order.grossProfit)}
                                                                    <span className="block text-xs text-(--ink-soft)">{formatNumber((order.grossProfit / order.deliveredRevenue) * 100)}%</span>
                                                                </>
                                                            ) : (
                                                                <span className="text-xs text-(--ink-soft)">{t("cfr.notDeliveredYet")}</span>
                                                            )}
                                                        </td>
                                                    ) : null}
                                                </tr>
                                                {open ? (
                                                    <tr className="bg-(--chip)/30">
                                                        <td colSpan={columns} className="px-3 pb-4 pt-2">
                                                            <OrderLines
                                                                order={orderDetails[order.id]}
                                                                loading={orderLoading === order.id}
                                                                error={orderErrors[order.id]}
                                                                onRetry={() => {
                                                                    setOpenOrderId(null);
                                                                    window.setTimeout(() => toggleOrder(order.id), 0);
                                                                }}
                                                            />
                                                        </td>
                                                    </tr>
                                                ) : null}
                                            </Fragment>
                                        );
                                    })}
                                </tbody>
                                <tfoot>
                                    <tr className="border-t-2 border-(--line) font-semibold">
                                        <td className="px-3 py-2" colSpan={3}>
                                            {t("cfr.totalOrders", { count: tn("cfr.ordersCount", detail.orderCount) })}
                                        </td>
                                        <td className="px-3 py-2 text-end tabular-nums">{formatCurrency(detail.salesTotal)}</td>
                                        {report.costAvailable ? <td className="px-3 py-2 text-end tabular-nums">{formatCurrency(detail.grossProfit)}</td> : null}
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    </div>
                </div>
            ) : null}
        </section>
    );
}

function OrderLines({ order, loading, error, onRetry }: { order: MyOrderDetails | undefined; loading: boolean; error: string | undefined; onRetry: () => void }) {
    const { t } = useI18n();
    if (loading || (!order && !error)) {
        return (
            <p className="flex items-center gap-2 py-3 text-sm text-(--ink-soft)">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("cfr.loadingTheOrderLines")}
            </p>
        );
    }
    if (error || !order) {
        return (
            <p className="flex flex-wrap items-center gap-3 py-3 text-sm text-red-600">
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" /> {error ?? t("cfr.couldNotLoadOrder")}
                <button type="button" onClick={onRetry} className="rounded-lg border border-(--line) bg-white px-2.5 py-1 text-xs font-medium text-(--ink)">
                    {t("cfr.tryAgain")}
                </button>
            </p>
        );
    }
    const money = (value: number) => `${order.currencyCode} ${formatNumber(value)}`;
    return (
        <div className="rounded-xl border border-(--line) bg-white p-4">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                <div>
                    <dt className="text-xs text-(--ink-soft)">{t("cfr.status")}</dt>
                    <dd className="font-medium">{order.state}</dd>
                </div>
                <div>
                    <dt className="text-xs text-(--ink-soft)">{t("cfr.paymentTerms")}</dt>
                    <dd className="font-medium">{order.paymentTerms || t("common.notSet")}</dd>
                </div>
                <div>
                    <dt className="text-xs text-(--ink-soft)">{t("cfr.salesperson")}</dt>
                    <dd className="font-medium">{order.salesperson || "-"}</dd>
                </div>
                <div>
                    <dt className="text-xs text-(--ink-soft)">{t("cfr.customerReference")}</dt>
                    <dd className="font-medium">{order.customerRef || "-"}</dd>
                </div>
            </dl>
            <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-start text-sm">
                    <thead className="text-xs text-(--ink-soft)">
                        <tr>
                            <th className="py-1.5 pe-3 font-medium">{t("cfr.product")}</th>
                            <th className="px-3 py-1.5 text-end font-medium">{t("cfr.qty")}</th>
                            <th className="px-3 py-1.5 text-end font-medium">{t("cfr.delivered")}</th>
                            <th className="px-3 py-1.5 text-end font-medium">{t("cfr.unitPrice")}</th>
                            <th className="px-3 py-1.5 text-end font-medium">{t("cfr.disc")}</th>
                            <th className="py-1.5 ps-3 text-end font-medium">{t("cfr.subtotal")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {order.lines.map((line) =>
                            line.kind === "product" ? (
                                <tr key={line.id} className="border-t border-(--line)">
                                    <td className="py-1.5 pe-3">
                                        <span className="block font-medium">{line.productName || line.description}</span>
                                    </td>
                                    <td className="px-3 py-1.5 text-end tabular-nums">{formatNumber(line.quantity)}</td>
                                    <td className="px-3 py-1.5 text-end tabular-nums text-(--ink-soft)">{line.delivered === null ? "-" : formatNumber(line.delivered)}</td>
                                    <td className="px-3 py-1.5 text-end tabular-nums">{formatNumber(line.priceUnit)}</td>
                                    <td className="px-3 py-1.5 text-end tabular-nums text-(--ink-soft)">{line.discount ? `${formatNumber(line.discount)}%` : "-"}</td>
                                    <td className="py-1.5 ps-3 text-end font-medium tabular-nums">{formatNumber(line.subtotal)}</td>
                                </tr>
                            ) : (
                                <tr key={line.id} className="border-t border-(--line)">
                                    <td colSpan={6} className={`py-1.5 text-xs ${line.kind === "section" ? "font-semibold" : "italic text-(--ink-soft)"}`}>
                                        {line.description}
                                    </td>
                                </tr>
                            )
                        )}
                    </tbody>
                </table>
            </div>
            <div className="mt-3 flex flex-col items-end gap-0.5 border-t border-(--line) pt-2 text-sm">
                <p className="text-(--ink-soft)">{t("cfr.untaxed", { value: money(order.amountUntaxed) })}</p>
                <p className="text-(--ink-soft)">{t("cfr.vat", { value: money(order.amountTax) })}</p>
                <p className="font-semibold">{t("cfr.total", { value: money(order.amountTotal) })}</p>
            </div>
            {order.note ? <p className="mt-2 text-xs text-(--ink-soft)">{t("cfr.note", { note: order.note })}</p> : null}
        </div>
    );
}

function SummaryCard({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "due" }) {
    return (
        <div className="rounded-2xl border border-(--line) bg-(--card) p-4">
            <p className="text-sm text-(--ink-soft)">{label}</p>
            <p className={`mt-1 font-display text-2xl ${tone === "due" ? "text-amber-700" : ""}`}>{value}</p>
            {note ? <p className="text-xs text-(--ink-soft)">{note}</p> : null}
        </div>
    );
}
