"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BarChart3, Download } from "lucide-react";
import {
    getSalespeople,
    getSalespersonActivityReport,
} from "@/lib/client-odoo";
import { useAuth } from "@/lib/auth-context";
import { Select2 } from "@/components/select2";
import {
    OdooCustomerSummary,
    OdooInactiveCustomer,
    OdooSalesperson,
    OdooSalespersonActivityReport,
    OdooServicedCustomer,
} from "@/types/odoo";
import { getDisplayCurrency } from "@/lib/display-currency";
import { writeWorkbook } from "@/lib/client-activity";
import { useI18n } from "@/lib/i18n/provider";

function todayISO() {
    return new Date().toISOString().slice(0, 10);
}

function oneMonthAgoISO() {
    const now = new Date();
    now.setMonth(now.getMonth() - 1);
    return now.toISOString().slice(0, 10);
}

function formatDateTime(value: string) {
    if (!value) {
        return "-";
    }

    return value.replace("T", " ");
}

function formatNumber(value: number) {
    return value.toLocaleString(undefined, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    });
}

function formatCurrency(value: number) {
    return `${getDisplayCurrency()} ${formatNumber(value)}`;
}

function monthlyTargetPercent(row: OdooServicedCustomer) {
    if (!row.customerMonthlyTarget) {
        return null;
    }

    return (row.totalSales / row.customerMonthlyTarget) * 100;
}

const MONTHLY_TARGET_TONE_CLASSES = {
    neutral: "bg-(--chip) text-(--ink)",
    good: "bg-emerald-100 text-emerald-700",
    warning: "bg-amber-100 text-amber-800",
    danger: "bg-red-100 text-red-700",
} as const;

function monthlyTargetTone(percent: number | null): keyof typeof MONTHLY_TARGET_TONE_CLASSES {
    if (percent === null) {
        return "neutral";
    }
    if (percent >= 100) {
        return "good";
    }
    if (percent >= 75) {
        return "warning";
    }
    return "danger";
}

function sanitizeFileName(value: string) {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "report";
}

function EmptyState({ message }: { message: string }) {
    return (
        <div className="rounded-2xl border border-dashed border-(--line) bg-white/60 p-6 text-sm text-(--ink-soft)">
            {message}
        </div>
    );
}

function CustomerCell({ row }: { row: OdooCustomerSummary }) {
    return (
        <div>
            <p className="font-medium text-(--ink)">{row.customerName}</p>
            <p className="text-xs text-(--ink-soft)">{row.salespersonName}</p>
        </div>
    );
}

function ContactCell({ row }: { row: OdooCustomerSummary }) {
    return (
        <div className="text-sm text-(--ink-soft)">
            <p>{row.email || "-"}</p>
            <p>{row.phone || "-"}</p>
            <p>{row.city || "-"}</p>
        </div>
    );
}

function MetricPill({ value }: { value: string }) {
    return (
        <span className="inline-flex min-w-16 whitespace-nowrap items-center justify-center rounded-full bg-(--chip) px-3 py-1 text-sm font-medium text-(--ink)">
            {value}
        </span>
    );
}

function MonthlyTargetPill({ row }: { row: OdooServicedCustomer }) {
    const percent = monthlyTargetPercent(row);
    const tone = monthlyTargetTone(percent);

    return (
        <span
            className={`inline-flex min-w-16 whitespace-nowrap items-center justify-center rounded-full px-3 py-1 text-sm font-medium ${MONTHLY_TARGET_TONE_CLASSES[tone]}`}
        >
            {percent === null ? "-" : `${formatNumber(percent)}%`}
        </span>
    );
}

function matchesCustomerSearch(row: OdooCustomerSummary, query: string) {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) {
        return true;
    }

    return [
        row.customerName,
        row.salespersonName,
        row.email,
        row.phone,
        row.city,
    ].some((value) => value.toLowerCase().includes(normalizedQuery));
}

function TableSearchInput({
    value,
    onChange,
    placeholder,
}: {
    value: string;
    onChange: (value: string) => void;
    placeholder: string;
}) {
    return (
        <input
            type="search"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5 text-sm md:max-w-sm"
        />
    );
}

function CustomerReportButton({ customerId, range }: { customerId: number; range?: { startDate: string; endDate: string } }) {
    const { t } = useI18n();
    return (
        <Link
            href={range ? `/customers/${customerId}?from=${range.startDate}&to=${range.endDate}` : `/customers/${customerId}`}
            className="inline-flex whitespace-nowrap items-center justify-center rounded-full border border-(--line) px-3 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--chip)"
        >
            {t("spact.customerReport")}
        </Link>
    );
}

function TableCard({
    title,
    description,
    exportDisabled,
    exportLoading,
    onExport,
    children,
}: {
    title: string;
    description: string;
    exportDisabled: boolean;
    exportLoading: boolean;
    onExport: () => void;
    children: React.ReactNode;
}) {
    const { t } = useI18n();
    return (
        <div className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                    <h2 className="font-display text-2xl">{title}</h2>
                    <p className="text-sm text-(--ink-soft)">{description}</p>
                </div>
                <button
                    type="button"
                    onClick={onExport}
                    disabled={exportDisabled || exportLoading}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink) disabled:cursor-not-allowed disabled:opacity-60"
                >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    {exportLoading ? t("spact.exporting") : t("spact.exportExcel")}
                </button>
            </div>
            {children}
        </div>
    );
}

function ScrollableTable({ children }: { children: React.ReactNode }) {
    return (
        <div className="overflow-x-auto rounded-2xl border border-(--line)">
            <div className="max-h-89 overflow-y-auto">
                {children}
            </div>
        </div>
    );
}

function ServicedCustomersTable({ rows, range }: { rows: OdooServicedCustomer[]; range: { startDate: string; endDate: string } }) {
    const { t } = useI18n();
    if (rows.length === 0) {
        return <EmptyState message={t("spact.noServiced")} />;
    }

    return (
        <ScrollableTable>
            <table className="min-w-full divide-y divide-(--line) text-sm">
                <thead className="sticky top-0 z-10 bg-(--chip)">
                    <tr>
                        <th className="px-4 py-3 text-start font-medium">{t("spact.customer")}</th>
                        <th className="px-4 py-3 text-start font-medium">{t("spact.paymentTerms")}</th>
                        <th className="px-4 py-3 text-end font-medium">{t("spact.orders")}</th>
                        <th className="px-4 py-3 text-end font-medium">{t("spact.totalSales")}</th>
                        <th className="px-4 py-3 text-end font-medium">{t("spact.customerMonthlyTarget")}</th>
                        <th className="px-4 py-3 text-end font-medium">{t("spact.targetPercentage")}</th>
                        <th className="px-4 py-3 text-start font-medium">{t("spact.lastSale")}</th>
                        <th className="px-4 py-3 text-end font-medium">{t("spact.action")}</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-(--line) bg-white">
                    {rows.map((row) => (
                        <tr key={row.customerId}>
                            <td className="px-4 py-3 align-top"><CustomerCell row={row} /></td>
                            <td className="px-4 py-3 align-top">{row.paymentTerm || "-"}</td>
                            <td className="px-4 py-3 text-end align-top">
                                <MetricPill value={formatNumber(row.orderCount)} />
                            </td>
                            <td className="px-4 py-3 text-end align-top">
                                <MetricPill value={formatCurrency(row.totalSales)} />
                            </td>
                            <td className="px-4 py-3 text-end align-top">
                                <MetricPill value={formatCurrency(row.customerMonthlyTarget)} />
                            </td>
                            <td className="px-4 py-3 text-end align-top">
                                <MonthlyTargetPill row={row} />
                            </td>
                            <td className="px-4 py-3 align-top">{formatDateTime(row.lastSaleDate)}</td>
                            <td className="px-4 py-3 text-end align-top"><CustomerReportButton customerId={row.customerId} range={range} /></td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </ScrollableTable>
    );
}

function InactiveCustomersTable({ rows }: { rows: OdooInactiveCustomer[] }) {
    const { t } = useI18n();
    if (rows.length === 0) {
        return <EmptyState message={t("spact.allSold")} />;
    }

    return (
        <ScrollableTable>
            <table className="min-w-full divide-y divide-(--line) text-sm">
                <thead className="sticky top-0 z-10 bg-(--chip)">
                    <tr>
                        <th className="px-4 py-3 text-start font-medium">{t("spact.customer")}</th>
                        <th className="px-4 py-3 text-start font-medium">{t("spact.contact")}</th>
                        <th className="px-4 py-3 text-start font-medium">{t("spact.lastSale")}</th>
                        <th className="px-4 py-3 text-end font-medium">{t("spact.action")}</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-(--line) bg-white">
                    {rows.map((row) => (
                        <tr key={row.customerId}>
                            <td className="px-4 py-3 align-top"><CustomerCell row={row} /></td>
                            <td className="px-4 py-3 align-top"><ContactCell row={row} /></td>
                            <td className="px-4 py-3 align-top">{formatDateTime(row.lastSaleDate)}</td>
                            <td className="px-4 py-3 text-end align-top"><CustomerReportButton customerId={row.customerId} /></td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </ScrollableTable>
    );
}

const SESSION_KEY = "salesperson-activity-state";

type SavedActivityState = {
    selectedSalespersonIds?: string[];
    /** Older saves held a single id and a single report. */
    selectedSalespersonId?: string;
    reports?: OdooSalespersonActivityReport[];
    report?: OdooSalespersonActivityReport;
    startDate: string;
    endDate: string;
};

export default function SalespersonActivityPage() {
    const { t, tn } = useI18n();
    const { user } = useAuth();
    const hasLoadedSalespeopleRef = useRef(false);
    const hasRestoredStateRef = useRef(false);

    const [salespeople, setSalespeople] = useState<OdooSalesperson[]>([]);
    const [salespeopleLoading, setSalespeopleLoading] = useState(true);
    const [salespeopleError, setSalespeopleError] = useState<string | null>(null);
    const [selectedSalespersonId, setSelectedSalespersonId] = useState("");
    const [onlyAssigned, setOnlyAssigned] = useState(false);

    const [startDate, setStartDate] = useState(oneMonthAgoISO);
    const [endDate, setEndDate] = useState(todayISO);

    useEffect(() => {
        try {
            const saved = sessionStorage.getItem(SESSION_KEY);
            if (saved) {
                const state = JSON.parse(saved) as SavedActivityState;
                hasRestoredStateRef.current = true;
                setSelectedSalespersonId(state.selectedSalespersonIds?.[0] ?? state.selectedSalespersonId ?? "");
                setStartDate(state.startDate);
                setEndDate(state.endDate);
                setReport(state.reports?.[0] ?? state.report ?? null);
            }
        } catch {
            // ignore corrupt storage
        }
    }, []);

    const [report, setReport] = useState<OdooSalespersonActivityReport | null>(null);
    const [reportLoading, setReportLoading] = useState(false);
    const [reportError, setReportError] = useState<string | null>(null);
    const [exportingTable, setExportingTable] = useState<"serviced" | "inactive" | null>(null);
    const [servicedSearch, setServicedSearch] = useState("");
    const [inactiveSearch, setInactiveSearch] = useState("");

    useEffect(() => {
        async function loadSalespeople() {
            if (!user) {
                hasLoadedSalespeopleRef.current = false;
                setSalespeopleLoading(false);
                return;
            }

            if (hasLoadedSalespeopleRef.current) {
                setSalespeopleLoading(false);
                return;
            }

            hasLoadedSalespeopleRef.current = true;

            try {
                const data = await getSalespeople();
                setSalespeople(data.salespeople);
                // Only preselect when there's no choice to make (a salesperson restricted to themself);
                // otherwise the first entry is just "Administrator", so leave it for the user to pick.
                if (data.salespeople.length === 1 && !hasRestoredStateRef.current) {
                    setSelectedSalespersonId(String(data.salespeople[0].id));
                }
            } catch (error) {
                setSalespeopleError(
                    error instanceof Error ? error.message : t("spact.failedToLoadSalespeople")
                );
            } finally {
                setSalespeopleLoading(false);
            }
        }

        void loadSalespeople();
    }, [user, t]);

    async function handleSubmit(event: FormEvent) {
        event.preventDefault();
        if (!selectedSalespersonId) {
            return;
        }

        setReportLoading(true);
        setReportError(null);
        setReport(null);
        setServicedSearch("");
        setInactiveSearch("");

        try {
            const data = await getSalespersonActivityReport({ salespersonId: Number(selectedSalespersonId), startDate, endDate });
            setReport(data);
            try {
                const stateToSave: SavedActivityState = { selectedSalespersonIds: [selectedSalespersonId], startDate, endDate, reports: [data] };
                sessionStorage.setItem(SESSION_KEY, JSON.stringify(stateToSave));
            } catch {
                // ignore storage errors
            }
        } catch (error) {
            setReportError(
                error instanceof Error
                    ? error.message
                    : t("spact.failedToGenerateSalesperson")
            );
        } finally {
            setReportLoading(false);
        }
    }

    const filteredServicedCustomers = useMemo(() => {
        if (!report) {
            return [] as OdooServicedCustomer[];
        }

        return report.servicedCustomers.filter(
            (row) => (!onlyAssigned || row.assignedToSelf !== false) && matchesCustomerSearch(row, servicedSearch)
        );
    }, [report, servicedSearch, onlyAssigned]);

    const filteredInactiveCustomers = useMemo(() => {
        if (!report) {
            return [] as OdooInactiveCustomer[];
        }

        return report.inactiveAssignedCustomers.filter((row) => matchesCustomerSearch(row, inactiveSearch));
    }, [report, inactiveSearch]);

    const servicedSalesTotal = useMemo(
        () => filteredServicedCustomers.reduce((sum, row) => sum + row.totalSales, 0),
        [filteredServicedCustomers]
    );

    async function exportTable(
        table: "serviced" | "inactive",
        rows: OdooServicedCustomer[] | OdooInactiveCustomer[]
    ) {
        if (!report || rows.length === 0) {
            return;
        }

        setExportingTable(table);
        setReportError(null);

        try {
            const XLSX = await import("xlsx");
            const tableNameByKey = {
                serviced: "serviced-customers",
                inactive: "inactive-customers",
            } as const;

            const exportRows =
                table === "serviced"
                    ? (rows as OdooServicedCustomer[]).map((row) => ({
                        "Customer Name": row.customerName,
                        Salesperson: row.salespersonName,
                        Email: row.email,
                        Phone: row.phone,
                        Address: row.street,
                        City: row.city,
                        "Payment Terms": row.paymentTerm,
                        Orders: row.orderCount,
                        "Total Sales": row.totalSales,
                        "Customer Monthly Target": row.customerMonthlyTarget,
                        "Target Percentage": monthlyTargetPercent(row) ?? "",
                        "Last Sale": row.lastSaleDate,
                    }))
                    : (rows as OdooInactiveCustomer[]).map((row) => ({
                        "Customer Name": row.customerName,
                        Salesperson: row.salespersonName,
                        Email: row.email,
                        Phone: row.phone,
                        Address: row.street,
                        City: row.city,
                        "Last Sale": row.lastSaleDate,
                    }));

            const worksheet = XLSX.utils.json_to_sheet(exportRows);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, "Report");
            writeWorkbook(XLSX, 
                workbook,
                `${sanitizeFileName(report.salesperson.name)}-${tableNameByKey[table]}-${report.startDate}-to-${report.endDate}.xlsx`
            );
        } catch (error) {
            setReportError(
                error instanceof Error ? error.message : t("spact.failedToExportExcel")
            );
        } finally {
            setExportingTable(null);
        }
    }

    return (
        <section>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("spact.salespersonActivityReport")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("spact.servicedCustomersAndAssigned")}
                    </p>
                </div>
                <BarChart3 className="h-8 w-8 text-(--brand)" aria-hidden="true" />
            </div>

            <form
                onSubmit={handleSubmit}
                className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5"
            >
                <div className="grid gap-4 md:grid-cols-4">
                    <label className="block md:col-span-2">
                        <span className="mb-2 block text-sm font-medium">{t("spact.salesperson")}</span>
                        <Select2
                            value={selectedSalespersonId}
                            onChange={setSelectedSalespersonId}
                            loading={salespeopleLoading}
                            loadingText={t("spact.loadingSalespeople")}
                            emptyText={t("spact.noSalespeopleFound")}
                            placeholder={t("spact.selectASalesperson")}
                            disabled={Boolean(salespeopleError)}
                            options={salespeople.map((salesperson) => ({
                                value: String(salesperson.id),
                                label: salesperson.name,
                                description: salesperson.email || undefined,
                            }))}
                        />
                    </label>

                    <label className="block">
                        <span className="mb-2 block text-sm font-medium">{t("spact.startDate")}</span>
                        <input
                            type="date"
                            value={startDate}
                            onChange={(event) => setStartDate(event.target.value)}
                            className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                            required
                        />
                    </label>

                    <label className="block">
                        <span className="mb-2 block text-sm font-medium">{t("spact.endDate")}</span>
                        <input
                            type="date"
                            value={endDate}
                            onChange={(event) => setEndDate(event.target.value)}
                            className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                            required
                        />
                    </label>
                </div>

                <div className="mt-4 flex items-center gap-3">
                    <button
                        type="submit"
                        disabled={reportLoading || !selectedSalespersonId || salespeopleLoading}
                        className="rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                    >
                        {reportLoading ? t("spact.generating") : t("spact.generateReport")}
                    </button>

                    {salespeopleError ? (
                        <p className="text-sm text-red-600">{salespeopleError}</p>
                    ) : null}
                    {reportError ? <p className="text-sm text-red-600">{reportError}</p> : null}
                </div>
            </form>

            {report ? (
                <div className="mt-6 space-y-6">
                    <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-(--line) bg-(--card) p-5">
                        <div>
                            <p className="text-sm text-(--ink-soft)">{t("spact.selectedSalesperson")}</p>
                            <p className="mt-1 font-display text-2xl">{report.salesperson.name}</p>
                            <p className="mt-2 text-sm text-(--ink-soft)">{t("rx.salespersonactivitypaget590", { p1: report.startDate, p2: report.endDate })}</p>
                        </div>
                        <label className="flex cursor-pointer items-center gap-3 rounded-2xl border border-(--line) bg-white px-4 py-3">
                            <input
                                type="checkbox"
                                role="switch"
                                checked={onlyAssigned}
                                onChange={(event) => setOnlyAssigned(event.target.checked)}
                                className="peer sr-only"
                            />
                            <span className="relative h-6 w-11 shrink-0 rounded-full bg-slate-300 transition peer-checked:bg-(--brand) peer-focus-visible:ring-2 peer-focus-visible:ring-(--brand) after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-5" />
                            <span className="text-sm">
                                <span className="block font-medium">{t("spact.onlyHisAssignedCustomers")}</span>
                                <span className="block text-xs text-(--ink-soft)">{t("spact.hideCustomersAssignedTo")}</span>
                            </span>
                        </label>
                    </div>

                    <TableCard
                        title={t("spact.servicedCustomers")}
                        description={t("spact.customersThatHadConfirmed")}
                        exportDisabled={filteredServicedCustomers.length === 0}
                        exportLoading={exportingTable === "serviced"}
                        onExport={() => void exportTable("serviced", filteredServicedCustomers)}
                    >
                        <div className="space-y-3">
                            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                                <TableSearchInput
                                    value={servicedSearch}
                                    onChange={setServicedSearch}
                                    placeholder={t("spact.searchServicedCustomers")}
                                />
                                <div className="flex flex-wrap items-center gap-3 text-sm text-(--ink-soft)">
                                    <span>{tn("spact.customersCount", filteredServicedCustomers.length)}</span>
                                    <MetricPill value={formatCurrency(servicedSalesTotal)} />
                                </div>
                            </div>
                            <ServicedCustomersTable rows={filteredServicedCustomers} range={{ startDate: report.startDate, endDate: report.endDate }} />
                        </div>
                    </TableCard>

                    <TableCard
                        title={t("spact.assignedButInactiveCustomers")}
                        description={t("spact.customersAssignedToThe")}
                        exportDisabled={filteredInactiveCustomers.length === 0}
                        exportLoading={exportingTable === "inactive"}
                        onExport={() => void exportTable("inactive", filteredInactiveCustomers)}
                    >
                        <div className="space-y-3">
                            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                                <TableSearchInput
                                    value={inactiveSearch}
                                    onChange={setInactiveSearch}
                                    placeholder={t("spact.searchInactiveCustomers")}
                                />
                                <div className="flex flex-wrap items-center gap-3 text-sm text-(--ink-soft)">
                                    <span>{tn("spact.customersCount", filteredInactiveCustomers.length)}</span>
                                    <MetricPill value={formatNumber(filteredInactiveCustomers.length)} />
                                </div>
                            </div>
                            <InactiveCustomersTable rows={filteredInactiveCustomers} />
                        </div>
                    </TableCard>
                </div>
            ) : null}
        </section>
    );
}