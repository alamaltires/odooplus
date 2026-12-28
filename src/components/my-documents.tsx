"use client";

import { Fragment, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown, FileText, Lock, LockOpen, Pencil, Search, Truck, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { handOffToCart } from "@/lib/cart-handoff";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";
import { translateState } from "@/lib/i18n/odoo-labels";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { confirmMyOrder, getFollowupOrderDetails, getMyDocuments, getMyInvoiceDetails, getMyOrderDetails, getQuotationForCart, type MyDocumentRow, type MyInvoiceDetails, type MyOrderDetails } from "@/lib/client-odoo";

const PAGE_SIZE = 30;
// While grouping, more rows are loaded at once so the groups are not cut at the page edge.
const GROUPED_PAGE_SIZE = 200;

type GroupBy = "none" | "customer" | "status" | "month" | "invoice";

type Fmt = ReturnType<typeof useFmt>;

function groupLabel(row: MyDocumentRow, groupBy: GroupBy, isOrders: boolean, fmt: Fmt) {
    const { t } = fmt;
    if (groupBy === "customer") return row.customer || t("docs.noCustomer");
    if (groupBy === "month") {
        const date = new Date(row.date);
        return Number.isNaN(date.getTime()) ? t("docs.noDate") : fmt.formatDate(date, { month: "long", year: "numeric" });
    }
    if (groupBy === "invoice") return row.invoiceState === "invoiced" ? t("docs.invoiced") : row.invoiceState === "partial" ? t("docs.partlyInvoiced") : row.invoiceState === "none" ? t("docs.notInvoiced") : t("docs.notSalesOrderYet");
    const state = isOrders ? row.state : row.paymentState || row.state;
    return state ? translateState(state, t) : t("docs.noStatus");
}

type StatusFilter = "all" | "quotation" | "confirmed" | "cancelled";

const STATUS_FILTERS: Array<{ key: StatusFilter; label: MessageKey }> = [
    { key: "quotation", label: "docs.filterQuotations" },
    { key: "confirmed", label: "docs.filterConfirmed" },
    { key: "cancelled", label: "docs.filterCancelled" },
    { key: "all", label: "docs.filterAll" },
];

// Colour per Odoo state: quotations amber/blue, confirmed green, locked slate, cancelled red.
const STATE_STYLES: Record<string, { badge: string; bar: string }> = {
    draft: { badge: "bg-amber-100 text-amber-800", bar: "border-s-amber-400" },
    sent: { badge: "bg-sky-100 text-sky-800", bar: "border-s-sky-400" },
    sale: { badge: "bg-emerald-100 text-emerald-800", bar: "border-s-emerald-500" },
    done: { badge: "bg-slate-200 text-slate-700", bar: "border-s-slate-400" },
    cancel: { badge: "bg-red-100 text-red-700", bar: "border-s-red-400" },
    posted: { badge: "bg-(--chip) text-(--ink)", bar: "border-s-transparent" },
};

/** Language-aware formatting for this screen: dates, plain numbers and money (always Western digits). */
function useFmt() {
    const { t, tn, formatNumber, formatDate: formatLocalDate } = useI18n();
    return {
        t,
        tn,
        formatNumber,
        formatDate: formatLocalDate,
        date: (value: string) => {
            if (!value) return "-";
            const date = new Date(value);
            return Number.isNaN(date.getTime()) ? "-" : formatLocalDate(date, { day: "numeric", month: "short", year: "numeric" });
        },
        amount: (value: number, currency: string) =>
            `${formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ""}`,
    };
}

/** The signed-in user's own sales orders or invoices, as a searchable, paged list. */
export function MyDocuments({
    kind,
    initialSearch = "",
    onShowInvoices,
}: {
    kind: "orders" | "quotations" | "invoices";
    /** Starts the list already filtered, e.g. by the sales order number when coming from an order. */
    initialSearch?: string;
    /** Orders only: opens My Invoices filtered by the given order number. */
    onShowInvoices?: (orderName: string) => void;
}) {
    const fmt = useFmt();
    const { t, tn } = fmt;
    const [search, setSearch] = useState(initialSearch);
    const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
    const [groupBy, setGroupBy] = useState<GroupBy>("none");
    const [page, setPage] = useState(1);
    const [status, setStatus] = useState<StatusFilter>(kind === "invoices" ? "all" : "quotation");
    const [openOrder, setOpenOrder] = useState<{ id: number; name: string } | null>(null);
    const [openInvoice, setOpenInvoice] = useState<{ id: number; name: string } | null>(null);
    const [rows, setRows] = useState<MyDocumentRow[]>([]);
    const [totalCount, setTotalCount] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const isOrders = kind !== "invoices";
    const pageSize = groupBy === "none" ? PAGE_SIZE : GROUPED_PAGE_SIZE;
    const countKey = kind === "quotations" ? "docs.quotationCount" : kind === "orders" ? "docs.orderCount" : "docs.invoiceCount";

    useEffect(() => {
        let stale = false;
        const timer = window.setTimeout(() => {
            setLoading(true);
            setError(null);
            getMyDocuments({ kind, status, search: search.trim(), limit: pageSize, offset: (page - 1) * pageSize, sortKey: sort?.key, sortDir: sort?.dir })
                .then((data) => {
                    if (stale) return;
                    setRows(data.rows);
                    setTotalCount(data.totalCount);
                })
                .catch((loadError) => {
                    if (!stale) setError(loadError instanceof Error ? loadError.message : t("docs.loadFailed"));
                })
                .finally(() => {
                    if (!stale) setLoading(false);
                });
        }, search ? 250 : 0);
        return () => {
            stale = true;
            window.clearTimeout(timer);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kind, status, search, page, sort, pageSize]);

    function changeSort(key: string) {
        setSort((current) => (current?.key !== key ? { key, dir: "asc" } : current.dir === "asc" ? { key, dir: "desc" } : null));
        setPage(1);
    }

    const pageCount = Math.max(1, Math.ceil(totalCount / pageSize));

    // Grouping works on the rows that are loaded (a bigger page is loaded while grouped).
    const groups = (() => {
        if (groupBy === "none") return [{ key: "all", label: "", rows, total: 0, currency: "" }];
        const map = new Map<string, { key: string; label: string; rows: MyDocumentRow[]; total: number; currency: string }>();
        for (const row of rows) {
            const label = groupLabel(row, groupBy, isOrders, fmt);
            const group = map.get(label) ?? { key: label, label, rows: [], total: 0, currency: row.currencyCode };
            group.rows.push(row);
            group.total += row.amountTotal;
            map.set(label, group);
        }
        return Array.from(map.values());
    })();

    const renderRow = (row: MyDocumentRow) => (
                            <tr key={row.id} className={`border-t border-s-4 border-(--line)/70 ${(STATE_STYLES[row.stateCode] ?? STATE_STYLES.posted).bar}`}>
                                <td className="whitespace-nowrap px-3 py-2.5 font-semibold">
                                    <button
                                        type="button"
                                        onClick={() => (isOrders ? setOpenOrder({ id: row.id, name: row.name }) : setOpenInvoice({ id: row.id, name: row.name }))}
                                        className="text-(--brand) underline-offset-2 hover:underline"
                                        title={t("docs.openDetails")}
                                    >
                                        {row.name}
                                    </button>
                                    {row.isCredit ? <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">{t("docs.creditNote")}</span> : null}
                                </td>
                                <td className="px-3 py-2.5">{row.customer || "-"}</td>
                                <td className="whitespace-nowrap px-3 py-2.5">{fmt.date(row.date)}</td>
                                {isOrders ? null : <td className="whitespace-nowrap px-3 py-2.5">{fmt.date(row.dueDate)}</td>}
                                <td className="whitespace-nowrap px-3 py-2.5">
                                    <span
                                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                                            isOrders
                                                ? (STATE_STYLES[row.stateCode] ?? STATE_STYLES.posted).badge
                                                : row.paymentState === "Paid" || row.paymentState === "In payment"
                                                  ? "bg-emerald-100 text-emerald-800"
                                                  : row.paymentState === "Partially paid"
                                                    ? "bg-amber-100 text-amber-800"
                                                    : "bg-red-100 text-red-700"
                                        }`}
                                    >
                                        {translateState(isOrders ? row.state : row.paymentState || row.state, t)}
                                    </span>
                                    {isOrders && row.stateCode !== "cancel" ? (
                                        row.locked ? (
                                            <span className="ms-1.5 inline-flex items-center gap-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700" title={t("docs.lockedTitle")}>
                                                <Lock className="h-3 w-3" aria-hidden="true" />
                                                {t("docs.lockedBadge")}
                                            </span>
                                        ) : (
                                            <span className="ms-1.5 inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-xs font-medium text-(--ink-soft) ring-1 ring-inset ring-(--line)" title={t("docs.unlockedTitle")}>
                                                <LockOpen className="h-3 w-3" aria-hidden="true" />
                                                {t("docs.unlockedBadge")}
                                            </span>
                                        )
                                    ) : null}
                                    {isOrders ? <InvoiceTag state={row.invoiceState} count={row.invoiceCount} onClick={onShowInvoices ? () => onShowInvoices(row.name) : undefined} /> : null}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-end tabular-nums">{fmt.amount(row.amountTotal, row.currencyCode)}</td>
                                {isOrders ? null : (
                                    <td className="whitespace-nowrap px-3 py-2.5 text-end tabular-nums">{fmt.amount(row.amountResidual ?? 0, row.currencyCode)}</td>
                                )}
                            </tr>
    );

    return (
        <div className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="font-display text-xl">{isOrders ? t("docs.titleOrders") : t("docs.titleInvoices")}</h2>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {isOrders ? t("docs.hintOrders") : t("docs.hintInvoices")}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-xs text-(--ink-soft)">
                    {t("docs.groupBy")}
                    <select
                        value={groupBy}
                        onChange={(event) => {
                            setGroupBy(event.target.value as GroupBy);
                            setPage(1);
                        }}
                        className="rounded-xl border border-(--line) bg-white px-2.5 py-2 text-sm text-(--ink)"
                    >
                        <option value="none">{t("docs.noGrouping")}</option>
                        <option value="customer">{t("docs.groupCustomer")}</option>
                        <option value="status">{isOrders ? t("docs.groupStatus") : t("docs.groupPaymentStatus")}</option>
                        <option value="month">{t("docs.groupMonth")}</option>
                        {isOrders ? <option value="invoice">{t("docs.groupInvoiced")}</option> : null}
                    </select>
                </label>
                <div className="relative">
                    <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                    <input
                        value={search}
                        onChange={(event) => {
                            setSearch(event.target.value);
                            setPage(1);
                        }}
                        placeholder={kind === "invoices" ? t("docs.searchInvoices") : kind === "quotations" ? t("docs.searchQuotations") : t("docs.searchOrders")}
                        className="w-64 rounded-xl border border-(--line) bg-white py-2 ps-9 pe-3 text-sm"
                    />
                </div>
                </div>
            </div>

            {isOrders ? (
                <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label={t("common.status")}>
                    {STATUS_FILTERS.map((item) => (
                        <button
                            key={item.key}
                            type="button"
                            onClick={() => {
                                setStatus(item.key);
                                setPage(1);
                            }}
                            aria-pressed={status === item.key}
                            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                                status === item.key ? "border-(--brand) bg-[rgba(229,26,39,0.08)] text-(--brand)" : "border-(--line) bg-white text-(--ink-soft) hover:bg-(--chip)"
                            }`}
                        >
                            {t(item.label)}
                        </button>
                    ))}
                </div>
            ) : null}

            {error ? <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

            <div className={`mt-4 overflow-x-auto rounded-xl border border-(--line) transition-opacity ${loading ? "opacity-60" : ""}`}>
                <table className="min-w-full border-collapse text-start text-sm">
                    <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                        <tr>
                            <SortHead label={t(kind === "quotations" ? "docs.colQuotation" : kind === "orders" ? "docs.colOrder" : "docs.colInvoice")} sortKey="name" sort={sort} onSort={changeSort} />
                            <SortHead label={t("common.customer")} sortKey="customer" sort={sort} onSort={changeSort} />
                            <SortHead label={t("common.date")} sortKey="date" sort={sort} onSort={changeSort} />
                            {isOrders ? null : <SortHead label={t("docs.colDue")} sortKey="dueDate" sort={sort} onSort={changeSort} />}
                            <SortHead label={t("common.status")} sortKey="status" sort={sort} onSort={changeSort} />
                            <SortHead label={t("docs.colTotal")} sortKey="total" sort={sort} onSort={changeSort} right />
                            {isOrders ? null : <SortHead label={t("docs.colDueAmount")} sortKey="due" sort={sort} onSort={changeSort} right />}
                        </tr>
                    </thead>
                    <tbody>
                        {groups.map((group) => (
                            <Fragment key={group.key}>
                                {groupBy !== "none" ? (
                                    <tr className="border-t border-(--line) bg-(--chip)">
                                        <td colSpan={isOrders ? 5 : 7} className="px-3 py-2 text-xs font-semibold">
                                            {group.label}
                                            <span className="ms-2 font-normal text-(--ink-soft)">
                                                {tn(countKey, group.rows.length)} · {fmt.amount(group.total, group.currency)}
                                            </span>
                                        </td>
                                    </tr>
                                ) : null}
                                {group.rows.map((row) => renderRow(row))}
                            </Fragment>
                        ))}
                        {!loading && rows.length === 0 ? (
                            <tr>
                                <td colSpan={isOrders ? 5 : 7} className="px-3 py-8 text-center text-(--ink-soft)">
                                    {search ? t("docs.emptySearch") : t(kind === "invoices" ? "docs.emptyInvoices" : kind === "quotations" ? "docs.emptyQuotations" : "docs.emptyOrders")}
                                </td>
                            </tr>
                        ) : null}
                    </tbody>
                </table>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-(--ink-soft)">
                <span>{tn(countKey, totalCount)}</span>
                {pageCount > 1 ? (
                    <div className="flex items-center gap-2">
                        <button type="button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)} className="rounded-lg border border-(--line) bg-white px-2.5 py-1.5 font-medium text-(--ink) disabled:opacity-40">
                            {t("common.previous")}
                        </button>
                        <span>{t("docs.pageOf", { page: fmt.formatNumber(page), pageCount: fmt.formatNumber(pageCount) })}</span>
                        <button type="button" disabled={page >= pageCount || loading} onClick={() => setPage(page + 1)} className="rounded-lg border border-(--line) bg-white px-2.5 py-1.5 font-medium text-(--ink) disabled:opacity-40">
                            {t("common.next")}
                        </button>
                    </div>
                ) : null}
            </div>
            {openOrder ? <OrderModal order={openOrder} canConfirm canEdit onShowInvoices={onShowInvoices} onClose={() => setOpenOrder(null)} /> : null}
            {openInvoice ? <InvoiceModal invoice={openInvoice} onClose={() => setOpenInvoice(null)} /> : null}
        </div>
    );
}

function SortHead({ label, sortKey, sort, onSort, right = false }: { label: string; sortKey: string; sort: { key: string; dir: "asc" | "desc" } | null; onSort: (key: string) => void; right?: boolean }) {
    const { t } = useI18n();
    const active = sort?.key === sortKey;
    return (
        <th className={`px-3 py-2.5 font-medium ${right ? "text-end" : ""}`} aria-sort={active ? (sort?.dir === "asc" ? "ascending" : "descending") : "none"}>
            <button type="button" onClick={() => onSort(sortKey)} className={`inline-flex items-center gap-1 hover:text-(--ink) ${active ? "text-(--ink)" : ""}`} title={t("docs.sort")}>
                {label}
                {active ? sort?.dir === "asc" ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : <ArrowDown className="h-3 w-3" aria-hidden="true" /> : <ChevronsUpDown className="h-3 w-3 opacity-40" aria-hidden="true" />}
            </button>
        </th>
    );
}

/** The lot of an order / invoice line with its year, e.g. "LOT-123 (2026)". */
function LotChip({ name, year }: { name: string; year: string }) {
    const { t } = useI18n();
    if (!name && !year) return null;
    return (
        <p className="mt-1 inline-block rounded-full bg-(--chip) px-2 py-0.5 text-[11px] font-medium text-(--ink-soft)">
            <bdi>{t("docs.lot", { name })}</bdi>
            {year ? <bdi>{` (${year})`}</bdi> : null}
        </p>
    );
}

/** Whether a sales order is invoiced. Invoiced / partly invoiced can be clicked to open its invoices. */
function InvoiceTag({ state, count, onClick, className = "ms-1.5" }: { state: "invoiced" | "partial" | "none" | ""; count: number; onClick?: () => void; className?: string }) {
    const { t, formatNumber } = useI18n();
    if (!state) return null;
    if (state === "none") {
        return (
            <span className={`${className} inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-xs font-medium text-(--ink-soft) ring-1 ring-inset ring-(--line)`} title={t("docs.notInvoicedTitle")}>
                <FileText className="h-3 w-3" aria-hidden="true" />
                {t("docs.notInvoiced")}
            </span>
        );
    }
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={!onClick}
            className={`${className} inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${onClick ? "hover:underline" : ""} ${state === "invoiced" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}
            title={onClick ? t("docs.openInvoiceTitle") : undefined}
        >
            <FileText className="h-3 w-3" aria-hidden="true" />
            {state === "invoiced" ? t("docs.invoiced") : t("docs.partlyInvoiced")}
            {count > 1 ? ` (${formatNumber(count)})` : ""}
        </button>
    );
}

function Info({ label, value }: { label: string; value: string }) {
    return (
        <div>
            <dt className="text-[11px] uppercase tracking-wide text-(--ink-soft)">{label}</dt>
            <dd className="mt-0.5 text-sm font-medium">{value || "-"}</dd>
        </div>
    );
}

export function OrderModal({
    order,
    onClose,
    canConfirm: canConfirmProp = false,
    canEdit: canEditProp = false,
    others = [],
    onSwitch,
    onShowInvoices,
    anyOrder = false,
}: {
    order: { id: number; name: string };
    /** Opens any order the user may see (like the Customer Followup Report), not only their own. */
    anyOrder?: boolean;
    onClose: () => void;
    /** Shows a Confirm button while the order is still a quotation. */
    canConfirm?: boolean;
    /** Shows an Edit in cart button that loads an unlocked quotation into the Fast Order cart. */
    canEdit?: boolean;
    /** Other orders that were created together, shown as tabs. */
    others?: Array<{ id: number; name: string }>;
    onSwitch?: (id: number) => void;
    /** Makes the Invoiced tag clickable: opens My Invoices filtered by this order. */
    onShowInvoices?: (orderName: string) => void;
}) {
    const router = useRouter();
    const { role } = useAuth();
    const fmt = useFmt();
    const { t } = fmt;
    const [openingCart, setOpeningCart] = useState(false);
    const [editError, setEditError] = useState<string | null>(null);
    const [confirming, setConfirming] = useState(false);
    const [confirmError, setConfirmError] = useState<string | null>(null);
    const [data, setData] = useState<MyOrderDetails | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        (anyOrder ? getFollowupOrderDetails(order.id) : getMyOrderDetails(order.id))
            .then((result) => {
                if (!cancelled) setData(result.order);
            })
            .catch((loadError) => {
                if (!cancelled) setError(loadError instanceof Error ? loadError.message : t("docs.orderLoadFailed"));
            });
        return () => {
            cancelled = true;
        };
    }, [order.id, anyOrder, t]);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    async function handleConfirm() {
        setConfirming(true);
        setConfirmError(null);
        try {
            const result = await confirmMyOrder(order.id);
            setData(result.order);
        } catch (confirmFailure) {
            setConfirmError(confirmFailure instanceof Error ? confirmFailure.message : t("docs.confirmFailed"));
        } finally {
            setConfirming(false);
        }
    }
    /** Loads the quotation into the Fast Order cart, where it can be changed and saved back under the same number. */
    async function editInCart() {
        setOpeningCart(true);
        setEditError(null);
        try {
            const { quotation } = await getQuotationForCart(order.id);
            handOffToCart(quotation);
            router.push("/product-requests");
            onClose();
        } catch (failure) {
            setEditError(failure instanceof Error ? failure.message : t("docs.openCartFailed"));
            setOpeningCart(false);
        }
    }

    const isQuotation = data ? data.stateCode === "draft" || data.stateCode === "sent" : false;
    // An unlocked confirmed order can be changed in the cart too (it just can't be confirmed again).
    const isEditable = data ? isQuotation || data.stateCode === "sale" : false;
    // Customer service can read every order but only confirm / edit the ones they created (the server enforces it too).
    const readOnlyForMe = role === "customer_service" && data !== null && !data.createdByMe;
    const canConfirm = canConfirmProp && !readOnlyForMe;
    const canEdit = canEditProp && !readOnlyForMe;

    const currency = data?.currencyCode ?? "";
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
            <div role="dialog" aria-modal="true" aria-label={t("docs.orderAria", { name: order.name })} className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-(--line) bg-(--card) shadow-2xl">
                <div className="flex items-start justify-between gap-3 border-b border-(--line) px-5 py-4">
                    <div className="flex flex-wrap items-center gap-3">
                        <h2 className="font-display text-xl">{order.name}</h2>
                        {data ? (
                            <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${(STATE_STYLES[data.stateCode] ?? STATE_STYLES.posted).badge}`}>{translateState(data.state, t)}</span>
                        ) : null}
                        {data && data.stateCode !== "cancel" ? (
                            data.locked ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                                    <Lock className="h-3 w-3" aria-hidden="true" />
                                    {t("docs.lockedBadge")}
                                </span>
                            ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-(--ink-soft) ring-1 ring-inset ring-(--line)">
                                    <LockOpen className="h-3 w-3" aria-hidden="true" />
                                    {t("docs.unlockedBadge")}
                                </span>
                            )
                        ) : null}
                        {data ? <InvoiceTag state={data.invoiceState} count={data.invoiceCount} className="px-2.5" onClick={onShowInvoices ? () => onShowInvoices(order.name) : undefined} /> : null}
                    </div>
                    <button type="button" onClick={onClose} aria-label={t("common.close")} className="rounded-lg p-1 text-(--ink-soft) hover:bg-(--chip)">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                {others.length > 1 ? (
                    <div className="flex flex-wrap gap-2 border-b border-(--line) bg-(--chip)/40 px-5 py-2">
                        {others.map((item) => (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => onSwitch?.(item.id)}
                                className={`rounded-full border px-3 py-1 text-xs font-medium ${item.id === order.id ? "border-(--brand) bg-(--brand) text-white" : "border-(--line) bg-white text-(--ink)"}`}
                            >
                                {item.name}
                            </button>
                        ))}
                    </div>
                ) : null}

                <div className="overflow-y-auto px-5 py-4">
                    {error ? <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
                    {!data && !error ? <p className="py-8 text-center text-sm text-(--ink-soft)">{t("common.loading")}</p> : null}
                    {data ? (
                        <>
                            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
                                <Info label={t("common.customer")} value={data.customer} />
                                <Info label={t("docs.orderDate")} value={fmt.date(data.date)} />
                                <Info label={t("docs.validUntil")} value={data.validUntil ? fmt.date(data.validUntil) : ""} />
                                <Info label={t("docs.salesperson")} value={data.salesperson} />
                                <Info label={t("docs.salesTeam")} value={data.team} />
                                <Info label={t("docs.customerRef")} value={data.customerRef} />
                                <Info label={t("docs.paymentTerms")} value={data.paymentTerms} />
                                <Info label={t("docs.pricelist")} value={data.pricelist} />
                                <Info label={t("docs.company")} value={data.companyName} />
                            </dl>

                            <div className="mt-5 overflow-x-auto rounded-xl border border-(--line)">
                                <table className="min-w-full border-collapse text-start text-sm">
                                    <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                                        <tr>
                                            <th className="px-3 py-2 font-medium">{t("docs.lineProduct")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("docs.lineQty")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("docs.lineDelivered")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("docs.lineInvoiced")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("docs.lineUnitPrice")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("docs.lineDiscount")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("docs.lineSubtotal")}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.lines.length === 0 ? (
                                            <tr>
                                                <td colSpan={7} className="px-3 py-6 text-center text-(--ink-soft)">{t("docs.noLinesOrder")}</td>
                                            </tr>
                                        ) : null}
                                        {data.lines.map((line) =>
                                            line.kind !== "product" ? (
                                                <tr key={line.id} className="border-t border-(--line)/70 bg-(--chip)/40">
                                                    <td colSpan={7} className={`px-3 py-2 ${line.kind === "section" ? "font-semibold" : "italic text-(--ink-soft)"}`}>
                                                        {line.description}
                                                    </td>
                                                </tr>
                                            ) : (
                                                <tr key={line.id} className={`border-t border-(--line)/70 align-top`}>
                                                    <td className="px-3 py-2">
                                                        <p className="font-medium">{line.productName || line.description}</p>
                                                        {line.productName && line.description && line.description !== line.productName ? (
                                                            <p className="mt-0.5 whitespace-pre-line text-xs text-(--ink-soft)">{line.description.replace(line.productName, "").trim()}</p>
                                                        ) : null}
                                                        <LotChip name={line.lotName} year={line.lotYear} />
                                                        {line.route ? (
                                                            <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-(--chip) px-2 py-0.5 text-[11px] font-medium text-(--ink-soft)">
                                                                <Truck className="h-3 w-3" aria-hidden="true" />
                                                                {line.route}
                                                            </p>
                                                        ) : null}
                                                    </td>
                                                    <td className="px-3 py-2 text-end tabular-nums">
                                                        {fmt.formatNumber(line.quantity, { maximumFractionDigits: 2 })}
                                                    </td>
                                                    <td className="px-3 py-2 text-end tabular-nums">{line.delivered === null ? "-" : fmt.formatNumber(line.delivered, { maximumFractionDigits: 2 })}</td>
                                                    <td className="px-3 py-2 text-end tabular-nums">{line.invoiced === null ? "-" : fmt.formatNumber(line.invoiced, { maximumFractionDigits: 2 })}</td>
                                                    <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">
                                                        {fmt.amount(line.priceUnit, "")}
                                                    </td>
                                                    <td className="px-3 py-2 text-end tabular-nums">
                                                        {line.discount ? (
                                                            fmt.formatNumber(line.discount, { maximumFractionDigits: 2 })
                                                        ) : (
                                                            "-"
                                                        )}
                                                    </td>
                                                    <td className="whitespace-nowrap px-3 py-2 text-end font-medium tabular-nums">{fmt.amount(line.subtotal, "")}</td>
                                                </tr>
                                            )
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            <div className="mt-4 flex justify-end">
                                <dl className="w-full max-w-xs space-y-1 text-sm">
                                    <div className="flex justify-between gap-6">
                                        <dt className="text-(--ink-soft)">{t("docs.untaxed")}</dt>
                                        <dd className="tabular-nums">{fmt.amount(data.amountUntaxed, currency)}</dd>
                                    </div>
                                    <div className="flex justify-between gap-6">
                                        <dt className="text-(--ink-soft)">{t("docs.taxes")}</dt>
                                        <dd className="tabular-nums">{fmt.amount(data.amountTax, currency)}</dd>
                                    </div>
                                    <div className="flex justify-between gap-6 border-t border-(--line) pt-1.5 text-base font-semibold">
                                        <dt>{t("docs.colTotal")}</dt>
                                        <dd className="tabular-nums">{fmt.amount(data.amountTotal, currency)}</dd>
                                    </div>
                                </dl>
                            </div>

                            {data.note ? (
                                <div className="mt-4 rounded-xl bg-(--chip) px-3 py-2 text-sm">
                                    <span className="text-xs uppercase tracking-wide text-(--ink-soft)">{t("docs.termsNotes")}</span>
                                    <p className="mt-0.5 whitespace-pre-line">{data.note}</p>
                                </div>
                            ) : null}
                        </>
                    ) : null}
                </div>

                {(canConfirm || canEdit) && data && (isEditable || confirmError) ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--line) bg-(--chip)/40 px-5 py-3">
                        <p className={`text-sm ${confirmError || editError ? "text-red-600" : "text-(--ink-soft)"}`}>
                            {editError ?? confirmError ?? (data.locked ? t("docs.noteLocked") : isQuotation ? t("docs.noteQuotation") : t("docs.noteConfirmed"))}
                        </p>
                        {isEditable && !data.locked ? (
                            <div className="flex items-center gap-2">
                                {canEdit ? (
                                    <button type="button" onClick={() => void editInCart()} disabled={openingCart || confirming} className="inline-flex items-center gap-1.5 rounded-xl border border-(--line) bg-white px-4 py-2.5 text-sm font-medium text-(--ink) hover:bg-(--chip) disabled:cursor-not-allowed disabled:opacity-70">
                                        <Pencil className="h-4 w-4" aria-hidden="true" />
                                        {openingCart ? t("docs.opening") : t("docs.editInCart")}
                                    </button>
                                ) : null}
                                {canConfirm && isQuotation ? (
                                    <button type="button" onClick={() => void handleConfirm()} disabled={confirming || openingCart} className="rounded-xl bg-(--brand) px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70">
                                        {confirming ? t("docs.confirming") : t("docs.confirmOrder")}
                                    </button>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

export function InvoiceModal({ invoice, onClose, load = getMyInvoiceDetails }: { invoice: { id: number; name: string }; onClose: () => void; load?: (id: number) => Promise<{ invoice: MyInvoiceDetails }> }) {
    const fmt = useFmt();
    const { t } = fmt;
    const [data, setData] = useState<MyInvoiceDetails | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        load(invoice.id)
            .then((result) => {
                if (!cancelled) setData(result.invoice);
            })
            .catch((loadError) => {
                if (!cancelled) setError(loadError instanceof Error ? loadError.message : t("docs.invoiceLoadFailed"));
            });
        return () => {
            cancelled = true;
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [invoice.id]);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    const currency = data?.currencyCode ?? "";
    const paid = data ? data.paymentState === "Paid" || data.paymentState === "In payment" : false;
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
            <div role="dialog" aria-modal="true" aria-label={t("docs.invoiceAria", { name: invoice.name })} className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-(--line) bg-(--card) shadow-2xl">
                <div className="flex items-start justify-between gap-3 border-b border-(--line) px-5 py-4">
                    <div className="flex flex-wrap items-center gap-3">
                        <h2 className="font-display text-xl">{invoice.name}</h2>
                        {data?.isCredit ? <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">{t("docs.creditNote")}</span> : null}
                        {data ? (
                            <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${paid ? "bg-emerald-100 text-emerald-800" : data.paymentState === "Partially paid" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-700"}`}>
                                {translateState(data.paymentState || data.state, t)}
                            </span>
                        ) : null}
                    </div>
                    <button type="button" onClick={onClose} aria-label={t("common.close")} className="rounded-lg p-1 text-(--ink-soft) hover:bg-(--chip)">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <div className="overflow-y-auto px-5 py-4">
                    {error ? <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
                    {!data && !error ? <p className="py-8 text-center text-sm text-(--ink-soft)">{t("common.loading")}</p> : null}
                    {data ? (
                        <>
                            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
                                <Info label={t("common.customer")} value={data.customer} />
                                <Info label={t("docs.invoiceDate")} value={fmt.date(data.date)} />
                                <Info label={t("docs.dueDate")} value={fmt.date(data.dueDate)} />
                                <Info label={t("docs.salesperson")} value={data.salesperson} />
                                <Info label={t("docs.salesTeam")} value={data.team} />
                                <Info label={t("docs.reference")} value={data.reference} />
                                <Info label={t("docs.sourceDocument")} value={data.origin} />
                                <Info label={t("docs.paymentTerms")} value={data.paymentTerms} />
                                <Info label={t("docs.company")} value={data.companyName} />
                            </dl>

                            <div className="mt-5 overflow-x-auto rounded-xl border border-(--line)">
                                <table className="min-w-full border-collapse text-start text-sm">
                                    <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                                        <tr>
                                            <th className="px-3 py-2 font-medium">{t("docs.lineProduct")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("docs.lineQty")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("docs.lineUnitPrice")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("docs.lineDiscount")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("docs.lineSubtotal")}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.lines.length === 0 ? (
                                            <tr>
                                                <td colSpan={5} className="px-3 py-6 text-center text-(--ink-soft)">{t("docs.noLinesInvoice")}</td>
                                            </tr>
                                        ) : null}
                                        {data.lines.map((line) =>
                                            line.kind !== "product" ? (
                                                <tr key={line.id} className="border-t border-(--line)/70 bg-(--chip)/40">
                                                    <td colSpan={5} className={`px-3 py-2 ${line.kind === "section" ? "font-semibold" : "italic text-(--ink-soft)"}`}>
                                                        {line.description}
                                                    </td>
                                                </tr>
                                            ) : (
                                                <tr key={line.id} className="border-t border-(--line)/70 align-top">
                                                    <td className="px-3 py-2">
                                                        <p className="font-medium">{line.productName || line.description}</p>
                                                        {line.productName && line.description && line.description !== line.productName ? (
                                                            <p className="mt-0.5 whitespace-pre-line text-xs text-(--ink-soft)">{line.description.replace(line.productName, "").trim()}</p>
                                                        ) : null}
                                                        <LotChip name={line.lotName} year={line.lotYear} />
                                                    </td>
                                                    <td className="px-3 py-2 text-end tabular-nums">{fmt.formatNumber(line.quantity, { maximumFractionDigits: 2 })}</td>
                                                    <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">{fmt.amount(line.priceUnit, "")}</td>
                                                    <td className="px-3 py-2 text-end tabular-nums">{line.discount ? fmt.formatNumber(line.discount, { maximumFractionDigits: 2 }) : "-"}</td>
                                                    <td className="whitespace-nowrap px-3 py-2 text-end font-medium tabular-nums">{fmt.amount(line.subtotal, "")}</td>
                                                </tr>
                                            )
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            <div className="mt-4 flex justify-end">
                                <dl className="w-full max-w-xs space-y-1 text-sm">
                                    <div className="flex justify-between gap-6">
                                        <dt className="text-(--ink-soft)">{t("docs.untaxed")}</dt>
                                        <dd className="tabular-nums">{fmt.amount(data.amountUntaxed, currency)}</dd>
                                    </div>
                                    <div className="flex justify-between gap-6">
                                        <dt className="text-(--ink-soft)">{t("docs.taxes")}</dt>
                                        <dd className="tabular-nums">{fmt.amount(data.amountTax, currency)}</dd>
                                    </div>
                                    <div className="flex justify-between gap-6 border-t border-(--line) pt-1.5 text-base font-semibold">
                                        <dt>{t("docs.colTotal")}</dt>
                                        <dd className="tabular-nums">{fmt.amount(data.amountTotal, currency)}</dd>
                                    </div>
                                    <div className={`flex justify-between gap-6 font-medium ${data.amountResidual > 0 ? "text-red-700" : "text-emerald-700"}`}>
                                        <dt>{t("docs.amountDue")}</dt>
                                        <dd className="tabular-nums">{fmt.amount(data.amountResidual, currency)}</dd>
                                    </div>
                                </dl>
                            </div>

                            {data.note ? (
                                <div className="mt-4 rounded-xl bg-(--chip) px-3 py-2 text-sm">
                                    <span className="text-xs uppercase tracking-wide text-(--ink-soft)">{t("docs.termsNotes")}</span>
                                    <p className="mt-0.5 whitespace-pre-line">{data.note}</p>
                                </div>
                            ) : null}
                        </>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
