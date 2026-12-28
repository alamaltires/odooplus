"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ArrowLeft, BadgeDollarSign, Building2, CalendarRange, ClipboardList, Clock3 } from "lucide-react";
import { getCustomerReport } from "@/lib/client-odoo";
import { useAuth } from "@/lib/auth-context";
import { OdooCustomerReport } from "@/types/odoo";
import { BrandSalesTree } from "@/components/brand-sales-tree";
import { getDisplayCurrency } from "@/lib/display-currency";
import { useI18n } from "@/lib/i18n/provider";
import { fmtDate } from "@/lib/i18n/format";

function formatNumber(value: number) {
    return value.toLocaleString(undefined, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    });
}

function formatCurrency(value: number) {
    return `${getDisplayCurrency()} ${formatNumber(value)}`;
}

function formatDate(value: string) {
    return fmtDate(new Date(`${value}T00:00:00`), { day: "numeric", month: "short", year: "numeric" });
}

function formatDateTime(value: string) {
    if (!value) {
        return "-";
    }

    return value.replace("T", " ");
}

function MetricCard({
    title,
    value,
    description,
    icon: Icon,
}: {
    title: string;
    value: string;
    description: string;
    icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
}) {
    return (
        <article className="rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)]">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <p className="text-sm text-(--ink-soft)">{title}</p>
                    <p className="mt-3 font-display text-4xl">{value}</p>
                    <p className="mt-2 text-sm text-(--ink-soft)">{description}</p>
                </div>
                <Icon className="h-6 w-6 text-(--brand)" aria-hidden={true} />
            </div>
        </article>
    );
}

export default function CustomerReportPage() {
    const { t } = useI18n();
    // useSearchParams needs a Suspense boundary.
    return (
        <Suspense fallback={<p className="text-sm text-(--ink-soft)">{t("custpage.loadingCustomerReport")}</p>}>
            <CustomerReportContent />
        </Suspense>
    );
}

function CustomerReportContent() {
    const { t } = useI18n();
    const params = useParams<{ id: string }>();
    const searchParams = useSearchParams();
    // Set when opened from Salesperson Activity: the report then covers only that period.
    const from = searchParams.get("from");
    const to = searchParams.get("to");
    const isoDate = /^\d{4}-\d{2}-\d{2}$/;
    const urlRange = from && to && isoDate.test(from) && isoDate.test(to) ? { startDate: from, endDate: to } : undefined;
    // The period the report currently covers (none = all time) and the dates being edited.
    const [range, setRange] = useState<{ startDate: string; endDate: string } | undefined>(urlRange);
    const [draftStart, setDraftStart] = useState(urlRange?.startDate ?? "");
    const [draftEnd, setDraftEnd] = useState(urlRange?.endDate ?? "");
    const rangeStart = range?.startDate;
    const rangeEnd = range?.endDate;
    const customerId = Number(params.id);
    const { user } = useAuth();

    const [report, setReport] = useState<OdooCustomerReport | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    function applyRange() {
        if (!draftStart || !draftEnd || draftStart > draftEnd) return;
        setRange({ startDate: draftStart, endDate: draftEnd });
    }

    function clearRange() {
        setDraftStart("");
        setDraftEnd("");
        setRange(undefined);
    }

    useEffect(() => {
        async function loadReport() {
            if (!user) {
                return;
            }

            setLoading(true);
            setError(null);
            try {
                const data = await getCustomerReport(customerId, rangeStart && rangeEnd ? { startDate: rangeStart, endDate: rangeEnd } : undefined);
                setReport(data);
            } catch (loadError) {
                setError(
                    loadError instanceof Error ? loadError.message : t("custpage.failedToLoadCustomer")
                );
            } finally {
                setLoading(false);
            }
        }

        void loadReport();
    }, [customerId, user, rangeStart, rangeEnd, t]);

    return (
        <section>
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <Link
                        href="/salesperson-activity"
                        className="inline-flex items-center gap-2 text-sm text-(--ink-soft) hover:text-(--ink)"
                    >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        {t("custpage.backToSalespersonActivity")}
                    </Link>
                    <h1 className="mt-3 font-display text-3xl">
                        {report?.customer.customerName ?? `Customer #${params.id}`}
                    </h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("custpage.customerReportWithTop")}
                    </p>
                </div>
            </div>

            <div className="mt-6 flex flex-wrap items-end gap-3 rounded-2xl border border-(--line) bg-(--card) p-4">
                <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">{t("custpage.startDate")}</span>
                    <input
                        type="date"
                        value={draftStart}
                        max={draftEnd || undefined}
                        onChange={(event) => setDraftStart(event.target.value)}
                        className="rounded-xl border border-(--line) bg-white px-3 py-2"
                    />
                </label>
                <label className="block text-sm">
                    <span className="mb-1.5 block font-medium">{t("custpage.endDate")}</span>
                    <input
                        type="date"
                        value={draftEnd}
                        min={draftStart || undefined}
                        onChange={(event) => setDraftEnd(event.target.value)}
                        className="rounded-xl border border-(--line) bg-white px-3 py-2"
                    />
                </label>
                <button
                    type="button"
                    onClick={applyRange}
                    disabled={!draftStart || !draftEnd || draftStart > draftEnd || loading}
                    className="rounded-xl bg-(--brand) px-5 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                >
                    {t("custpage.apply")}
                </button>
                {range ? (
                    <button
                        type="button"
                        onClick={clearRange}
                        disabled={loading}
                        className="rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium disabled:opacity-60"
                    >
                        {t("custpage.allTime")}
                    </button>
                ) : null}
            </div>

            {range ? (
                <div className="mt-4 flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sky-950">
                    <CalendarRange className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                    <p className="text-sm">
                        <span className="font-semibold">{t("custpage.dateRangeReport")}</span> {t("custpage.salesFiguresOnly", { from: formatDate(range.startDate), to: formatDate(range.endDate) })}{t("custpage.openQuotationsAndThe")}
                    </p>
                </div>
            ) : null}

            {error ? (
                <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
                    {error}
                </div>
            ) : null}

            {loading ? <p className="mt-6 text-sm text-(--ink-soft)">{t("custpage.loadingCustomerReport")}</p> : null}

            {report ? (
                <div className="mt-6 space-y-6">
                    <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                        <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                            <p>
                                <span className="text-(--ink-soft)">{t("custpage.salesperson")}</span> {report.customer.salespersonName || "-"}
                            </p>
                            <p>
                                <span className="text-(--ink-soft)">{t("custpage.email")}</span> {report.customer.email || "-"}
                            </p>
                            <p>
                                <span className="text-(--ink-soft)">{t("custpage.phone")}</span> {report.customer.phone || "-"}
                            </p>
                            <p>
                                <span className="text-(--ink-soft)">{t("custpage.city")}</span> {report.customer.city || "-"}
                            </p>
                        </div>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                        <MetricCard
                            title={t("custpage.totalSales")}
                            value={formatCurrency(report.totalSales)}
                            description={range ? t("custpage.confirmedSalesInThe") : t("custpage.confirmedSalesAcrossAll")}
                            icon={BadgeDollarSign}
                        />
                        <MetricCard
                            title={t("custpage.lastVisit")}
                            value={formatDateTime(report.lastVisitDate)}
                            description={report.lastVisitDate
                                ? `${report.lastVisitReference || t("custpage.crmVisit")}${report.lastVisitSalespersonName ? ` by ${report.lastVisitSalespersonName}` : ""}`
                                : t("custpage.noCrmVisitFound")}
                            icon={Clock3}
                        />
                        <MetricCard
                            title={t("custpage.openQuotations")}
                            value={formatNumber(report.openQuotationCount)}
                            description={t("custpage.currentQuotationsStillIn")}
                            icon={ClipboardList}
                        />
                        <MetricCard
                            title={t("custpage.trackedBrands")}
                            value={formatNumber(report.topBrands.length)}
                            description={t("custpage.distinctBrandsSoldTo")}
                            icon={Building2}
                        />
                    </div>

                    <div className="space-y-6">
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                            <div>
                                <h2 className="font-display text-2xl">{t("custpage.mostSoldCategories")}</h2>
                                <p className="text-sm text-(--ink-soft)">
                                    {t("custpage.rankedByTotalConfirmed")}
                                </p>
                            </div>

                            {report.topCategories.length === 0 ? (
                                <p className="mt-4 text-sm text-(--ink-soft)">
                                    {t("custpage.noSoldCategoriesWere")}
                                </p>
                            ) : (
                                <div className="mt-4 overflow-hidden rounded-xl border border-(--line)">
                                    <table className="w-full border-collapse text-start text-sm">
                                        <thead className="bg-(--chip) text-(--ink-soft)">
                                            <tr>
                                                <th className="px-4 py-3 font-medium">{t("custpage.category")}</th>
                                                <th className="px-4 py-3 font-medium text-end">{t("custpage.quantitySold")}</th>
                                                <th className="px-4 py-3 font-medium text-end">{t("custpage.totalSales")}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {report.topCategories.map((category) => (
                                                <tr key={category.brandName} className="border-t border-(--line)">
                                                    <td className="px-4 py-3">{category.brandName}</td>
                                                    <td className="px-4 py-3 text-end">{formatNumber(category.quantitySold)}</td>
                                                    <td className="px-4 py-3 text-end">{formatCurrency(category.totalSales)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                            <div>
                                <h2 className="font-display text-2xl">{t("custpage.mostSoldBrands")}</h2>
                                <p className="text-sm text-(--ink-soft)">
                                    {t("custpage.rankedByTotalConfirmed2")}
                                </p>
                            </div>

                            <div className="mt-4">
                                <BrandSalesTree brands={report.brandTree ?? []} />
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}
        </section>
    );
}