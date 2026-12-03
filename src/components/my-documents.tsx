"use client";

import { useEffect, useState } from "react";
import { Lock, LockOpen, Search, X } from "lucide-react";
import { confirmMyOrder, getMyDocuments, getMyInvoiceDetails, getMyOrderDetails, updateMyQuotationLines, type MyDocumentRow, type MyInvoiceDetails, type MyOrderDetails } from "@/lib/client-odoo";

const PAGE_SIZE = 30;

type StatusFilter = "all" | "quotation" | "confirmed" | "cancelled";

const STATUS_FILTERS: Array<{ key: StatusFilter; label: string }> = [
    { key: "quotation", label: "Quotations" },
    { key: "confirmed", label: "Confirmed orders" },
    { key: "cancelled", label: "Cancelled" },
    { key: "all", label: "All" },
];

// Colour per Odoo state: quotations amber/blue, confirmed green, locked slate, cancelled red.
const STATE_STYLES: Record<string, { badge: string; bar: string }> = {
    draft: { badge: "bg-amber-100 text-amber-800", bar: "border-l-amber-400" },
    sent: { badge: "bg-sky-100 text-sky-800", bar: "border-l-sky-400" },
    sale: { badge: "bg-emerald-100 text-emerald-800", bar: "border-l-emerald-500" },
    done: { badge: "bg-slate-200 text-slate-700", bar: "border-l-slate-400" },
    cancel: { badge: "bg-red-100 text-red-700", bar: "border-l-red-400" },
    posted: { badge: "bg-(--chip) text-(--ink)", bar: "border-l-transparent" },
};

function formatDate(value: string) {
    if (!value) return "-";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "-" : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function formatAmount(value: number, currency: string) {
    return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ""}`;
}

/** The signed-in user's own sales orders or invoices, as a searchable, paged list. */
export function MyDocuments({ kind }: { kind: "orders" | "quotations" | "invoices" }) {
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [status, setStatus] = useState<StatusFilter>(kind === "invoices" ? "all" : "quotation");
    const [openOrder, setOpenOrder] = useState<{ id: number; name: string } | null>(null);
    const [openInvoice, setOpenInvoice] = useState<{ id: number; name: string } | null>(null);
    const [rows, setRows] = useState<MyDocumentRow[]>([]);
    const [totalCount, setTotalCount] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const isOrders = kind !== "invoices";
    const noun = kind === "quotations" ? "quotation" : kind === "orders" ? "order" : "invoice";

    useEffect(() => {
        let stale = false;
        const timer = window.setTimeout(() => {
            setLoading(true);
            setError(null);
            getMyDocuments({ kind, status, search: search.trim(), limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
                .then((data) => {
                    if (stale) return;
                    setRows(data.rows);
                    setTotalCount(data.totalCount);
                })
                .catch((loadError) => {
                    if (!stale) setError(loadError instanceof Error ? loadError.message : "Failed to load.");
                })
                .finally(() => {
                    if (!stale) setLoading(false);
                });
        }, search ? 250 : 0);
        return () => {
            stale = true;
            window.clearTimeout(timer);
        };
    }, [kind, status, search, page]);

    const pageCount = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

    return (
        <div className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="font-display text-xl">{isOrders ? "My Sales Orders" : "My Invoices"}</h2>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {isOrders ? "Your quotations and sales orders, newest first. Colours show the status." : "Posted invoices and credit notes where you are the salesperson, newest first."}
                    </p>
                </div>
                <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                    <input
                        value={search}
                        onChange={(event) => {
                            setSearch(event.target.value);
                            setPage(1);
                        }}
                        placeholder={`${noun[0].toUpperCase()}${noun.slice(1)} number or customer`}
                        className="w-64 rounded-xl border border-(--line) bg-white py-2 pl-9 pr-3 text-sm"
                    />
                </div>
            </div>

            {isOrders ? (
                <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Status">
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
                            {item.label}
                        </button>
                    ))}
                </div>
            ) : null}

            {error ? <p className="mt-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

            <div className={`mt-4 overflow-x-auto rounded-xl border border-(--line) transition-opacity ${loading ? "opacity-60" : ""}`}>
                <table className="min-w-full border-collapse text-left text-sm">
                    <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                        <tr>
                            <th className="px-3 py-2.5 font-medium">{noun[0].toUpperCase() + noun.slice(1)}</th>
                            <th className="px-3 py-2.5 font-medium">Customer</th>
                            <th className="px-3 py-2.5 font-medium">Date</th>
                            {isOrders ? null : <th className="px-3 py-2.5 font-medium">Due</th>}
                            <th className="px-3 py-2.5 font-medium">Status</th>
                            <th className="px-3 py-2.5 text-right font-medium">Total</th>
                            {isOrders ? null : <th className="px-3 py-2.5 text-right font-medium">Due amount</th>}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => (
                            <tr key={row.id} className={`border-t border-l-4 border-(--line)/70 ${(STATE_STYLES[row.stateCode] ?? STATE_STYLES.posted).bar}`}>
                                <td className="whitespace-nowrap px-3 py-2.5 font-semibold">
                                    <button
                                        type="button"
                                        onClick={() => (isOrders ? setOpenOrder({ id: row.id, name: row.name }) : setOpenInvoice({ id: row.id, name: row.name }))}
                                        className="text-(--brand) underline-offset-2 hover:underline"
                                        title="Open the details"
                                    >
                                        {row.name}
                                    </button>
                                    {row.isCredit ? <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">Credit note</span> : null}
                                </td>
                                <td className="px-3 py-2.5">{row.customer || "-"}</td>
                                <td className="whitespace-nowrap px-3 py-2.5">{formatDate(row.date)}</td>
                                {isOrders ? null : <td className="whitespace-nowrap px-3 py-2.5">{formatDate(row.dueDate)}</td>}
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
                                        {isOrders ? row.state : row.paymentState || row.state}
                                    </span>
                                    {isOrders && row.stateCode !== "cancel" ? (
                                        row.locked ? (
                                            <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700" title="This order is locked">
                                                <Lock className="h-3 w-3" aria-hidden="true" />
                                                Locked
                                            </span>
                                        ) : (
                                            <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-xs font-medium text-(--ink-soft) ring-1 ring-inset ring-(--line)" title="This order is not locked">
                                                <LockOpen className="h-3 w-3" aria-hidden="true" />
                                                Unlocked
                                            </span>
                                        )
                                    ) : null}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{formatAmount(row.amountTotal, row.currencyCode)}</td>
                                {isOrders ? null : (
                                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{formatAmount(row.amountResidual ?? 0, row.currencyCode)}</td>
                                )}
                            </tr>
                        ))}
                        {!loading && rows.length === 0 ? (
                            <tr>
                                <td colSpan={isOrders ? 5 : 7} className="px-3 py-8 text-center text-(--ink-soft)">
                                    {search ? "Nothing matches your search." : `You have no ${noun}s yet.`}
                                </td>
                            </tr>
                        ) : null}
                    </tbody>
                </table>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-(--ink-soft)">
                <span>{totalCount.toLocaleString("en-US")} {noun}{totalCount === 1 ? "" : "s"}</span>
                {pageCount > 1 ? (
                    <div className="flex items-center gap-2">
                        <button type="button" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)} className="rounded-lg border border-(--line) bg-white px-2.5 py-1.5 font-medium text-(--ink) disabled:opacity-40">
                            Prev
                        </button>
                        <span>Page {page} of {pageCount}</span>
                        <button type="button" disabled={page >= pageCount || loading} onClick={() => setPage(page + 1)} className="rounded-lg border border-(--line) bg-white px-2.5 py-1.5 font-medium text-(--ink) disabled:opacity-40">
                            Next
                        </button>
                    </div>
                ) : null}
            </div>
            {openOrder ? <OrderModal order={openOrder} canConfirm canEdit onClose={() => setOpenOrder(null)} /> : null}
            {openInvoice ? <InvoiceModal invoice={openInvoice} onClose={() => setOpenInvoice(null)} /> : null}
        </div>
    );
}

function money(value: number, currency: string) {
    return formatAmount(value, currency);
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
    canConfirm = false,
    canEdit = false,
    others = [],
    onSwitch,
}: {
    order: { id: number; name: string };
    onClose: () => void;
    /** Shows a Confirm button while the order is still a quotation. */
    canConfirm?: boolean;
    /** Lets the user change quantity / unit price / discount of an unlocked quotation's lines. */
    canEdit?: boolean;
    /** Other orders that were created together, shown as tabs. */
    others?: Array<{ id: number; name: string }>;
    onSwitch?: (id: number) => void;
}) {
    const [editing, setEditing] = useState(false);
    const [saving, setSaving] = useState(false);
    const [editError, setEditError] = useState<string | null>(null);
    const [drafts, setDrafts] = useState<Record<number, { qty: string; price: string; disc: string; remove: boolean }>>({});
    const [confirming, setConfirming] = useState(false);
    const [confirmError, setConfirmError] = useState<string | null>(null);
    const [data, setData] = useState<MyOrderDetails | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        getMyOrderDetails(order.id)
            .then((result) => {
                if (!cancelled) setData(result.order);
            })
            .catch((loadError) => {
                if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Failed to load the order.");
            });
        return () => {
            cancelled = true;
        };
    }, [order.id]);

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
            setConfirmError(confirmFailure instanceof Error ? confirmFailure.message : "Failed to confirm the order.");
        } finally {
            setConfirming(false);
        }
    }
    function startEditing() {
        if (!data) return;
        setEditError(null);
        setDrafts(
            Object.fromEntries(
                data.lines
                    .filter((line) => line.kind === "product")
                    .map((line) => [line.id, { qty: String(line.quantity), price: String(line.priceUnit), disc: String(line.discount || 0), remove: false }])
            )
        );
        setEditing(true);
    }

    async function saveEdits() {
        if (!data) return;
        const edits = data.lines
            .filter((line) => line.kind === "product")
            .flatMap((line) => {
                const draft = drafts[line.id];
                if (!draft) return [];
                if (draft.remove) return [{ lineId: line.id, remove: true }];
                const qty = Number(draft.qty);
                const price = Number(draft.price);
                const disc = Number(draft.disc || 0);
                const change: { lineId: number; quantity?: number; priceUnit?: number; discount?: number } = { lineId: line.id };
                if (qty !== line.quantity) change.quantity = qty;
                if (price !== line.priceUnit) change.priceUnit = price;
                if (disc !== (line.discount || 0)) change.discount = disc;
                return Object.keys(change).length > 1 ? [change] : [];
            });
        if (edits.length === 0) {
            setEditing(false);
            return;
        }
        setSaving(true);
        setEditError(null);
        try {
            const result = await updateMyQuotationLines(order.id, edits);
            setData(result.order);
            setEditing(false);
        } catch (saveFailure) {
            setEditError(saveFailure instanceof Error ? saveFailure.message : "Failed to save the changes.");
        } finally {
            setSaving(false);
        }
    }

    const setDraft = (lineId: number, patch: Partial<{ qty: string; price: string; disc: string; remove: boolean }>) =>
        setDrafts((current) => ({ ...current, [lineId]: { ...current[lineId], ...patch } }));

    const isQuotation = data ? data.stateCode === "draft" || data.stateCode === "sent" : false;

    const currency = data?.currencyCode ?? "";
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
            <div role="dialog" aria-modal="true" aria-label={`Order ${order.name}`} className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-(--line) bg-(--card) shadow-2xl">
                <div className="flex items-start justify-between gap-3 border-b border-(--line) px-5 py-4">
                    <div className="flex flex-wrap items-center gap-3">
                        <h2 className="font-display text-xl">{order.name}</h2>
                        {data ? (
                            <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${(STATE_STYLES[data.stateCode] ?? STATE_STYLES.posted).badge}`}>{data.state}</span>
                        ) : null}
                        {data && data.stateCode !== "cancel" ? (
                            data.locked ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                                    <Lock className="h-3 w-3" aria-hidden="true" />
                                    Locked
                                </span>
                            ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-(--ink-soft) ring-1 ring-inset ring-(--line)">
                                    <LockOpen className="h-3 w-3" aria-hidden="true" />
                                    Unlocked
                                </span>
                            )
                        ) : null}
                    </div>
                    <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-(--ink-soft) hover:bg-(--chip)">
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
                    {!data && !error ? <p className="py-8 text-center text-sm text-(--ink-soft)">Loading...</p> : null}
                    {data ? (
                        <>
                            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
                                <Info label="Customer" value={data.customer} />
                                <Info label="Order date" value={formatDate(data.date)} />
                                <Info label="Valid until" value={data.validUntil ? formatDate(data.validUntil) : ""} />
                                <Info label="Salesperson" value={data.salesperson} />
                                <Info label="Sales team" value={data.team} />
                                <Info label="Customer reference" value={data.customerRef} />
                                <Info label="Payment terms" value={data.paymentTerms} />
                                <Info label="Pricelist" value={data.pricelist} />
                                <Info label="Company" value={data.companyName} />
                            </dl>

                            <div className="mt-5 overflow-x-auto rounded-xl border border-(--line)">
                                <table className="min-w-full border-collapse text-left text-sm">
                                    <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                                        <tr>
                                            <th className="px-3 py-2 font-medium">Product</th>
                                            <th className="px-3 py-2 text-right font-medium">Qty</th>
                                            <th className="px-3 py-2 text-right font-medium">Delivered</th>
                                            <th className="px-3 py-2 text-right font-medium">Invoiced</th>
                                            <th className="px-3 py-2 text-right font-medium">Unit price</th>
                                            <th className="px-3 py-2 text-right font-medium">Disc. %</th>
                                            <th className="px-3 py-2 text-right font-medium">Subtotal</th>
                                            {editing ? <th className="px-3 py-2" /> : null}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.lines.length === 0 ? (
                                            <tr>
                                                <td colSpan={7} className="px-3 py-6 text-center text-(--ink-soft)">This order has no lines.</td>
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
                                                <tr key={line.id} className={`border-t border-(--line)/70 align-top ${editing && drafts[line.id]?.remove ? "bg-red-50 opacity-60" : ""}`}>
                                                    <td className="px-3 py-2">
                                                        <p className="font-medium">{line.productName || line.description}</p>
                                                        {line.productName && line.description && line.description !== line.productName ? (
                                                            <p className="mt-0.5 whitespace-pre-line text-xs text-(--ink-soft)">{line.description.replace(line.productName, "").trim()}</p>
                                                        ) : null}
                                                    </td>
                                                    <td className="px-3 py-2 text-right tabular-nums">
                                                        {editing && drafts[line.id] ? (
                                                            <input type="number" min={1} step="any" value={drafts[line.id].qty} onChange={(event) => setDraft(line.id, { qty: event.target.value })} className="w-20 rounded-lg border border-(--line) px-2 py-1 text-right" aria-label="Quantity" />
                                                        ) : (
                                                            line.quantity.toLocaleString("en-US", { maximumFractionDigits: 2 })
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-2 text-right tabular-nums">{line.delivered === null ? "-" : line.delivered.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                                                    <td className="px-3 py-2 text-right tabular-nums">{line.invoiced === null ? "-" : line.invoiced.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                                                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                                        {editing && drafts[line.id] ? (
                                                            <input type="number" min={0} step="any" value={drafts[line.id].price} onChange={(event) => setDraft(line.id, { price: event.target.value })} className="w-24 rounded-lg border border-(--line) px-2 py-1 text-right" aria-label="Unit price" />
                                                        ) : (
                                                            money(line.priceUnit, "")
                                                        )}
                                                    </td>
                                                    <td className="px-3 py-2 text-right tabular-nums">
                                                        {editing && drafts[line.id] ? (
                                                            <input type="number" min={0} max={100} step="any" value={drafts[line.id].disc} onChange={(event) => setDraft(line.id, { disc: event.target.value })} className="w-16 rounded-lg border border-(--line) px-2 py-1 text-right" aria-label="Discount percent" />
                                                        ) : line.discount ? (
                                                            line.discount.toLocaleString("en-US", { maximumFractionDigits: 2 })
                                                        ) : (
                                                            "-"
                                                        )}
                                                    </td>
                                                    <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">{money(line.subtotal, "")}</td>
                                                    {editing ? (
                                                        <td className="px-3 py-2 text-right">
                                                            <button type="button" onClick={() => setDraft(line.id, { remove: !drafts[line.id]?.remove })} className="text-xs font-medium text-red-600 hover:underline">
                                                                {drafts[line.id]?.remove ? "Undo" : "Remove"}
                                                            </button>
                                                        </td>
                                                    ) : null}
                                                </tr>
                                            )
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            <div className="mt-4 flex justify-end">
                                <dl className="w-full max-w-xs space-y-1 text-sm">
                                    <div className="flex justify-between gap-6">
                                        <dt className="text-(--ink-soft)">Untaxed amount</dt>
                                        <dd className="tabular-nums">{money(data.amountUntaxed, currency)}</dd>
                                    </div>
                                    <div className="flex justify-between gap-6">
                                        <dt className="text-(--ink-soft)">Taxes</dt>
                                        <dd className="tabular-nums">{money(data.amountTax, currency)}</dd>
                                    </div>
                                    <div className="flex justify-between gap-6 border-t border-(--line) pt-1.5 text-base font-semibold">
                                        <dt>Total</dt>
                                        <dd className="tabular-nums">{money(data.amountTotal, currency)}</dd>
                                    </div>
                                </dl>
                            </div>

                            {data.note ? (
                                <div className="mt-4 rounded-xl bg-(--chip) px-3 py-2 text-sm">
                                    <span className="text-xs uppercase tracking-wide text-(--ink-soft)">Terms and notes</span>
                                    <p className="mt-0.5 whitespace-pre-line">{data.note}</p>
                                </div>
                            ) : null}
                        </>
                    ) : null}
                </div>

                {(canConfirm || canEdit) && data && (isQuotation || confirmError) ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--line) bg-(--chip)/40 px-5 py-3">
                        <p className={`text-sm ${confirmError || editError ? "text-red-600" : "text-(--ink-soft)"}`}>
                            {editing
                                ? editError ?? "Editing quotation lines. Prices and discounts are saved to Odoo."
                                : confirmError ?? (data.locked ? "This quotation is locked, so it can't be edited or confirmed." : "This is still a quotation. Confirm it to turn it into a sales order.")}
                        </p>
                        {isQuotation && !data.locked ? (
                            <div className="flex items-center gap-2">
                                {editing ? (
                                    <>
                                        <button type="button" onClick={() => setEditing(false)} disabled={saving} className="rounded-xl border border-(--line) bg-white px-4 py-2.5 text-sm font-medium text-(--ink-soft)">
                                            Cancel
                                        </button>
                                        <button type="button" onClick={() => void saveEdits()} disabled={saving} className="rounded-xl bg-(--brand) px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70">
                                            {saving ? "Saving..." : "Save changes"}
                                        </button>
                                    </>
                                ) : (
                                    <>
                                        {canEdit ? (
                                            <button type="button" onClick={startEditing} className="rounded-xl border border-(--line) bg-white px-4 py-2.5 text-sm font-medium text-(--ink) hover:bg-(--chip)">
                                                Edit lines
                                            </button>
                                        ) : null}
                                        {canConfirm ? (
                                            <button type="button" onClick={() => void handleConfirm()} disabled={confirming} className="rounded-xl bg-(--brand) px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70">
                                                {confirming ? "Confirming..." : "Confirm Sales Order"}
                                            </button>
                                        ) : null}
                                    </>
                                )}
                            </div>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

export function InvoiceModal({ invoice, onClose, load = getMyInvoiceDetails }: { invoice: { id: number; name: string }; onClose: () => void; load?: (id: number) => Promise<{ invoice: MyInvoiceDetails }> }) {
    const [data, setData] = useState<MyInvoiceDetails | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        load(invoice.id)
            .then((result) => {
                if (!cancelled) setData(result.invoice);
            })
            .catch((loadError) => {
                if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Failed to load the invoice.");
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
            <div role="dialog" aria-modal="true" aria-label={`Invoice ${invoice.name}`} className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-(--line) bg-(--card) shadow-2xl">
                <div className="flex items-start justify-between gap-3 border-b border-(--line) px-5 py-4">
                    <div className="flex flex-wrap items-center gap-3">
                        <h2 className="font-display text-xl">{invoice.name}</h2>
                        {data?.isCredit ? <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">Credit note</span> : null}
                        {data ? (
                            <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${paid ? "bg-emerald-100 text-emerald-800" : data.paymentState === "Partially paid" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-700"}`}>
                                {data.paymentState || data.state}
                            </span>
                        ) : null}
                    </div>
                    <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-(--ink-soft) hover:bg-(--chip)">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <div className="overflow-y-auto px-5 py-4">
                    {error ? <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
                    {!data && !error ? <p className="py-8 text-center text-sm text-(--ink-soft)">Loading...</p> : null}
                    {data ? (
                        <>
                            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
                                <Info label="Customer" value={data.customer} />
                                <Info label="Invoice date" value={formatDate(data.date)} />
                                <Info label="Due date" value={formatDate(data.dueDate)} />
                                <Info label="Salesperson" value={data.salesperson} />
                                <Info label="Sales team" value={data.team} />
                                <Info label="Reference" value={data.reference} />
                                <Info label="Source document" value={data.origin} />
                                <Info label="Payment terms" value={data.paymentTerms} />
                                <Info label="Company" value={data.companyName} />
                            </dl>

                            <div className="mt-5 overflow-x-auto rounded-xl border border-(--line)">
                                <table className="min-w-full border-collapse text-left text-sm">
                                    <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                                        <tr>
                                            <th className="px-3 py-2 font-medium">Product</th>
                                            <th className="px-3 py-2 text-right font-medium">Qty</th>
                                            <th className="px-3 py-2 text-right font-medium">Unit price</th>
                                            <th className="px-3 py-2 text-right font-medium">Disc. %</th>
                                            <th className="px-3 py-2 text-right font-medium">Subtotal</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.lines.length === 0 ? (
                                            <tr>
                                                <td colSpan={5} className="px-3 py-6 text-center text-(--ink-soft)">This invoice has no lines.</td>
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
                                                    </td>
                                                    <td className="px-3 py-2 text-right tabular-nums">{line.quantity.toLocaleString("en-US", { maximumFractionDigits: 2 })}</td>
                                                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(line.priceUnit, "")}</td>
                                                    <td className="px-3 py-2 text-right tabular-nums">{line.discount ? line.discount.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "-"}</td>
                                                    <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">{money(line.subtotal, "")}</td>
                                                </tr>
                                            )
                                        )}
                                    </tbody>
                                </table>
                            </div>

                            <div className="mt-4 flex justify-end">
                                <dl className="w-full max-w-xs space-y-1 text-sm">
                                    <div className="flex justify-between gap-6">
                                        <dt className="text-(--ink-soft)">Untaxed amount</dt>
                                        <dd className="tabular-nums">{money(data.amountUntaxed, currency)}</dd>
                                    </div>
                                    <div className="flex justify-between gap-6">
                                        <dt className="text-(--ink-soft)">Taxes</dt>
                                        <dd className="tabular-nums">{money(data.amountTax, currency)}</dd>
                                    </div>
                                    <div className="flex justify-between gap-6 border-t border-(--line) pt-1.5 text-base font-semibold">
                                        <dt>Total</dt>
                                        <dd className="tabular-nums">{money(data.amountTotal, currency)}</dd>
                                    </div>
                                    <div className={`flex justify-between gap-6 font-medium ${data.amountResidual > 0 ? "text-red-700" : "text-emerald-700"}`}>
                                        <dt>Amount due</dt>
                                        <dd className="tabular-nums">{money(data.amountResidual, currency)}</dd>
                                    </div>
                                </dl>
                            </div>

                            {data.note ? (
                                <div className="mt-4 rounded-xl bg-(--chip) px-3 py-2 text-sm">
                                    <span className="text-xs uppercase tracking-wide text-(--ink-soft)">Terms and notes</span>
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
