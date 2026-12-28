"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays, CreditCard, Download, FileText, Mail, MapPin, Phone, ShoppingCart, Target, UserSearch } from "lucide-react";
import { getCustomerActivityReport, getCustomers } from "@/lib/client-odoo";
import { Select2 } from "@/components/select2";
import { BrandSalesTree } from "@/components/brand-sales-tree";
import { CustomerFollowupReport } from "@/components/customer-followup-report";
import type { OdooCustomerActivityOrder, OdooCustomerActivityReport, OdooCustomerOption } from "@/types/odoo";
import { getDisplayCurrency } from "@/lib/display-currency";
import { writeWorkbook } from "@/lib/client-activity";
import { useI18n } from "@/lib/i18n/provider";
import { fmtDate } from "@/lib/i18n/format";

function todayISO() {
    return new Date().toISOString().slice(0, 10);
}

function monthsAgoISO(months: number) {
    const date = new Date();
    date.setMonth(date.getMonth() - months);
    return date.toISOString().slice(0, 10);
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

function daysSince(value: string) {
    if (!value) return null;
    const date = new Date(`${value.replace(" ", "T")}Z`);
    if (Number.isNaN(date.getTime())) return null;
    return Math.max(0, Math.floor((Date.now() - date.getTime()) / 86_400_000));
}

function sanitizeFileName(value: string) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "customer";
}

/** Same thresholds the Salesperson Activity app uses for its monthly-target pill. */
function targetTone(percent: number | null) {
    if (percent === null) return { bar: "bg-slate-300", pill: "bg-(--chip) text-(--ink-soft)" };
    if (percent >= 100) return { bar: "bg-emerald-500", pill: "bg-emerald-100 text-emerald-700" };
    if (percent >= 75) return { bar: "bg-amber-500", pill: "bg-amber-100 text-amber-800" };
    return { bar: "bg-red-500", pill: "bg-red-100 text-red-700" };
}

// Months shown in "Month by month vs target" before expanding.
const MONTHS_COLLAPSED = 6;

function CustomerActivityView() {
    const { t, tn } = useI18n();
    const [customers, setCustomers] = useState<OdooCustomerOption[]>([]);
    const [customersLoading, setCustomersLoading] = useState(true);
    const [customersError, setCustomersError] = useState<string | null>(null);

    const [customerId, setCustomerId] = useState("");
    const [startDate, setStartDate] = useState(() => monthsAgoISO(6));
    const [endDate, setEndDate] = useState(todayISO);

    const [report, setReport] = useState<OdooCustomerActivityReport | null>(null);
    const [showAllMonths, setShowAllMonths] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        getCustomers()
            .then((data) => setCustomers(data.customers))
            .catch((loadError) => setCustomersError(loadError instanceof Error ? loadError.message : t("custact.failedToLoadCustomers")))
            .finally(() => setCustomersLoading(false));
    }, [t]);

    async function handleGenerate(event: FormEvent) {
        event.preventDefault();
        if (!customerId) return;

        setLoading(true);
        setError(null);
        try {
            setReport(await getCustomerActivityReport({ customerId: Number(customerId), startDate, endDate }));
            setShowAllMonths(false);
        } catch (generateError) {
            setReport(null);
            setError(generateError instanceof Error ? generateError.message : t("custact.failedToLoadCustomer"));
        } finally {
            setLoading(false);
        }
    }

    const tone = targetTone(report?.totals.targetPercent ?? null);
    const maxMonthValue = useMemo(
        () => Math.max(1, ...(report?.months ?? []).flatMap((month) => [month.sales, month.target])),
        [report]
    );

    async function handleExport() {
        if (!report) return;
        const XLSX = await import("xlsx");
        const workbook = XLSX.utils.book_new();
        const withGp = report.totals.costAvailable !== false;

        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.json_to_sheet([
                { [t("custact.x.metric")]: t("custact.customer"), [t("custact.x.value")]: report.customer.customerName },
                { [t("custact.x.metric")]: t("custact.salesperson"), [t("custact.x.value")]: report.customer.salespersonName },
                { [t("custact.x.metric")]: t("custact.x.period"), [t("custact.x.value")]: t("custact.x.periodValue", { start: report.startDate, end: report.endDate }) },
                { [t("custact.x.metric")]: t("custact.customerMonthlyTarget"), [t("custact.x.value")]: report.customerMonthlyTarget },
                { [t("custact.x.metric")]: t("custact.x.targetPeriod"), [t("custact.x.value")]: report.totals.targetTotal },
                { [t("custact.x.metric")]: t("custact.salesInPeriod"), [t("custact.x.value")]: report.totals.totalSales },
                { [t("custact.x.metric")]: t("custact.x.achievedPct"), [t("custact.x.value")]: report.totals.targetPercent ?? "" },
                { [t("custact.x.metric")]: t("spact.orders"), [t("custact.x.value")]: report.totals.orderCount },
                { [t("custact.x.metric")]: t("custact.x.netSales", { currency: getDisplayCurrency() }), [t("custact.x.value")]: report.totals.netSales },
                { [t("custact.x.metric")]: t("custact.x.deliveredRev", { currency: getDisplayCurrency() }), [t("custact.x.value")]: report.totals.deliveredRevenue },
                ...(withGp
                    ? [
                          { [t("custact.x.metric")]: t("custact.x.cogs", { currency: getDisplayCurrency() }), [t("custact.x.value")]: report.totals.costOfGoods },
                          { [t("custact.x.metric")]: t("custact.x.gross", { currency: getDisplayCurrency() }), [t("custact.x.value")]: report.totals.grossProfit },
                          { [t("custact.x.metric")]: t("custact.x.gpPct"), [t("custact.x.value")]: report.totals.gpPercent ?? "" },
                      ]
                    : []),
                { [t("custact.x.metric")]: t("custact.openQuotations"), [t("custact.x.value")]: report.totals.openQuotationCount },
            ]),
            t("custact.x.summary")
        );
        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.json_to_sheet(
                report.months.map((month) => ({
                    [t("custact.x.month")]: month.label,
                    [t("spact.orders")]: month.orderCount,
                    [t("custact.x.sales")]: month.sales,
                    [t("custact.x.target")]: month.target,
                    [t("custact.x.achieved")]: month.target > 0 ? Number(((month.sales / month.target) * 100).toFixed(1)) : "",
                    [t("custact.x.deliveredRevenue")]: month.deliveredRevenue,
                    ...(withGp
                        ? {
                              [t("custact.gp")]: month.grossProfit,
                              [t("custact.x.gpPct")]: month.deliveredRevenue > 0 ? Number(((month.grossProfit / month.deliveredRevenue) * 100).toFixed(1)) : "",
                          }
                        : {}),
                }))
            ),
            t("custact.x.monthly")
        );
        XLSX.utils.book_append_sheet(
            workbook,
            XLSX.utils.json_to_sheet(
                report.orders.map((order) => ({
                    [t("custact.order")]: order.name,
                    [t("custact.date")]: formatDate(order.date),
                    [t("custact.salesperson")]: order.salespersonName,
                    [t("custact.amount")]: order.amount,
                    [t("custact.x.deliveredExVat")]: order.deliveredRevenue,
                    ...(withGp
                        ? {
                              [t("custact.gp")]: order.grossProfit,
                              [t("custact.x.gpPct")]: order.deliveredRevenue > 0 ? Number(((order.grossProfit / order.deliveredRevenue) * 100).toFixed(1)) : "",
                          }
                        : {}),
                }))
            ),
            t("custact.x.ordersSheet")
        );
        writeWorkbook(XLSX, workbook, `customer-activity-${sanitizeFileName(report.customer.customerName)}-${report.endDate}.xlsx`);
    }

    const lastSaleDays = daysSince(report?.totals.lastSaleDate ?? "");

    return (
        <section>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("custact.customerActivity")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("custact.ordersAndQuotationsOf")}
                    </p>
                </div>
                <UserSearch className="h-8 w-8 shrink-0 text-(--brand)" aria-hidden="true" />
            </div>

            <form onSubmit={handleGenerate} className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5">
                <div className="grid gap-4 lg:grid-cols-[2fr_1fr_1fr]">
                    <label className="block">
                        <span className="mb-2 block text-sm font-medium">{t("custact.customer")}</span>
                        <Select2
                            value={customerId}
                            onChange={setCustomerId}
                            options={customers.map((customer) => ({
                                value: String(customer.id),
                                label: customer.name,
                                description: customer.salespersonName || undefined,
                            }))}
                            loading={customersLoading}
                            loadingText={t("custact.loadingCustomers")}
                            placeholder={t("custact.selectACustomer")}
                            searchPlaceholder={t("custact.searchCustomers")}
                        />
                    </label>
                    <label className="block">
                        <span className="mb-2 block text-sm font-medium">{t("custact.startDate")}</span>
                        <input
                            type="date"
                            value={startDate}
                            onChange={(event) => setStartDate(event.target.value)}
                            max={endDate}
                            required
                            className="w-full rounded-xl border border-(--line) bg-white px-3 py-2"
                        />
                    </label>
                    <label className="block">
                        <span className="mb-2 block text-sm font-medium">{t("custact.endDate")}</span>
                        <input
                            type="date"
                            value={endDate}
                            onChange={(event) => setEndDate(event.target.value)}
                            min={startDate}
                            required
                            className="w-full rounded-xl border border-(--line) bg-white px-3 py-2"
                        />
                    </label>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
                    <span className="text-(--ink-soft)">{t("custact.quickRange")}</span>
                    <div className="inline-flex rounded-full border border-(--line) bg-white p-1" role="group" aria-label={t("custact.quickRange")}>
                        {[3, 6, 12, 24].map((months) => {
                            const active = endDate === todayISO() && startDate === monthsAgoISO(months);
                            return (
                                <button
                                    key={months}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => {
                                        setStartDate(monthsAgoISO(months));
                                        setEndDate(todayISO());
                                    }}
                                    className={`rounded-full px-3.5 py-1.5 font-medium transition ${active ? "bg-(--brand) text-white shadow-sm" : "text-(--ink-soft) hover:bg-(--chip)"}`}
                                >
                                    {tn("custact.nMonths", months)}
                                </button>
                            );
                        })}
                    </div>
                </div>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                    <button
                        type="submit"
                        disabled={loading || !customerId}
                        className="rounded-xl bg-(--brand) px-5 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                    >
                        {loading ? t("custact.loading") : t("custact.generate")}
                    </button>
                    {customersError ? <p className="text-sm text-red-600">{customersError}</p> : null}
                </div>
                {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}
            </form>

            {report ? (
                <div className="mt-6 space-y-6">
                    {/* Who */}
                    <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-(--line) bg-(--card) p-5">
                        <div>
                            <h2 className="font-display text-2xl">{report.customer.customerName}</h2>
                            <p className="mt-1 text-sm text-(--ink-soft)">{t("custact.salespersonLine", { name: report.customer.salespersonName || "-" })}</p>
                            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-(--ink-soft)">
                                {report.customer.phone ? (
                                    <span className="inline-flex items-center gap-1.5"><Phone className="h-4 w-4" />{report.customer.phone}</span>
                                ) : null}
                                {report.customer.email ? (
                                    <span className="inline-flex items-center gap-1.5"><Mail className="h-4 w-4" />{report.customer.email}</span>
                                ) : null}
                                {report.customer.city ? (
                                    <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4" />{report.customer.city}</span>
                                ) : null}
                            </div>
                            <div className="mt-4 flex flex-wrap gap-3">
                                <div className="min-w-48 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sky-950">
                                    <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-sky-700 uppercase">
                                        <CalendarDays className="h-4 w-4" />
                                        {t("custact.paymentTerms")}
                                    </p>
                                    <p className="mt-1 font-display text-xl">{report.paymentTerm || t("common.notSet")}</p>
                                </div>
                                {report.creditLimit !== null ? (
                                    (() => {
                                        const limit = report.creditLimit;
                                        const owed = report.receivable;
                                        const used = limit > 0 && owed !== null ? (owed / limit) * 100 : null;
                                        const over = used !== null && used > 100;
                                        const warn = used !== null && used >= 80;
                                        const palette = over
                                            ? { box: "border-red-200 bg-red-50 text-red-950", label: "text-red-700", bar: "bg-red-500" }
                                            : warn
                                              ? { box: "border-amber-200 bg-amber-50 text-amber-950", label: "text-amber-700", bar: "bg-amber-500" }
                                              : { box: "border-emerald-200 bg-emerald-50 text-emerald-950", label: "text-emerald-700", bar: "bg-emerald-500" };
                                        return (
                                            <div className={`min-w-64 rounded-2xl border px-4 py-3 ${limit > 0 ? palette.box : "border-(--line) bg-(--chip)"}`}>
                                                <p className={`flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase ${limit > 0 ? palette.label : "text-(--ink-soft)"}`}>
                                                    <CreditCard className="h-4 w-4" />
                                                    {t("custact.creditLimit")}
                                                </p>
                                                <p className="mt-1 font-display text-xl">{limit > 0 ? formatCurrency(limit) : "None"}</p>
                                                {limit > 0 && owed !== null && used !== null ? (
                                                    <>
                                                        <div className="mt-2 h-2 rounded-full bg-white/70">
                                                            <div className={`h-2 rounded-full ${palette.bar}`} style={{ width: `${Math.min(100, used)}%` }} />
                                                        </div>
                                                        <p className="mt-1 text-xs">
                                                            {t("custact.owes", { owed: formatCurrency(owed), used: formatNumber(used) })}
                                                            {over ? t("custact.overBy", { value: formatCurrency(owed - limit) }) : ""}
                                                        </p>
                                                    </>
                                                ) : null}
                                            </div>
                                        );
                                    })()
                                ) : null}
                            </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Link
                                href={`/customers/${report.customer.customerId}`}
                                className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium"
                            >
                                <FileText className="h-4 w-4" aria-hidden="true" />
                                {t("custact.customerReport")}
                            </Link>
                            <button
                                type="button"
                                onClick={() => void handleExport()}
                                className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium"
                            >
                                <Download className="h-4 w-4" aria-hidden="true" />
                                {t("custact.exportExcel")}
                            </button>
                        </div>
                    </div>

                    {/* Headline numbers */}
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <Metric label={t("custact.salesInPeriod")} value={formatCurrency(report.totals.totalSales)} hint={`${tn("custact.orders", report.totals.orderCount)}${report.totals.orderCount ? t("custact.avg", { value: formatCurrency(report.totals.averageOrderValue) }) : ""}`} />
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-4">
                            <p className="flex items-center gap-1.5 text-xs text-(--ink-soft)"><Target className="h-3.5 w-3.5" />{t("custact.customerMonthlyTarget")}</p>
                            <p className="mt-1 font-display text-2xl">{report.customerMonthlyTarget > 0 ? formatCurrency(report.customerMonthlyTarget) : t("custact.notSet")}</p>
                            <p className="mt-1 text-xs text-(--ink-soft)">
                                {report.customerMonthlyTarget > 0
                                    ? tn("custact.overMonths", report.totals.targetMonths, { value: formatCurrency(report.totals.targetTotal) })
                                    : t("custact.setItOnThe")}
                            </p>
                        </div>
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-4">
                            <p className="text-xs text-(--ink-soft)">{t("custact.targetAchieved")}</p>
                            <p className="mt-1">
                                <span className={`inline-block rounded-full px-3 py-1 font-display text-2xl ${tone.pill}`}>
                                    {report.totals.targetPercent === null ? "—" : `${formatNumber(report.totals.targetPercent)}%`}
                                </span>
                            </p>
                            <p className="mt-1 text-xs text-(--ink-soft)">{t("custact.salesTargetForThe")}</p>
                        </div>
                        {report.totals.costAvailable !== false ? (
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-4">
                            <p className="text-xs text-(--ink-soft)">{t("custact.grossProfitGp")}</p>
                            <p className={`mt-1 font-display text-2xl ${report.totals.grossProfit < 0 ? "text-red-600" : ""}`}>
                                {formatCurrency(report.totals.grossProfit)}
                            </p>
                            <p className="mt-1 text-xs text-(--ink-soft)">
                                {report.totals.gpPercent === null ? t("custact.nothingDeliveredYet") : (
                                    <>
                                        <span className={`rounded-full px-2 py-0.5 font-medium ${report.totals.gpPercent < 0 ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}`}>
                                            {formatNumber(report.totals.gpPercent)}%
                                        </span>{" "}
                                        {t("custact.ofDelivered", { value: formatCurrency(report.totals.deliveredRevenue) })}
                                    </>
                                )}
                            </p>
                        </div>
                        ) : null}
                        <Metric
                            label={t("custact.lastOrder")}
                            value={report.totals.lastSaleDate ? formatDate(report.totals.lastSaleDate) : t("custact.none")}
                            hint={lastSaleDays === null ? t("custact.noOrdersInThis") : tn("custact.daysAgo", lastSaleDays)}
                        />
                        <Metric
                            label={t("custact.openQuotations")}
                            value={String(report.totals.openQuotationCount)}
                            hint={report.totals.openQuotationCount ? formatCurrency(report.totals.openQuotationValue) : t("custact.nonePending")}
                        />
                        <Metric label={t("custact.lifetimeSales")} value={formatCurrency(report.totals.lifetimeSales)} hint={t("custact.allConfirmedOrdersAny")} />
                    </div>

                    {report.totals.costAvailable !== false ? (
                    <p className="-mt-2 text-xs text-(--ink-soft)">
                        {t("custact.gpNote", { currency: getDisplayCurrency(), ordered: formatCurrency(report.totals.netSales), delivered: formatCurrency(report.totals.deliveredRevenue) })}
                        {report.totals.linesWithoutCost > 0
                            ? tn("custact.noCost", report.totals.linesWithoutCost)
                            : ""}
                    </p>
                    ) : null}

                    {/* Month by month vs target */}
                    <Panel icon={<CalendarDays className="h-5 w-5" />} title={t("custact.monthByMonthVs")}>
                        <div className="space-y-3">
                            {(showAllMonths ? report.months : report.months.slice(-MONTHS_COLLAPSED)).map((month) => {
                                const percent = month.target > 0 ? (month.sales / month.target) * 100 : null;
                                const monthTone = targetTone(percent);
                                return (
                                    <div key={month.month}>
                                        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                                            <span className="font-medium">{month.label}</span>
                                            <span className="text-(--ink-soft)">
                                                {formatCurrency(month.sales)}
                                                {month.target > 0 ? t("custact.ofTarget", { value: formatCurrency(month.target) }) : ""} · {tn("custact.orders", month.orderCount)}
                                                {report.totals.costAvailable !== false && month.deliveredRevenue > 0 ? (
                                                    <span className={month.grossProfit < 0 ? "text-red-600" : ""}>
                                                        {t("custact.gpPart", { gp: formatCurrency(month.grossProfit), pct: formatNumber((month.grossProfit / month.deliveredRevenue) * 100) })}
                                                    </span>
                                                ) : null}
                                                {percent !== null ? (
                                                    <span className={`ms-2 rounded-full px-2 py-0.5 text-xs font-medium ${monthTone.pill}`}>{formatNumber(percent)}%</span>
                                                ) : null}
                                            </span>
                                        </div>
                                        <div className="relative mt-1.5 h-2.5 rounded-full bg-(--chip)">
                                            <div className={`h-2.5 rounded-full ${monthTone.bar}`} style={{ width: `${Math.min(100, (month.sales / maxMonthValue) * 100)}%` }} />
                                            {month.target > 0 ? (
                                                <span
                                                    className="absolute top-[-3px] h-4 w-0.5 bg-(--ink)"
                                                    style={{ left: `${Math.min(100, (month.target / maxMonthValue) * 100)}%` }}
                                                    title={t("custact.targetTitle", { value: formatCurrency(month.target) })}
                                                />
                                            ) : null}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                        {report.months.length > MONTHS_COLLAPSED ? (
                            <button
                                type="button"
                                onClick={() => setShowAllMonths((value) => !value)}
                                className="mt-3 rounded-full border border-(--line) bg-white px-4 py-1.5 text-xs font-medium hover:bg-(--chip)"
                            >
                                {showAllMonths ? t("custact.showLatest", { count: MONTHS_COLLAPSED }) : t("custact.showAll", { count: report.months.length })}
                            </button>
                        ) : null}
                        <p className="mt-3 text-xs text-(--ink-soft)">{t("rx.customeractivitypagetsx458")}</p>
                    </Panel>

                    <Panel icon={<ShoppingCart className="h-5 w-5" />} title={t("custact.ordersInPeriod", { count: report.orders.length })}>
                        <OrdersTable rows={report.orders} empty={t("custact.noConfirmed")} showGp={report.totals.costAvailable !== false} />
                    </Panel>

                    <Panel icon={<FileText className="h-5 w-5" />} title={t("custact.openQuotations", { count: report.openQuotations.length })}>
                        <OrdersTable rows={report.openQuotations} empty={t("custact.noQuotations")} />
                    </Panel>

                    <Panel icon={<ShoppingCart className="h-5 w-5" />} title={t("custact.whatTheyBuyAll")}>
                        <BrandSalesTree brands={report.brandTree ?? []} />
                    </Panel>
                </div>
            ) : null}
        </section>
    );
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
    return (
        <div className="rounded-2xl border border-(--line) bg-(--card) p-4">
            <p className="text-xs text-(--ink-soft)">{label}</p>
            <p className="mt-1 font-display text-2xl">{value}</p>
            {hint ? <p className="mt-1 text-xs text-(--ink-soft)">{hint}</p> : null}
        </div>
    );
}

function Panel({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
    return (
        <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
            <h3 className="flex items-center gap-2 font-display text-lg">
                <span className="text-(--brand)">{icon}</span>
                {title}
            </h3>
            <div className="mt-4">{children}</div>
        </div>
    );
}

function OrdersTable({ rows, empty, showGp = false }: { rows: OdooCustomerActivityOrder[]; empty: string; showGp?: boolean }) {
    const { t } = useI18n();
    if (rows.length === 0) return <p className="text-sm text-(--ink-soft)">{empty}</p>;
    const total = rows.reduce((sum, row) => sum + row.amount, 0);
    return (
        <>
            <div className="max-h-80 overflow-auto rounded-xl border border-(--line)">
                <table className="min-w-full text-start text-sm">
                    <thead className="sticky top-0 bg-(--chip) text-(--ink-soft)">
                        <tr>
                            <th className="px-3 py-2 font-medium">{t("custact.order")}</th>
                            <th className="px-3 py-2 font-medium">{t("custact.date")}</th>
                            <th className="px-3 py-2 font-medium">{t("custact.salesperson")}</th>
                            <th className="px-3 py-2 text-end font-medium">{t("custact.amount")}</th>
                            {showGp ? <th className="px-3 py-2 text-end font-medium">{t("custact.gp")}</th> : null}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => (
                            <tr key={row.id} className="border-t border-(--line)">
                                <td className="px-3 py-2 font-medium">{row.name}</td>
                                <td className="px-3 py-2 text-(--ink-soft)">{formatDate(row.date)}</td>
                                <td className="px-3 py-2 text-(--ink-soft)">{row.salespersonName}</td>
                                <td className="px-3 py-2 text-end font-medium">{formatCurrency(row.amount)}</td>
                                {showGp ? (
                                    <td className={`px-3 py-2 text-end ${row.grossProfit < 0 ? "text-red-600" : ""}`}>
                                        {row.deliveredRevenue > 0 ? (
                                            <>
                                                {formatCurrency(row.grossProfit)}
                                                <span className="block text-xs text-(--ink-soft)">{formatNumber((row.grossProfit / row.deliveredRevenue) * 100)}%</span>
                                            </>
                                        ) : (
                                            <span className="text-(--ink-soft)">{t("custact.notDelivered")}</span>
                                        )}
                                    </td>
                                ) : null}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="mt-2 text-end text-sm font-medium">
                {t("custact.totalLine", { value: formatCurrency(total) })}
                {showGp ? t("custact.totalGp", { value: formatCurrency(rows.reduce((sum, row) => sum + row.grossProfit, 0)) }) : ""}
            </p>
        </>
    );
}

type ActivityTab = "activity" | "followup";

export default function CustomerActivityPage() {
    const { t } = useI18n();
    const [tab, setTab] = useState<ActivityTab>("activity");
    // The followup tab loads its customer list only once it is first opened; both tabs then keep their state while switching.
    const [followupOpened, setFollowupOpened] = useState(false);
    const tabs: Array<{ key: ActivityTab; label: string }> = [
        { key: "activity", label: t("custact.tab.activity") },
        { key: "followup", label: t("custact.tab.followup") },
    ];

    return (
        <>
            <div className="flex flex-wrap gap-1 border-b border-(--line)" role="tablist" aria-label={t("custact.customerReports")}>
                {tabs.map((item) => (
                    <button
                        key={item.key}
                        type="button"
                        role="tab"
                        aria-selected={tab === item.key}
                        onClick={() => {
                            setTab(item.key);
                            if (item.key === "followup") setFollowupOpened(true);
                        }}
                        className={`-mb-px border-b-2 px-4 py-2.5 text-sm transition ${
                            tab === item.key ? "border-(--brand) font-semibold text-(--brand)" : "border-transparent text-(--ink-soft) hover:text-(--ink)"
                        }`}
                    >
                        {item.label}
                    </button>
                ))}
            </div>
            <div className="mt-6" hidden={tab !== "activity"}>
                <CustomerActivityView />
            </div>
            {followupOpened ? (
                <div className="mt-6" hidden={tab !== "followup"}>
                    <CustomerFollowupReport />
                </div>
            ) : null}
        </>
    );
}
