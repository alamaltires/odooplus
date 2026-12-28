"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
    AlertTriangle,
    ArrowDown,
    ArrowUp,
    Banknote,
    Building2,
    Calendar,
    ChevronDown,
    ChevronsUpDown,
    ChevronUp,
    Download,
    HandCoins,
    Landmark,
    MessageCircle,
    Receipt,
    Search,
    Tag,
    Users,
} from "lucide-react";
import { getCustomerTagOptions, getCustomers, getInvoiceDetails, getPaymentFollowupByCustomer, getPaymentFollowupBySalesperson, getPaymentFollowupByTag, getSalespeople } from "@/lib/client-odoo";
import { printPaymentFollowupPdf } from "@/lib/payment-followup-pdf";
import { documentBadgeClass, documentTypeKey, documentTypeLabel, isCreditSide, signedResidual } from "@/lib/payment-followup-items";
import { useI18n } from "@/lib/i18n/provider";
import { fmtNumber } from "@/lib/i18n/format";
import { en } from "@/lib/i18n/messages/en";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { useAuth } from "@/lib/auth-context";
import { Select2 } from "@/components/select2";
import { InvoiceModal } from "@/components/my-documents";
import { PartnerLedgerSection } from "@/components/partner-ledger-section";
import { writeWorkbook } from "@/lib/client-activity";
import {
    OdooCustomerOption,
    OdooSalesperson,
    PaymentFollowupAgingBucket,
    PaymentFollowupCustomerRow,
    PaymentFollowupReport,
} from "@/types/odoo";

type Mode = "salesperson" | "customer" | "tag";
type SortDirection = "asc" | "desc";
type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

function todayISO() {
    return new Date().toISOString().slice(0, 10);
}

function formatNumber(value: number) {
    return fmtNumber(value, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    });
}

function formatCurrency(value: number, currencyCode: string) {
    return `${currencyCode} ${formatNumber(value)}`;
}

function formatDate(value: string) {
    return value || "-";
}

function sanitizeFileName(value: string) {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "payment-followup";
}

type AgingSystem = "day" | "month";

// Mirrors Odoo's own Aged Receivable report columns. A second, "month"
// variant is used instead whenever the report's Aging System toggle is set
// to Month — same 6 bucket keys, just labeled (and, server-side, computed)
// by calendar months crossed rather than fixed 30-day windows.
const DAY_AGING_COLUMNS: Array<{ key: PaymentFollowupAgingBucket; label: MessageKey; tint: string }> = [
    { key: "notDue", label: "pf.col.notDue", tint: "text-emerald-700" },
    { key: "d1_30", label: "pf.col.d1_30", tint: "text-amber-700" },
    { key: "d31_60", label: "pf.col.d31_60", tint: "text-orange-700" },
    { key: "d61_90", label: "pf.col.d61_90", tint: "text-red-700" },
    { key: "d91_120", label: "pf.col.d91_120", tint: "text-rose-800" },
    { key: "older", label: "pf.col.older", tint: "text-rose-900" },
];

const MONTH_AGING_COLUMNS: Array<{ key: PaymentFollowupAgingBucket; label: MessageKey; tint: string }> = [
    { key: "notDue", label: "pf.col.notDue", tint: "text-emerald-700" },
    { key: "d1_30", label: "pf.colm.d1_30", tint: "text-amber-700" },
    { key: "d31_60", label: "pf.colm.d31_60", tint: "text-orange-700" },
    { key: "d61_90", label: "pf.colm.d61_90", tint: "text-red-700" },
    { key: "d91_120", label: "pf.colm.d91_120", tint: "text-rose-800" },
    { key: "older", label: "pf.col.older", tint: "text-rose-900" },
];

/** Columns with their labels in the given language (the PDF always passes the English one). */
function agingColumnsFor(system: AgingSystem, translate: Translate) {
    return (system === "month" ? MONTH_AGING_COLUMNS : DAY_AGING_COLUMNS).map((column) => ({ ...column, label: translate(column.label) }));
}

const DAY_AGING_META: Record<
    PaymentFollowupAgingBucket,
    { label: MessageKey; badge: string; accent: string }
> = {
    notDue: {
        label: "pf.badge.notDue",
        badge: "border-emerald-200 bg-emerald-50 text-emerald-800",
        accent: "bg-emerald-500",
    },
    d1_30: {
        label: "pf.badge.d1_30",
        badge: "border-amber-200 bg-amber-50 text-amber-800",
        accent: "bg-amber-500",
    },
    d31_60: {
        label: "pf.badge.d31_60",
        badge: "border-orange-200 bg-orange-50 text-orange-800",
        accent: "bg-orange-500",
    },
    d61_90: {
        label: "pf.badge.d61_90",
        badge: "border-red-200 bg-red-50 text-red-700",
        accent: "bg-red-600",
    },
    d91_120: {
        label: "pf.badge.d91_120",
        badge: "border-rose-300 bg-rose-100 text-rose-900",
        accent: "bg-rose-700",
    },
    older: {
        label: "pf.badge.older",
        badge: "border-rose-400 bg-rose-200 text-rose-950",
        accent: "bg-rose-900",
    },
};

const MONTH_AGING_META: Record<
    PaymentFollowupAgingBucket,
    { label: MessageKey; badge: string; accent: string }
> = {
    notDue: DAY_AGING_META.notDue,
    d1_30: { ...DAY_AGING_META.d1_30, label: "pf.badgem.d1_30" },
    d31_60: { ...DAY_AGING_META.d31_60, label: "pf.badgem.d31_60" },
    d61_90: { ...DAY_AGING_META.d61_90, label: "pf.badgem.d61_90" },
    d91_120: { ...DAY_AGING_META.d91_120, label: "pf.badgem.d91_120" },
    older: DAY_AGING_META.older,
};

function agingMetaFor(bucket: PaymentFollowupAgingBucket, system: AgingSystem) {
    return (system === "month" ? MONTH_AGING_META : DAY_AGING_META)[bucket];
}

function daysOverdueLabel(days: number, t: Translate) {
    if (days <= 0) {
        return days === 0 ? t("pf.dueToday") : t("pf.dueIn", { days: formatNumber(Math.abs(days)) });
    }
    return t("pf.overdueDays", { days: formatNumber(days) });
}

// `system` only changes which bucket-label vocabulary is shown (e.g. "1mo"
// vs "1-30d") — the days-overdue count next to it is always the exact day
// count regardless of which Aging System is selected, since that's a plain
// fact about the underlying invoice(s), not a bucket.
function AgingBadge({
    bucket,
    days,
    system = "day",
}: {
    bucket: PaymentFollowupAgingBucket;
    days: number;
    system?: AgingSystem;
}) {
    const { t } = useI18n();
    const meta = agingMetaFor(bucket, system);
    return (
        <span
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold ${meta.badge}`}
        >
            <span className={`h-1.5 w-1.5 rounded-full ${meta.accent}`} aria-hidden="true" />
            {t(meta.label)} · {daysOverdueLabel(days, t)}
        </span>
    );
}

// Keyword-matched rather than exact-string, since a PDC addon's own state
// vocabulary varies — this just needs to look right for whatever it turns
// out to say (Draft, Registered, Done, Bounced, ...).
function chequeStateBadgeClasses(state: string, isDeposited: boolean): string {
    if (isDeposited) return "bg-violet-100 text-violet-800";
    const lower = state.toLowerCase();
    if (lower.includes("regist")) return "bg-amber-100 text-amber-800";
    if (lower.includes("done") || lower.includes("clear") || lower.includes("cash") || lower.includes("paid")) {
        return "bg-emerald-100 text-emerald-800";
    }
    if (lower.includes("bounce") || lower.includes("reject")) return "bg-red-100 text-red-800";
    if (lower.includes("cancel") || lower.includes("void")) return "bg-(--chip) text-(--ink-soft)";
    if (lower.includes("return")) return "bg-orange-100 text-orange-800";
    if (lower.includes("draft")) return "bg-slate-100 text-slate-700";
    return "bg-(--chip) text-(--ink-soft)";
}

function toWhatsAppNumber(phone: string): string | null {
    const digits = phone.replace(/[^\d]/g, "");
    return digits.length >= 7 ? digits : null;
}

function buildWhatsAppMessage(row: PaymentFollowupCustomerRow) {
    const lines = [
        `Hello ${row.customerName},`,
        "",
        "This is a friendly payment reminder from Al Amal Tyres.",
        `Outstanding balance: ${formatCurrency(row.netDue, row.currencyCode)}`,
    ];

    if (row.oldestDueDate) {
        lines.push(
            `Oldest due date: ${row.oldestDueDate}${row.maxDaysOverdue > 0 ? ` (${row.maxDaysOverdue} days overdue)` : ""}`
        );
    }

    if (row.totalUnapplied > 0) {
        lines.push(
            `Note: we have ${formatCurrency(row.totalUnapplied, row.currencyCode)} received from you that isn't yet applied to an invoice — let us know if you'd like it allocated.`
        );
    }

    if (row.totalPdcPending > 0) {
        lines.push(`We also have ${formatCurrency(row.totalPdcPending, row.currencyCode)} in post-dated cheques pending collection.`);
    }

    lines.push("", "Kindly arrange settlement at your earliest convenience. Thank you!");
    return lines.join("\n");
}

// WhatsApp's public click-to-chat link (wa.me) needs no API key, so the
// button is already functional today. Swap this for a real send call once
// the WhatsApp Business API is configured — everything else on this page
// (the composed message, the phone lookup) stays the same.
function WhatsAppButton({ row }: { row: PaymentFollowupCustomerRow }) {
    const { t } = useI18n();
    const phone = toWhatsAppNumber(row.phone);
    const href = phone ? `https://wa.me/${phone}?text=${encodeURIComponent(buildWhatsAppMessage(row))}` : undefined;

    return (
        <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => {
                if (!phone) {
                    event.preventDefault();
                }
            }}
            title={phone ? t("pf.wa.send") : t("pf.wa.noPhone")}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition ${phone
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                : "cursor-not-allowed border-(--line) bg-(--chip) text-(--ink-soft) opacity-60"
                }`}
        >
            <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
            {t("pf.wa.label")}
        </a>
    );
}

function StatCard({
    label,
    value,
    tone,
    icon: Icon,
    hint,
}: {
    label: string;
    value: string;
    tone: "blue" | "amber" | "purple" | "green" | "red";
    icon: typeof Banknote;
    hint?: string;
}) {
    const toneClasses: Record<typeof tone, string> = {
        blue: "from-sky-500/10 to-sky-500/0 border-sky-200 text-sky-700",
        amber: "from-amber-500/10 to-amber-500/0 border-amber-200 text-amber-700",
        purple: "from-violet-500/10 to-violet-500/0 border-violet-200 text-violet-700",
        green: "from-emerald-500/10 to-emerald-500/0 border-emerald-200 text-emerald-700",
        red: "from-rose-500/10 to-rose-500/0 border-rose-200 text-rose-700",
    };

    return (
        <div className={`rounded-2xl border bg-gradient-to-br p-4 ${toneClasses[tone]}`}>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide">
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
            </div>
            <p className="mt-2 font-display text-2xl text-(--ink)">{value}</p>
            {hint ? <p className="mt-1 text-xs text-(--ink-soft)">{hint}</p> : null}
        </div>
    );
}

function EmptyState({ message }: { message: string }) {
    return <p className="px-1 py-2 text-sm text-(--ink-soft)">{message}</p>;
}

function SortIcon({ active, direction }: { active: boolean; direction: SortDirection }) {
    if (!active) {
        return <ChevronsUpDown className="h-3 w-3 text-(--ink-soft)/50" aria-hidden="true" />;
    }
    return direction === "asc" ? (
        <ArrowUp className="h-3 w-3 text-(--brand)" aria-hidden="true" />
    ) : (
        <ArrowDown className="h-3 w-3 text-(--brand)" aria-hidden="true" />
    );
}

/** Odoo stores "no limit" as 0 (or a token 1), so anything at or below 1 means no limit is set. */
function hasCreditLimit(limit: number | null): limit is number {
    return typeof limit === "number" && limit > 1;
}

function SortableTh<K extends string>({
    label,
    sortKey,
    activeKey,
    direction,
    onSort,
    align = "left",
}: {
    label: string;
    sortKey: K;
    activeKey: K;
    direction: SortDirection;
    onSort: (key: K) => void;
    align?: "left" | "right";
}) {
    return (
        <th className={`px-3 py-2 font-medium ${align === "right" ? "text-end" : "text-start"}`}>
            <button
                type="button"
                onClick={() => onSort(sortKey)}
                className={`inline-flex items-center gap-1 hover:text-(--ink) ${align === "right" ? "flex-row-reverse" : ""}`}
            >
                {label}
                <SortIcon active={activeKey === sortKey} direction={direction} />
            </button>
        </th>
    );
}

// Shared header for each of the three per-customer sections below: a search
// box that filters that section's own rows, plus a live count/total that
// reacts to it — kept generic here since only the matching logic and the
// stat differ per section.
function SectionToolbar({
    query,
    onQueryChange,
    placeholder,
    filteredCount,
    totalCount,
    statLabel,
    statValue,
}: {
    query: string;
    onQueryChange: (value: string) => void;
    placeholder: string;
    filteredCount: number;
    totalCount: number;
    statLabel: string;
    statValue: string;
}) {
    const { t } = useI18n();
    return (
        <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-56">
                <Search
                    className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-(--ink-soft)"
                    aria-hidden="true"
                />
                <input
                    type="search"
                    value={query}
                    onChange={(event) => onQueryChange(event.target.value)}
                    placeholder={placeholder}
                    className="w-full rounded-lg border border-(--line) bg-white py-1.5 ps-8 pe-3 text-xs"
                />
            </div>
            <div className="flex items-center gap-2 text-xs text-(--ink-soft)">
                <span>
                    {t("pf.xOfY", { filtered: formatNumber(filteredCount), total: formatNumber(totalCount) })}
                </span>
                <span className="inline-flex items-center whitespace-nowrap rounded-full bg-(--chip) px-2.5 py-1 font-medium text-(--ink)">
                    {statLabel}: {statValue}
                </span>
            </div>
        </div>
    );
}

// A collapsible section shell shared by the three per-customer detail
// tables — header (icon, title, row count, running total, collapse chevron)
// stays visible whether open or not, so the total is scannable without
// expanding anything.
function CollapsibleSection({
    icon: Icon,
    title,
    count,
    totalLabel,
    collapsed,
    onToggle,
    children,
}: {
    icon: typeof Banknote;
    title: string;
    count: number;
    totalLabel: string | null;
    collapsed: boolean;
    onToggle: () => void;
    children: React.ReactNode;
}) {
    return (
        <div className="overflow-hidden rounded-xl border border-(--line) bg-white">
            <button
                type="button"
                onClick={onToggle}
                className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-start"
            >
                <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-(--ink)">
                    <Icon className="h-4 w-4 shrink-0 text-(--ink-soft)" aria-hidden="true" />
                    <span className="truncate">{title}</span>
                    <span className="shrink-0 rounded-full bg-(--chip) px-2 py-0.5 text-xs font-medium text-(--ink-soft)">
                        {formatNumber(count)}
                    </span>
                </span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-(--ink-soft)">
                    {totalLabel ? <span className="hidden sm:inline">{totalLabel}</span> : null}
                    {collapsed ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronUp className="h-4 w-4" aria-hidden="true" />}
                </span>
            </button>
            {!collapsed ? <div className="border-t border-(--line) p-3">{children}</div> : null}
        </div>
    );
}

type InvoiceSortKey = "invoiceNumber" | "invoiceDate" | "dueDate" | "paymentTermsName" | "amountResidual" | "daysOverdue";

function InvoicesTable({ rows, currencyCode }: { rows: PaymentFollowupCustomerRow["invoices"]; currencyCode: string }) {
    const { t } = useI18n();
    const [collapsed, setCollapsed] = useState(false);
    const [openInvoice, setOpenInvoice] = useState<{ id: number; name: string } | null>(null);
    const [query, setQuery] = useState("");
    const [sortKey, setSortKey] = useState<InvoiceSortKey>("daysOverdue");
    const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

    function handleSort(key: InvoiceSortKey) {
        if (key === sortKey) {
            setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
        } else {
            setSortKey(key);
            setSortDirection("asc");
        }
    }

    const netResidualAll = useMemo(
        () => rows.reduce((sum, row) => sum + signedResidual(row), 0),
        [rows]
    );

    const filteredRows = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase();
        if (!normalizedQuery) return rows;
        return rows.filter((row) =>
            [row.invoiceNumber, row.paymentTermsName, documentTypeLabel(row.moveType), t(documentTypeKey(row.moveType))].some((value) => value.toLowerCase().includes(normalizedQuery))
        );
    }, [rows, query, t]);

    const sortedRows = useMemo(() => {
        const copy = [...filteredRows];
        copy.sort((a, b) => {
            let result: number;
            switch (sortKey) {
                case "invoiceNumber":
                    result = a.invoiceNumber.localeCompare(b.invoiceNumber);
                    break;
                case "invoiceDate":
                    result = a.invoiceDate.localeCompare(b.invoiceDate);
                    break;
                case "dueDate":
                    result = a.dueDate.localeCompare(b.dueDate);
                    break;
                case "paymentTermsName":
                    result = a.paymentTermsName.localeCompare(b.paymentTermsName);
                    break;
                case "amountResidual":
                    result = a.amountResidual - b.amountResidual;
                    break;
                case "daysOverdue":
                default:
                    result = a.daysOverdue - b.daysOverdue;
                    break;
            }
            return sortDirection === "asc" ? result : -result;
        });
        return copy;
    }, [filteredRows, sortKey, sortDirection]);

    const netResidualFiltered = useMemo(
        () => filteredRows.reduce((sum, row) => sum + signedResidual(row), 0),
        [filteredRows]
    );

    return (
        <CollapsibleSection
            icon={Receipt}
            title={t("pf.items.title")}
            count={rows.length}
            totalLabel={rows.length > 0 ? `${t("pf.net")} ${formatCurrency(netResidualAll, currencyCode)}` : null}
            collapsed={collapsed}
            onToggle={() => setCollapsed((value) => !value)}
        >
            {rows.length === 0 ? (
                <EmptyState message={t("pf.items.empty")} />
            ) : (
                <>
                    <SectionToolbar
                        query={query}
                        onQueryChange={setQuery}
                        placeholder={t("pf.items.search")}
                        filteredCount={filteredRows.length}
                        totalCount={rows.length}
                        statLabel={t("pf.net")}
                        statValue={formatCurrency(netResidualFiltered, currencyCode)}
                    />
                    {sortedRows.length === 0 ? (
                        <EmptyState message={t("pf.items.noMatch")} />
                    ) : (
                        <div className="max-h-72 overflow-y-auto rounded-xl border border-(--line)">
                            <table className="min-w-full divide-y divide-(--line) text-sm">
                                <thead className="sticky top-0 z-10 bg-(--chip)">
                                    <tr>
                                        <SortableTh label={t("pf.th.document")} sortKey="invoiceNumber" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.invoiceDate")} sortKey="invoiceDate" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.dueDate")} sortKey="dueDate" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.terms")} sortKey="paymentTermsName" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.residual")} sortKey="amountResidual" activeKey={sortKey} direction={sortDirection} onSort={handleSort} align="right" />
                                        <SortableTh label={t("pf.th.status")} sortKey="daysOverdue" activeKey={sortKey} direction={sortDirection} onSort={handleSort} align="right" />
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-(--line) bg-white">
                                    {sortedRows.map((row) => (
                                        <tr key={row.invoiceId}>
                                            <td className="px-3 py-2 align-top">
                                                {row.moveType === "out_invoice" || row.moveType === "out_refund" ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => setOpenInvoice({ id: row.invoiceId, name: row.invoiceNumber })}
                                                        className="font-medium text-(--brand) hover:underline"
                                                        title={t("pf.openInvoice")}
                                                    >
                                                        {row.invoiceNumber}
                                                    </button>
                                                ) : (
                                                    <p className="font-medium text-(--ink)">{row.invoiceNumber}</p>
                                                )}
                                                <span
                                                    className={`mt-0.5 inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide ${documentBadgeClass(row.moveType)}`}
                                                >
                                                    {t(documentTypeKey(row.moveType))}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2 align-top text-(--ink-soft)">{formatDate(row.invoiceDate)}</td>
                                            <td className="px-3 py-2 align-top text-(--ink-soft)">{formatDate(row.dueDate)}</td>
                                            <td className="px-3 py-2 align-top text-(--ink-soft)">{row.paymentTermsName}</td>
                                            <td className="px-3 py-2 text-end align-top font-medium">
                                                {isCreditSide(row.moveType) ? "-" : ""}
                                                {formatCurrency(row.amountResidual, row.currencyCode || currencyCode)}
                                            </td>
                                            <td className="px-3 py-2 text-end align-top">
                                                <AgingBadge bucket={row.agingBucket} days={row.daysOverdue} />
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </>
            )}
            {openInvoice ? <InvoiceModal invoice={openInvoice} load={getInvoiceDetails} onClose={() => setOpenInvoice(null)} /> : null}
        </CollapsibleSection>
    );
}

type UnappliedSortKey = "date" | "journalName" | "reference" | "amount";

function UnappliedTable({ rows, currencyCode }: { rows: PaymentFollowupCustomerRow["unappliedPayments"]; currencyCode: string }) {
    const { t } = useI18n();
    const [collapsed, setCollapsed] = useState(true);
    const [query, setQuery] = useState("");
    const [sortKey, setSortKey] = useState<UnappliedSortKey>("date");
    const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

    function handleSort(key: UnappliedSortKey) {
        if (key === sortKey) {
            setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
        } else {
            setSortKey(key);
            setSortDirection("asc");
        }
    }

    const totalAmountAll = useMemo(() => rows.reduce((sum, row) => sum + row.amount, 0), [rows]);

    const filteredRows = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase();
        if (!normalizedQuery) return rows;
        return rows.filter((row) =>
            [row.journalName, row.reference].some((value) => value.toLowerCase().includes(normalizedQuery))
        );
    }, [rows, query]);

    const sortedRows = useMemo(() => {
        const copy = [...filteredRows];
        copy.sort((a, b) => {
            let result: number;
            switch (sortKey) {
                case "date":
                    result = a.date.localeCompare(b.date);
                    break;
                case "journalName":
                    result = a.journalName.localeCompare(b.journalName);
                    break;
                case "reference":
                    result = a.reference.localeCompare(b.reference);
                    break;
                case "amount":
                default:
                    result = a.amount - b.amount;
                    break;
            }
            return sortDirection === "asc" ? result : -result;
        });
        return copy;
    }, [filteredRows, sortKey, sortDirection]);

    const totalAmountFiltered = useMemo(() => filteredRows.reduce((sum, row) => sum + row.amount, 0), [filteredRows]);

    return (
        <CollapsibleSection
            icon={Banknote}
            title={t("pf.un.title")}
            count={rows.length}
            totalLabel={rows.length > 0 ? formatCurrency(totalAmountAll, currencyCode) : null}
            collapsed={collapsed}
            onToggle={() => setCollapsed((value) => !value)}
        >
            {rows.length === 0 ? (
                <EmptyState message={t("pf.un.empty")} />
            ) : (
                <>
                    <SectionToolbar
                        query={query}
                        onQueryChange={setQuery}
                        placeholder={t("pf.un.search")}
                        filteredCount={filteredRows.length}
                        totalCount={rows.length}
                        statLabel={t("pf.total")}
                        statValue={formatCurrency(totalAmountFiltered, currencyCode)}
                    />
                    {sortedRows.length === 0 ? (
                        <EmptyState message={t("pf.un.noMatch")} />
                    ) : (
                        <div className="max-h-72 overflow-y-auto rounded-xl border border-(--line)">
                            <table className="min-w-full divide-y divide-(--line) text-sm">
                                <thead className="sticky top-0 z-10 bg-(--chip)">
                                    <tr>
                                        <SortableTh label={t("pf.th.date")} sortKey="date" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.journal")} sortKey="journalName" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.reference")} sortKey="reference" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.amount")} sortKey="amount" activeKey={sortKey} direction={sortDirection} onSort={handleSort} align="right" />
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-(--line) bg-white">
                                    {sortedRows.map((row) => (
                                        <tr key={row.id}>
                                            <td className="px-3 py-2 text-(--ink-soft)">{formatDate(row.date)}</td>
                                            <td className="px-3 py-2">{row.journalName}</td>
                                            <td className="px-3 py-2 text-(--ink-soft)">{row.reference}</td>
                                            <td className="px-3 py-2 text-end font-medium text-emerald-700">
                                                {formatCurrency(row.amount, row.currencyCode)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </>
            )}
        </CollapsibleSection>
    );
}

type ChequeSortKey = "number" | "date" | "bankName" | "state" | "amount";

function ChequesTable({ rows, currencyCode }: { rows: PaymentFollowupCustomerRow["cheques"]; currencyCode: string }) {
    const { t } = useI18n();
    const [collapsed, setCollapsed] = useState(true);
    const [query, setQuery] = useState("");
    const [sortKey, setSortKey] = useState<ChequeSortKey>("date");
    const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

    function handleSort(key: ChequeSortKey) {
        if (key === sortKey) {
            setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
        } else {
            setSortKey(key);
            setSortDirection("asc");
        }
    }

    const pendingAmountAll = useMemo(
        () => rows.filter((row) => row.isPending).reduce((sum, row) => sum + row.pendingAmount, 0),
        [rows]
    );

    const depositedAmountAll = useMemo(
        () => rows.filter((row) => row.isDeposited).reduce((sum, row) => sum + row.amount, 0),
        [rows]
    );

    const filteredRows = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase();
        if (!normalizedQuery) return rows;
        return rows.filter((row) =>
            [row.number, row.bankName, row.state].some((value) => value.toLowerCase().includes(normalizedQuery))
        );
    }, [rows, query]);

    const sortedRows = useMemo(() => {
        const copy = [...filteredRows];
        copy.sort((a, b) => {
            let result: number;
            switch (sortKey) {
                case "number":
                    result = a.number.localeCompare(b.number);
                    break;
                case "date":
                    result = a.date.localeCompare(b.date);
                    break;
                case "bankName":
                    result = a.bankName.localeCompare(b.bankName);
                    break;
                case "state":
                    result = a.state.localeCompare(b.state);
                    break;
                case "amount":
                default:
                    result = a.amount - b.amount;
                    break;
            }
            return sortDirection === "asc" ? result : -result;
        });
        return copy;
    }, [filteredRows, sortKey, sortDirection]);

    const pendingAmountFiltered = useMemo(
        () => filteredRows.filter((row) => row.isPending).reduce((sum, row) => sum + row.pendingAmount, 0),
        [filteredRows]
    );

    return (
        <CollapsibleSection
            icon={Landmark}
            title={t("pf.pdc.title")}
            count={rows.length}
            totalLabel={
                rows.length > 0
                    ? `${t("pf.pending")} ${formatCurrency(pendingAmountAll, currencyCode)} · ${t("pf.deposit")} ${formatCurrency(depositedAmountAll, currencyCode)}`
                    : null
            }
            collapsed={collapsed}
            onToggle={() => setCollapsed((value) => !value)}
        >
            {rows.length === 0 ? (
                <EmptyState message={t("pf.pdc.empty")} />
            ) : (
                <>
                    <SectionToolbar
                        query={query}
                        onQueryChange={setQuery}
                        placeholder={t("pf.pdc.search")}
                        filteredCount={filteredRows.length}
                        totalCount={rows.length}
                        statLabel={t("pf.pending")}
                        statValue={formatCurrency(pendingAmountFiltered, currencyCode)}
                    />
                    {sortedRows.length === 0 ? (
                        <EmptyState message={t("pf.pdc.noMatch")} />
                    ) : (
                        <div className="max-h-72 overflow-y-auto rounded-xl border border-(--line)">
                            <table className="min-w-full divide-y divide-(--line) text-sm">
                                <thead className="sticky top-0 z-10 bg-(--chip)">
                                    <tr>
                                        <SortableTh label={t("pf.th.cheque")} sortKey="number" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.date")} sortKey="date" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.bank")} sortKey="bankName" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.state")} sortKey="state" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                                        <SortableTh label={t("pf.th.amount")} sortKey="amount" activeKey={sortKey} direction={sortDirection} onSort={handleSort} align="right" />
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-(--line) bg-white">
                                    {sortedRows.map((row) => (
                                        <tr key={row.id}>
                                            <td className="px-3 py-2 font-medium">{row.number}</td>
                                            <td className="px-3 py-2 text-(--ink-soft)">{formatDate(row.date)}</td>
                                            <td className="px-3 py-2 text-(--ink-soft)">{row.bankName || "-"}</td>
                                            <td className="px-3 py-2">
                                                <span
                                                    className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${chequeStateBadgeClasses(row.state, row.isDeposited)}`}
                                                >
                                                    {row.state}
                                                </span>
                                                {row.receivableMatched === false ? (
                                                    <span className="ms-1.5 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800" title={t("pf.pdc.arTitle")}>
                                                        {t("pf.pdc.arUnmatched")}
                                                    </span>
                                                ) : null}
                                            </td>
                                            <td className="px-3 py-2 text-end font-medium">{formatCurrency(row.amount, row.currencyCode)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </>
            )}
        </CollapsibleSection>
    );
}

type AgingSortKey = PaymentFollowupAgingBucket | "customerName" | "total" | "pdc";

// The Odoo-style Aged Receivable matrix: one row per customer, one column
// per aging bucket, a Total column, and a totals footer — the report's main
// at-a-glance view, decluttering the customer cards below (which are for
// drilling into the underlying invoices/entries/cheques, not for scanning).
function AgingMatrix({
    customers,
    totals,
    currencyCode,
    showCustomerColumn,
    agingSystem,
    exportName,
}: {
    customers: PaymentFollowupCustomerRow[];
    totals: PaymentFollowupReport["totals"];
    currencyCode: string;
    showCustomerColumn: boolean;
    agingSystem: AgingSystem;
    exportName: string;
}) {
    const { t } = useI18n();
    const columns = agingColumnsFor(agingSystem, t);
    const [sortKey, setSortKey] = useState<AgingSortKey>("total");
    const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

    function handleSort(key: AgingSortKey) {
        if (key === sortKey) {
            setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
        } else {
            setSortKey(key);
            setSortDirection(key === "customerName" ? "asc" : "desc");
        }
    }

    const sortedCustomers = useMemo(() => {
        const copy = [...customers];
        copy.sort((a, b) => {
            const result =
                sortKey === "customerName"
                    ? a.customerName.localeCompare(b.customerName)
                    : sortKey === "total"
                        ? a.totalInvoiceDue - b.totalInvoiceDue
                        : sortKey === "pdc"
                            ? a.totalPdcPending - b.totalPdcPending
                        : a.agingBuckets[sortKey] - b.agingBuckets[sortKey];
            return sortDirection === "asc" ? result : -result;
        });
        return copy;
    }, [customers, sortKey, sortDirection]);

    // Exports just this table, in the order it is shown.
    async function exportTable() {
        const XLSX = await import("xlsx");
        const rows: Array<Record<string, string | number>> = sortedCustomers.map((row) => ({
            ...(showCustomerColumn ? { [t("pf.x.customer")]: row.customerName } : {}),
            [t("pf.x.salesperson")]: row.salespersonName,
            [t("pf.x.terms")]: row.paymentTerm,
            ...Object.fromEntries(columns.map((column) => [column.label, row.agingBuckets[column.key]])),
            [t("pf.x.total")]: row.totalInvoiceDue,
            [t("pf.x.creditLimit")]: hasCreditLimit(row.creditLimit) ? row.creditLimit : t("pf.x.noLimit"),
            [t("pf.x.pdc")]: row.totalPdcPending,
        }));
        rows.push({
            ...(showCustomerColumn ? { [t("pf.x.customer")]: t("pf.x.total") } : {}),
            [t("pf.x.salesperson")]: "",
            [t("pf.x.terms")]: "",
            ...Object.fromEntries(columns.map((column) => [column.label, totals.agingBuckets[column.key]])),
            [t("pf.x.total")]: totals.totalInvoiceDue,
            [t("pf.x.creditLimit")]: "",
            [t("pf.x.pdc")]: totals.totalPdcPending,
        });
        const worksheet = XLSX.utils.json_to_sheet(rows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, t("pf.x.sheet"));
        writeWorkbook(XLSX, workbook, `${exportName}.xlsx`);
    }

    return (
        <div className="overflow-hidden rounded-2xl border border-(--line) bg-(--card)">
            <div className="flex justify-end border-b border-(--line) px-3 py-2">
                <button
                    type="button"
                    onClick={() => void exportTable()}
                    className="inline-flex items-center gap-2 rounded-lg border border-(--line) bg-white px-3 py-1.5 text-xs font-medium hover:bg-(--chip)"
                >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("pf.exportExcel")}
                </button>
            </div>
            <div className="max-h-[28rem] overflow-auto">
                <table className="min-w-full divide-y divide-(--line) text-sm">
                    <thead className="sticky top-0 z-10 bg-(--chip)">
                        <tr>
                            {showCustomerColumn ? (
                                <SortableTh label={t("pf.x.customer")} sortKey="customerName" activeKey={sortKey} direction={sortDirection} onSort={handleSort} />
                            ) : null}
                            {columns.map((column) => (
                                <SortableTh
                                    key={column.key}
                                    label={column.label}
                                    sortKey={column.key}
                                    activeKey={sortKey}
                                    direction={sortDirection}
                                    onSort={handleSort}
                                    align="right"
                                />
                            ))}
                            <SortableTh label={t("pf.x.total")} sortKey="total" activeKey={sortKey} direction={sortDirection} onSort={handleSort} align="right" />
                            <SortableTh label={t("pf.x.pdc")} sortKey="pdc" activeKey={sortKey} direction={sortDirection} onSort={handleSort} align="right" />
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-(--line) bg-white">
                        {sortedCustomers.map((row) => (
                            <tr key={row.customerId}>
                                {showCustomerColumn ? (
                                    <td className="max-w-48 px-3 py-2">
                                        <span className="block truncate font-medium text-(--ink)">{row.customerName}</span>
                                        <span className="block truncate text-xs text-(--ink-soft)">{row.paymentTerm || t("pf.noTerms")}</span>
                                        <span className="block truncate text-xs text-(--ink-soft)">{row.salespersonName || t("pf.noSalesperson")}</span>
                                    </td>
                                ) : null}
                                {columns.map((column) => {
                                    const amount = row.agingBuckets[column.key];
                                    return (
                                        <td
                                            key={column.key}
                                            className={`px-3 py-2 text-end ${amount !== 0 ? column.tint : "text-(--ink-soft)/40"}`}
                                        >
                                            {amount !== 0 ? formatCurrency(amount, row.currencyCode || currencyCode) : "-"}
                                        </td>
                                    );
                                })}
                                <td className="px-3 py-2 text-end font-semibold text-(--ink)">
                                    {formatCurrency(row.totalInvoiceDue, row.currencyCode || currencyCode)}
                                    <span className="block text-xs font-normal text-(--ink-soft)">
                                        {hasCreditLimit(row.creditLimit)
                                            ? t("pf.limit", { amount: formatCurrency(row.creditLimit, row.currencyCode || currencyCode) })
                                            : t("pf.x.noLimit")}
                                    </span>
                                </td>
                                <td className={`px-3 py-2 text-end ${row.totalPdcPending !== 0 ? "font-medium text-violet-700" : "text-(--ink-soft)/40"}`}>
                                    {row.totalPdcPending !== 0 ? formatCurrency(row.totalPdcPending, row.currencyCode || currencyCode) : "-"}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                    <tfoot className="font-semibold text-(--ink)">
                        <tr>
                            {showCustomerColumn ? <td className="sticky bottom-0 z-10 border-t-2 border-(--line) bg-(--chip) px-3 py-2.5">{t("pf.x.total")}</td> : null}
                            {columns.map((column) => (
                                <td key={column.key} className="sticky bottom-0 z-10 border-t-2 border-(--line) bg-(--chip) px-3 py-2.5 text-end">
                                    {formatCurrency(totals.agingBuckets[column.key], currencyCode)}
                                </td>
                            ))}
                            <td className="sticky bottom-0 z-10 border-t-2 border-(--line) bg-(--chip) px-3 py-2.5 text-end">{formatCurrency(totals.totalInvoiceDue, currencyCode)}</td>
                            <td className="sticky bottom-0 z-10 border-t-2 border-(--line) bg-(--chip) px-3 py-2.5 text-end">{formatCurrency(totals.totalPdcPending, currencyCode)}</td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>
    );
}

function CustomerCard({
    row,
    expanded,
    onToggle,
    currencyCode,
    agingSystem,
    asOfDate,
}: {
    row: PaymentFollowupCustomerRow;
    expanded: boolean;
    onToggle: () => void;
    currencyCode: string;
    agingSystem: AgingSystem;
    asOfDate: string;
}) {
    const { t } = useI18n();
    const meta = agingMetaFor(row.agingBucket, agingSystem);

    return (
        <div className="overflow-hidden rounded-2xl border border-(--line) bg-(--card)">
            <div className={`h-1 w-full ${meta.accent}`} aria-hidden="true" />
            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <button type="button" onClick={onToggle} className="flex min-w-0 flex-1 items-start gap-3 text-start">
                    <span className="mt-0.5 shrink-0 text-(--ink-soft)">
                        {expanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                    </span>
                    <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-display text-lg text-(--ink)">{row.customerName}</span>
                            <AgingBadge bucket={row.agingBucket} days={row.maxDaysOverdue} system={agingSystem} />
                        </span>
                        <span className="mt-1 block text-xs text-(--ink-soft)">
                            {row.phone || t("pf.noPhone")} · {row.email || t("pf.noEmail")}
                        </span>
                        <span className="mt-0.5 block text-xs text-(--ink-soft)">
                            {t("pf.paymentTerms", { value: row.paymentTerm || t("pf.notSet") })}
                        </span>
                        <span className="mt-0.5 block text-xs text-(--ink-soft)">
                            {t("pf.salespersonLine", { value: row.salespersonName || t("pf.notAssigned") })}
                        </span>
                    </span>
                </button>

                <div className="flex shrink-0 flex-wrap items-center gap-4 sm:justify-end">
                    <div className="text-end">
                        <p className="text-[11px] uppercase tracking-wide text-(--ink-soft)">{t("pf.netDue")}</p>
                        <p className={`font-display text-xl ${row.netDue > 0 ? "text-rose-700" : "text-emerald-700"}`}>
                            {formatCurrency(row.netDue, row.currencyCode || currencyCode)}
                        </p>
                        {row.totalPayableDue !== 0 ? (
                            <p className="text-[11px] text-(--ink-soft)">
                                {t("pf.inclPayable", { amount: formatCurrency(row.totalPayableDue, row.currencyCode || currencyCode) })}
                            </p>
                        ) : null}
                    </div>
                    <Link
                        href={`/customers/${row.customerId}`}
                        className="inline-flex whitespace-nowrap items-center justify-center rounded-full border border-(--line) px-3 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--chip)"
                    >
                        {t("pf.customerReport")}
                    </Link>
                    <WhatsAppButton row={row} />
                </div>
            </div>

            {expanded ? (
                <div className="space-y-2 border-t border-(--line) bg-(--bg)/40 p-3">
                    <InvoicesTable rows={row.invoices} currencyCode={row.currencyCode || currencyCode} />
                    <UnappliedTable rows={row.unappliedPayments} currencyCode={row.currencyCode || currencyCode} />
                    <ChequesTable rows={row.cheques} currencyCode={row.currencyCode || currencyCode} />
                    <PartnerLedgerSection customerId={row.customerId} asOfDate={asOfDate} />
                </div>
            ) : null}
        </div>
    );
}

export default function PaymentFollowupPage() {
    const { t, tn } = useI18n();
    const { user } = useAuth();
    const hasLoadedOptionsRef = useRef(false);

    const [mode, setMode] = useState<Mode>("customer");

    const [salespeople, setSalespeople] = useState<OdooSalesperson[]>([]);
    const [customers, setCustomers] = useState<OdooCustomerOption[]>([]);
    const [optionsLoading, setOptionsLoading] = useState(true);
    const [optionsError, setOptionsError] = useState<string | null>(null);

    const [asOfDate, setAsOfDate] = useState(todayISO);
    const [dateBasis, setDateBasis] = useState<"due" | "invoice">("invoice");
    const [agingSystem, setAgingSystem] = useState<AgingSystem>("month");
    // "" = the selected company's own currency.
    const [currency, setCurrency] = useState("");

    const [selectedSalespersonId, setSelectedSalespersonId] = useState("");
    const [selectedCustomerId, setSelectedCustomerId] = useState("");
    const [tags, setTags] = useState<Array<{ id: number; name: string }>>([]);
    const [selectedTagId, setSelectedTagId] = useState("");

    const [report, setReport] = useState<PaymentFollowupReport | null>(null);
    const [reportLoading, setReportLoading] = useState(false);
    const [reportError, setReportError] = useState<string | null>(null);
    const [exporting, setExporting] = useState(false);

    const [search, setSearch] = useState("");
    const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

    useEffect(() => {
        async function loadOptions() {
            if (!user) {
                setOptionsLoading(false);
                return;
            }

            if (hasLoadedOptionsRef.current) {
                setOptionsLoading(false);
                return;
            }

            hasLoadedOptionsRef.current = true;

            try {
                const [salespeopleData, customersData, tagData] = await Promise.all([
                    getSalespeople(),
                    getCustomers(),
                    getCustomerTagOptions().catch(() => ({ tags: [] as Array<{ id: number; name: string }> })),
                ]);
                setTags(tagData.tags);
                if (tagData.tags.length > 0) setSelectedTagId(String(tagData.tags[0].id));
                setSalespeople(salespeopleData.salespeople);
                setCustomers(customersData.customers);
                if (salespeopleData.salespeople.length > 0) {
                    setSelectedSalespersonId(String(salespeopleData.salespeople[0].id));
                }
                if (customersData.customers.length > 0) {
                    setSelectedCustomerId(String(customersData.customers[0].id));
                }
            } catch (error) {
                setOptionsError(error instanceof Error ? error.message : t("pf.err.options"));
            } finally {
                setOptionsLoading(false);
            }
        }

        void loadOptions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user]);

    function switchMode(nextMode: Mode) {
        if (nextMode === mode) return;
        setMode(nextMode);
        setReport(null);
        setReportError(null);
        setSearch("");
        setExpandedIds(new Set());
    }

    async function handleSubmit(event: FormEvent) {
        event.preventDefault();
        setReportLoading(true);
        setReportError(null);
        setReport(null);
        setSearch("");
        setExpandedIds(new Set());

        try {
            const data =
                mode === "tag"
                    ? await getPaymentFollowupByTag({ tagId: Number(selectedTagId), asOfDate, dateBasis, agingSystem, currency })
                    : mode === "salesperson"
                    ? await getPaymentFollowupBySalesperson({
                        salespersonId: Number(selectedSalespersonId),
                        asOfDate,
                        dateBasis,
                        agingSystem,
                        currency,
                    })
                    : await getPaymentFollowupByCustomer({
                        customerId: Number(selectedCustomerId),
                        asOfDate,
                        dateBasis,
                        agingSystem,
                        currency,
                    });

            setReport(data);
            if (mode === "customer" && data.customers.length > 0) {
                setExpandedIds(new Set([data.customers[0].customerId]));
            }
        } catch (error) {
            setReportError(error instanceof Error ? error.message : t("pf.err.report"));
        } finally {
            setReportLoading(false);
        }
    }

    function toggleExpanded(customerId: number) {
        setExpandedIds((previous) => {
            const next = new Set(previous);
            if (next.has(customerId)) {
                next.delete(customerId);
            } else {
                next.add(customerId);
            }
            return next;
        });
    }

    const filteredCustomers = useMemo(() => {
        if (!report) return [];
        const query = search.trim().toLowerCase();
        if (!query) return report.customers;
        return report.customers.filter((row) =>
            [row.customerName, row.salespersonName, row.email, row.phone, row.city].some((value) =>
                value.toLowerCase().includes(query)
            )
        );
    }, [report, search]);

    const tagName = tags.find((tag) => String(tag.id) === selectedTagId)?.name ?? "Tag";
    const whoLabel =
        mode === "tag" ? `Tag ${tagName}` : mode === "salesperson" ? report?.salesperson?.name ?? "Salesperson" : filteredCustomers[0]?.customerName ?? "Customer";
    const multiCustomer = mode !== "customer";

    function exportPdf() {
        if (!report || filteredCustomers.length === 0) return;
        setReportError(null);

        try {
            const who = whoLabel;
            printPaymentFollowupPdf({
                report,
                customers: filteredCustomers,
                agingColumns: agingColumnsFor(agingSystem, (key) => en[key]),
                title: `Payment Followup — ${who}`,
            });
        } catch (error) {
            setReportError(error instanceof Error ? error.message : t("pf.err.pdf"));
        }
    }

    async function exportReport() {
        if (!report || filteredCustomers.length === 0) return;

        setExporting(true);
        setReportError(null);

        try {
            const XLSX = await import("xlsx");
            const exportRows: Array<Record<string, string | number>> = [];

            for (const customer of filteredCustomers) {
                for (const invoice of customer.invoices) {
                    exportRows.push({
                        [t("pf.xl.customer")]: customer.customerName,
                        [t("pf.xl.salesperson")]: customer.salespersonName,
                        [t("pf.xl.custTerms")]: customer.paymentTerm,
                        [t("pf.xl.phone")]: customer.phone,
                        [t("pf.xl.email")]: customer.email,
                        [t("pf.xl.document")]: invoice.invoiceNumber,
                        [t("pf.xl.type")]: t(documentTypeKey(invoice.moveType)),
                        [t("pf.xl.invoiceDate")]: invoice.invoiceDate,
                        [t("pf.xl.dueDate")]: invoice.dueDate,
                        [t("pf.xl.terms")]: invoice.paymentTermsName,
                        [t("pf.xl.days")]: invoice.daysOverdue,
                        [t("pf.xl.residual")]: signedResidual(invoice),
                        [t("pf.xl.currency")]: invoice.currencyCode,
                    });
                }
                if (customer.invoices.length === 0) {
                    exportRows.push({
                        [t("pf.xl.customer")]: customer.customerName,
                        [t("pf.xl.salesperson")]: customer.salespersonName,
                        [t("pf.xl.custTerms")]: customer.paymentTerm,
                        [t("pf.xl.phone")]: customer.phone,
                        [t("pf.xl.email")]: customer.email,
                        [t("pf.xl.document")]: "-",
                        [t("pf.xl.type")]: "-",
                        [t("pf.xl.invoiceDate")]: "-",
                        [t("pf.xl.dueDate")]: "-",
                        [t("pf.xl.terms")]: "-",
                        [t("pf.xl.days")]: 0,
                        [t("pf.xl.residual")]: 0,
                        [t("pf.xl.currency")]: customer.currencyCode,
                    });
                }
            }

            const worksheet = XLSX.utils.json_to_sheet(exportRows);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, t("pf.xl.sheet"));
            writeWorkbook(XLSX, workbook, `payment-followup-${sanitizeFileName(whoLabel)}-${report.asOfDate}.xlsx`);
        } catch (error) {
            setReportError(error instanceof Error ? error.message : t("pf.err.excel"));
        } finally {
            setExporting(false);
        }
    }

    return (
        <section>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("pf.title")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("pf.subtitle")}
                    </p>
                </div>
                <HandCoins className="h-8 w-8 text-(--brand)" aria-hidden="true" />
            </div>

            <div className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5">
                <div className="mb-4 inline-flex rounded-full border border-(--line) bg-(--chip) p-1 text-sm">
                    <button
                        type="button"
                        onClick={() => switchMode("salesperson")}
                        className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 font-medium transition ${mode === "salesperson" ? "bg-(--brand) text-white shadow" : "text-(--ink-soft)"
                            }`}
                    >
                        <Users className="h-3.5 w-3.5" aria-hidden="true" /> {t("pf.mode.salesperson")}
                    </button>
                    <button
                        type="button"
                        onClick={() => switchMode("customer")}
                        className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 font-medium transition ${mode === "customer" ? "bg-(--brand) text-white shadow" : "text-(--ink-soft)"
                            }`}
                    >
                        <Receipt className="h-3.5 w-3.5" aria-hidden="true" /> {t("pf.mode.customer")}
                    </button>
                    <button
                        type="button"
                        onClick={() => switchMode("tag")}
                        className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 font-medium transition ${mode === "tag" ? "bg-(--brand) text-white shadow" : "text-(--ink-soft)"
                            }`}
                    >
                        <Tag className="h-3.5 w-3.5" aria-hidden="true" /> {t("pf.mode.tag")}
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {mode === "salesperson" ? (
                        <label className="block">
                            <span className="mb-2 block text-sm font-medium">{t("pf.f.salesperson")}</span>
                            <Select2
                                value={selectedSalespersonId}
                                onChange={setSelectedSalespersonId}
                                loading={optionsLoading}
                                loadingText={t("pf.f.loadingSalespeople")}
                                emptyText={t("pf.f.noSalespeople")}
                                disabled={Boolean(optionsError)}
                                options={salespeople.map((salesperson) => ({
                                    value: String(salesperson.id),
                                    label: salesperson.name,
                                    description: salesperson.email || undefined,
                                }))}
                            />
                        </label>
                    ) : mode === "tag" ? (
                        <label className="block">
                            <span className="mb-2 block text-sm font-medium">{t("pf.f.tag")}</span>
                            <Select2
                                value={selectedTagId}
                                onChange={setSelectedTagId}
                                loading={optionsLoading}
                                loadingText={t("pf.f.loadingTags")}
                                emptyText={t("pf.f.noTags")}
                                disabled={Boolean(optionsError)}
                                options={tags.map((tag) => ({ value: String(tag.id), label: tag.name }))}
                            />
                        </label>
                    ) : (
                        <label className="block">
                            <span className="mb-2 block text-sm font-medium">{t("pf.f.customer")}</span>
                            <Select2
                                value={selectedCustomerId}
                                onChange={setSelectedCustomerId}
                                loading={optionsLoading}
                                loadingText={t("pf.f.loadingCustomers")}
                                emptyText={t("pf.f.noCustomers")}
                                disabled={Boolean(optionsError)}
                                options={customers.map((customer) => ({
                                    value: String(customer.id),
                                    label: customer.name,
                                    description: customer.salespersonName || undefined,
                                }))}
                            />
                        </label>
                    )}

                    <label className="block">
                        <span className="mb-2 block text-sm font-medium">{t("pf.f.asOf")}</span>
                        <input
                            type="date"
                            value={asOfDate}
                            onChange={(event) => setAsOfDate(event.target.value)}
                            className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                            required
                        />
                    </label>

                    <div className="block">
                        <span className="mb-2 block text-sm font-medium">{t("pf.f.ageBy")}</span>
                        <div className="inline-flex w-full rounded-xl border border-(--line) bg-white p-1">
                            <button
                                type="button"
                                onClick={() => setDateBasis("due")}
                                className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${dateBasis === "due" ? "bg-(--brand) text-white shadow" : "text-(--ink-soft)"
                                    }`}
                            >
                                {t("pf.f.dueDate")}
                            </button>
                            <button
                                type="button"
                                onClick={() => setDateBasis("invoice")}
                                className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${dateBasis === "invoice" ? "bg-(--brand) text-white shadow" : "text-(--ink-soft)"
                                    }`}
                            >
                                {t("pf.f.invoiceDate")}
                            </button>
                        </div>
                    </div>

                    <div className="block">
                        <span className="mb-2 block text-sm font-medium">{t("pf.f.agingSystem")}</span>
                        <div className="inline-flex w-full rounded-xl border border-(--line) bg-white p-1">
                            <button
                                type="button"
                                onClick={() => setAgingSystem("day")}
                                className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${agingSystem === "day" ? "bg-(--brand) text-white shadow" : "text-(--ink-soft)"
                                    }`}
                            >
                                {t("pf.f.day")}
                            </button>
                            <button
                                type="button"
                                onClick={() => setAgingSystem("month")}
                                className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${agingSystem === "month" ? "bg-(--brand) text-white shadow" : "text-(--ink-soft)"
                                    }`}
                            >
                                {t("pf.f.month")}
                            </button>
                        </div>
                    </div>

                    <div className="block">
                        <span className="mb-2 block text-sm font-medium">{t("pf.f.currency")}</span>
                        <select
                            value={currency}
                            onChange={(event) => setCurrency(event.target.value)}
                            className="w-full rounded-xl border border-(--line) bg-white px-3 py-2.5 text-sm"
                        >
                            <option value="">{t("pf.f.companyDefault")}</option>
                            <option value="USD">USD</option>
                            <option value="AED">AED</option>
                            <option value="SYP">SYP</option>
                        </select>
                    </div>
                    </div>

                    <div className="flex justify-end">
                        <button
                            type="submit"
                            disabled={
                                reportLoading ||
                                optionsLoading ||
                                !asOfDate ||
                                (mode === "tag" ? !selectedTagId : mode === "salesperson" ? !selectedSalespersonId : !selectedCustomerId)
                            }
                            className="w-full rounded-xl bg-(--brand) px-5 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70 sm:w-auto"
                        >
                            {reportLoading ? t("pf.f.checking") : t("pf.f.check")}
                        </button>
                    </div>
                </form>

                {optionsError ? <p className="mt-3 text-sm text-red-600">{optionsError}</p> : null}
                {reportError ? <p className="mt-3 text-sm text-red-600">{reportError}</p> : null}
            </div>

            {report ? (
                <div className="mt-6 space-y-6">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        <StatCard
                            label={t("pf.s.open")}
                            value={formatCurrency(report.totals.totalInvoiceDue, report.currencyCode)}
                            tone="blue"
                            icon={Receipt}
                        />
                        <StatCard
                            label={t("pf.s.unapplied")}
                            value={formatCurrency(report.totals.totalUnapplied, report.currencyCode)}
                            tone="green"
                            icon={Banknote}
                        />
                        <StatCard
                            label={t("pf.s.pdc")}
                            value={formatCurrency(report.totals.totalPdcPending, report.currencyCode)}
                            tone="purple"
                            icon={Landmark}
                            hint={t("pf.s.deposit", { amount: formatCurrency(report.totals.totalPdcDeposited, report.currencyCode) })}
                        />
                        <StatCard
                            label={t("pf.s.payables")}
                            value={formatCurrency(report.totals.totalPayableDue, report.currencyCode)}
                            tone="amber"
                            icon={Building2}
                        />
                        <StatCard
                            label={t("pf.s.netDue")}
                            value={formatCurrency(report.totals.netDue, report.currencyCode)}
                            tone={report.totals.netDue > 0 ? "red" : "green"}
                            icon={AlertTriangle}
                        />
                    </div>

                    {!report.pdcModuleDetected ? (
                        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
                            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                            <div className="text-sm">
                                <p>
                                    {t("pf.pdcMissing")}
                                </p>
                                {report.pdcDebug ? (
                                    <div className="mt-2 space-y-1.5 text-xs">
                                        {report.pdcDebug.error ? (
                                            <p>
                                                <span className="font-semibold">Error while checking:</span> {report.pdcDebug.error}
                                            </p>
                                        ) : null}
                                        <p>
                                            <span className="font-semibold">Payment methods found ({report.pdcDebug.paymentMethods.length}):</span>{" "}
                                            {report.pdcDebug.paymentMethods.length > 0
                                                ? report.pdcDebug.paymentMethods
                                                    .map((method) => `${method.name} (code: ${method.code || "-"}, ${method.paymentType})`)
                                                    .join(", ")
                                                : "none"}
                                        </p>
                                        {report.pdcDebug.relationProbe ? (
                                            <p>
                                                <span className="font-semibold">Following res.partner.{report.pdcDebug.relationProbe.sourceField}:</span>{" "}
                                                points to {report.pdcDebug.relationProbe.targetModel || "(no target model)"}
                                                {report.pdcDebug.relationProbe.targetModelBlocked
                                                    ? " — blocked (a shared ledger model, not a dedicated cheque model)"
                                                    : report.pdcDebug.relationProbe.targetModelTransient
                                                        ? " — wizard, skipped"
                                                        : report.pdcDebug.relationProbe.resolved
                                                            ? " — resolved"
                                                            : report.pdcDebug.relationProbe.targetPartnerField
                                                                ? ` — found partner field "${report.pdcDebug.relationProbe.targetPartnerField}" but no usable amount/date field`
                                                                : " — no field on it points back to a partner"}
                                                {report.pdcDebug.relationProbe.targetModelFields.length > 0 ? (
                                                    <>
                                                        . Its fields: {report.pdcDebug.relationProbe.targetModelFields.join(", ")}
                                                    </>
                                                ) : null}
                                            </p>
                                        ) : null}
                                        <p>
                                            <span className="font-semibold">Cheque/PDC-named models found ({report.pdcDebug.candidateModels.length}):</span>{" "}
                                            {report.pdcDebug.candidateModels.length > 0
                                                ? report.pdcDebug.candidateModels
                                                    .map((model) => `${model.name} (${model.model})${model.transient ? " — wizard, skipped" : ""}`)
                                                    .join(", ")
                                                : "none"}
                                        </p>
                                        <p>
                                            <span className="font-semibold">
                                                Fields named like a cheque/PDC field, anywhere in the database ({report.pdcDebug.fieldMatches.length}):
                                            </span>{" "}
                                            {report.pdcDebug.fieldMatches.length > 0
                                                ? report.pdcDebug.fieldMatches
                                                    .map(
                                                        (field) =>
                                                            `${field.modelLabel || field.model} (${field.model}).${field.field}${field.transient ? " — wizard, skipped" : ""}`
                                                    )
                                                    .join(", ")
                                                : "none"}
                                        </p>
                                        <p>
                                            Share this list with us — one of these is almost certainly where the PDC feature stores its cheques,
                                            we just need to know which model/field your addon actually uses.
                                        </p>
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    ) : null}

                    {report.customers.length > 0 ? (
                        <div>
                            <div className="mb-2 flex items-center justify-between">
                                <h2 className="font-display text-lg">{t("pf.aged.title")}</h2>
                                <p className="flex items-center gap-1.5 text-xs text-(--ink-soft)">
                                    <Calendar className="h-3.5 w-3.5" aria-hidden="true" /> {t("pf.aged.line", { basis: report.dateBasis === "invoice" ? t("pf.aged.byInvoice") : t("pf.aged.byDue"), system: report.agingSystem === "month" ? t("pf.aged.sysMonth") : t("pf.aged.sysDay"), date: report.asOfDate, currency: report.currencyCode })}
                                </p>
                            </div>
                            <AgingMatrix
                                customers={report.customers}
                                totals={report.totals}
                                currencyCode={report.currencyCode}
                                showCustomerColumn={multiCustomer}
                                exportName={`aged-receivables-${sanitizeFileName(whoLabel)}-${report.asOfDate}`}
                                agingSystem={report.agingSystem}
                            />
                        </div>
                    ) : null}

                    <div className="flex flex-col gap-3 rounded-2xl border border-(--line) bg-(--card) p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                            <p className="text-sm text-(--ink-soft)">
                                {mode === "salesperson"
                                    ? t("pf.list.salesperson", { name: report.salesperson?.name ?? "-" })
                                    : mode === "tag"
                                        ? t("pf.list.tag", { name: tagName })
                                        : t("pf.list.customer")}
                            </p>
                            <p className="mt-0.5 text-xs text-(--ink-soft)">
                                {tn("pf.list.count", report.customers.length, { filtered: formatNumber(filteredCustomers.length), total: formatNumber(report.customers.length) })}
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                            {multiCustomer ? (
                                <input
                                    type="search"
                                    value={search}
                                    onChange={(event) => setSearch(event.target.value)}
                                    placeholder={t("pf.search")}
                                    className="w-full rounded-xl border border-(--line) bg-white px-4 py-2 text-sm sm:w-64"
                                />
                            ) : null}
                            <button
                                type="button"
                                onClick={() => void exportReport()}
                                disabled={exporting || filteredCustomers.length === 0}
                                className="inline-flex items-center justify-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink) disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                <Download className="h-4 w-4" aria-hidden="true" />
                                {exporting ? t("pf.exporting") : t("pf.exportExcel")}
                            </button>
                            <button
                                type="button"
                                onClick={exportPdf}
                                disabled={filteredCustomers.length === 0}
                                className="inline-flex items-center justify-center gap-2 rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                <Download className="h-4 w-4" aria-hidden="true" />
                                {t("pf.exportPdf")}
                            </button>
                        </div>
                    </div>

                    {filteredCustomers.length === 0 ? (
                        <EmptyState
                            message={
                                report.customers.length === 0
                                    ? t("pf.allSettled")
                                    : t("pf.noCustomerMatch")
                            }
                        />
                    ) : (
                        <div className="space-y-3">
                            {filteredCustomers.map((row) => (
                                <CustomerCard
                                    key={row.customerId}
                                    row={row}
                                    expanded={expandedIds.has(row.customerId)}
                                    onToggle={() => toggleExpanded(row.customerId)}
                                    currencyCode={report.currencyCode}
                                    agingSystem={report.agingSystem}
                                    asOfDate={report.asOfDate}
                                />
                            ))}
                        </div>
                    )}
                </div>
            ) : null}
        </section>
    );
}
