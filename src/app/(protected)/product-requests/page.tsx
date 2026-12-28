"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import {
    CheckCircle2,
    ClipboardList,
    Eye,
    FileSpreadsheet,
    FileText,
    PackageSearch,
    ShoppingCart,
    Plus,
    Search,
    Trash2,
    X,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";
import {
    createProductRequest,
    deleteProductRequest,
    getProductBrands,
    listProductRequests,
    ProductRequest,
    ProductRequestType,
    setProductRequestSeen,
    type SalesStockRow,
} from "@/lib/client-odoo";
import { SalesStockBrowser } from "@/components/sales-stock-browser";
import { PriceListRequest } from "@/components/price-list-request";
import { MyDocuments } from "@/components/my-documents";

type ReferenceProduct = { id: number; name: string; brandName: string };

const REQUEST_TYPE_OPTIONS: Array<{ value: ProductRequestType; label: MessageKey; hint: MessageKey }> = [
    { value: "missing_size", label: "fastOrders.typeSize", hint: "fastOrders.typeSizeHint" },
    { value: "missing_pattern", label: "fastOrders.typePattern", hint: "fastOrders.typePatternHint" },
    { value: "more_quantity", label: "fastOrders.typeQuantity", hint: "fastOrders.typeQuantityHint" },
    { value: "new_product", label: "fastOrders.typeNew", hint: "fastOrders.typeNewHint" },
];

const REQUEST_TYPE_LABELS: Record<ProductRequestType, MessageKey> = {
    new_product: "fastOrders.labelNew",
    missing_size: "fastOrders.labelMissingSize",
    missing_pattern: "fastOrders.labelMissingPattern",
    more_quantity: "fastOrders.labelMoreQuantity",
};

const REQUEST_TYPE_STYLES: Record<ProductRequestType, string> = {
    new_product: "bg-[rgba(229,26,39,0.12)] text-(--brand)",
    missing_size: "bg-amber-100 text-amber-800",
    missing_pattern: "bg-[rgba(109,40,217,0.1)] text-purple-700",
    more_quantity: "bg-sky-100 text-sky-800",
};

// The auto-drafted starting point for Notes, rebuilt from whatever's filled
// in above it (request type, brand, size, pattern, reference product). The
// user is expected to keep typing from here — see `notesTouched` below.
function composeAutoNotes(input: {
    requestType: ProductRequestType;
    brand: string;
    size: string;
    pattern: string;
    quantity: string;
    referenceProduct: ReferenceProduct | null;
    searchQuery: string;
}): string {
    const parts: string[] = [];
    if (input.referenceProduct) {
        parts.push(`Reference: ${input.referenceProduct.name}`);
    }
    if (input.requestType === "missing_size") {
        parts.push(`Missing size${input.brand ? ` for ${input.brand}` : ""}: ${input.size || "?"}`);
    } else if (input.requestType === "missing_pattern") {
        parts.push(`Missing pattern${input.brand ? ` for ${input.brand}` : ""}: ${input.pattern || "?"}`);
    } else if (input.requestType === "more_quantity") {
        parts.push(`Need ${input.quantity ? `${input.quantity} more` : "more stock"}${!input.referenceProduct && input.searchQuery ? ` of ${input.searchQuery}` : ""}`);
    } else {
        const bits = [input.brand, input.size, input.pattern].filter(Boolean);
        if (bits.length > 0) {
            parts.push(`New product: ${bits.join(" ")}`);
        } else if (input.searchQuery) {
            parts.push(`Looking for: ${input.searchQuery}`);
        }
    }
    return parts.join(". ");
}

export default function ProductRequestsPage() {
    const { user, role } = useAuth();
    const { t, formatDateTime } = useI18n();
    const isAdmin = role === "admin";

    const [activeTab, setActiveTab] = useState<"search" | "requests" | "pricelist" | "orders" | "invoices">("search");
    // Set when jumping from a sales order to its invoices, so My Invoices opens filtered by that order number.
    const [invoiceSearch, setInvoiceSearch] = useState("");

    // --- Search state ---
    const [query, setQuery] = useState("");

    // --- Request panel state ---
    const [panelOpen, setPanelOpen] = useState(false);
    const firstFieldRef = useRef<HTMLInputElement>(null);
    const [requestType, setRequestType] = useState<ProductRequestType>("new_product");
    const [brand, setBrand] = useState("");
    const [size, setSize] = useState("");
    const [pattern, setPattern] = useState("");
    const [quantity, setQuantity] = useState("");
    const [notes, setNotes] = useState("");
    const [referenceProduct, setReferenceProduct] = useState<ReferenceProduct | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [submitSuccess, setSubmitSuccess] = useState(false);

    // Existing brands, offered as autocomplete suggestions on the Brand
    // field so requesters can pick from what's already in the catalogue
    // instead of retyping/misspelling a brand that already exists.
    const [brands, setBrands] = useState<Array<{ id: number; name: string }>>([]);
    useEffect(() => {
        getProductBrands()
            .then((data) => setBrands(data.brands))
            .catch(() => setBrands([]));
    }, []);

    // --- Requests list state ---
    const [requests, setRequests] = useState<ProductRequest[]>([]);
    const [requestsLoading, setRequestsLoading] = useState(false);
    const [requestsError, setRequestsError] = useState<string | null>(null);
    const [requestsLoaded, setRequestsLoaded] = useState(false);
    const [rowActionError, setRowActionError] = useState<string | null>(null);
    const [pendingRowId, setPendingRowId] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

    function loadMyRequests() {
        setRequestsLoading(true);
        setRequestsError(null);
        listProductRequests()
            .then((data) => {
                setRequests(data.requests);
                setRequestsLoaded(true);
            })
            .catch((error) => {
                setRequestsError(error instanceof Error ? error.message : t("fastOrders.loadFailed"));
            })
            .finally(() => setRequestsLoading(false));
    }

    // Esc closes the request window; the first empty field is focused when it opens.
    useEffect(() => {
        if (!panelOpen) return;
        function onKey(event: KeyboardEvent) {
            if (event.key === "Escape") setPanelOpen(false);
        }
        window.addEventListener("keydown", onKey);
        const timer = window.setTimeout(() => firstFieldRef.current?.focus(), 60);
        return () => {
            window.removeEventListener("keydown", onKey);
            window.clearTimeout(timer);
        };
    }, [panelOpen]);

    useEffect(() => {
        if (activeTab === "requests" && !requestsLoaded && user) {
            loadMyRequests();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, user]);

    function openRequestPanel(type?: ProductRequestType) {
        if (type) {
            setRequestType(type);
        }
        setSubmitSuccess(false);
        setSubmitError(null);
        setPanelOpen(true);
    }

    // The fast path: click "Request" on a card that's close to what's
    // needed. Brand comes straight from the product, the product itself
    // becomes the Reference (so the admin sees exactly what it should look
    // like), and the only thing left to type is the one field that's
    // actually missing — usually just Size.
    function openRequestPanelFromRow(product: SalesStockRow) {
        setRequestType("missing_size");
        setBrand(product.brand && product.brand !== "No Brand" ? product.brand : "");
        setPattern("");
        setSize("");
        setQuantity("");
        setNotes("");
        setReferenceProduct({ id: product.productId, name: product.productName, brandName: product.brand });
        setSubmitSuccess(false);
        setSubmitError(null);
        setPanelOpen(true);
    }

    function clearReference() {
        setReferenceProduct(null);
    }

    function resetForm() {
        setRequestType("new_product");
        setBrand("");
        setSize("");
        setPattern("");
        setQuantity("");
        setNotes("");
        setReferenceProduct(null);
    }

    async function handleSubmitRequest(event: FormEvent) {
        event.preventDefault();

        setSubmitting(true);
        setSubmitError(null);

        try {
            await createProductRequest({
                requestType,
                brand: brand.trim(),
                size: size.trim(),
                pattern: pattern.trim(),
                // The structured fields travel on their own; when no note is typed, a one-line summary is saved.
                notes: notes.trim() || composeAutoNotes({ requestType, brand, size, pattern, quantity, referenceProduct, searchQuery: query }),
                searchQuery: query.trim(),
                referenceProductId: referenceProduct?.id ?? null,
                referenceProductName: referenceProduct?.name ?? "",
            });
            setSubmitSuccess(true);
            resetForm();
            window.setTimeout(() => setPanelOpen(false), 1400);
            setRequestsLoaded(false);
            if (activeTab === "requests") {
                loadMyRequests();
            }
        } catch (error) {
            setSubmitError(error instanceof Error ? error.message : t("fastOrders.saveFailed"));
        } finally {
            setSubmitting(false);
        }
    }

    async function toggleSeen(item: ProductRequest) {
        setRowActionError(null);
        setPendingRowId(item.id);
        try {
            const data = await setProductRequestSeen(item.id, !item.seen);
            setRequests((current) => current.map((row) => (row.id === item.id ? data.request : row)));
        } catch (error) {
            setRowActionError(error instanceof Error ? error.message : t("fastOrders.updateFailed"));
        } finally {
            setPendingRowId(null);
        }
    }

    async function handleDelete(item: ProductRequest) {
        setRowActionError(null);
        setPendingRowId(item.id);
        try {
            await deleteProductRequest(item.id);
            setRequests((current) => current.filter((row) => row.id !== item.id));
        } catch (error) {
            setRowActionError(error instanceof Error ? error.message : t("fastOrders.deleteFailed"));
        } finally {
            setPendingRowId(null);
            setConfirmDeleteId(null);
        }
    }

    // Only ask for what the chosen kind of request needs.
    const hasReference = referenceProduct !== null;
    const showBrand = !hasReference || requestType === "new_product";
    const showSize = requestType === "missing_size" || requestType === "new_product";
    const showPattern = requestType === "missing_pattern" || requestType === "new_product";
    const showQuantity = requestType === "more_quantity";

    return (
        <section>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("fastOrders.title")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("fastOrders.intro")}
                    </p>
                </div>
                <PackageSearch className="h-8 w-8 text-(--brand)" aria-hidden="true" />
            </div>

            <div className="mt-6 flex gap-2 overflow-x-auto border-b border-(--line)">
                <button
                    type="button"
                    onClick={() => setActiveTab("search")}
                    className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                        activeTab === "search"
                            ? "border-(--brand) text-(--brand)"
                            : "border-transparent text-(--ink-soft) hover:text-(--ink)"
                    }`}
                >
                    <Search className="h-4 w-4" aria-hidden="true" />
                    {t("fastOrders.tabSearch")}
                </button>
                <button
                    type="button"
                    onClick={() => setActiveTab("orders")}
                    className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                        activeTab === "orders"
                            ? "border-(--brand) text-(--brand)"
                            : "border-transparent text-(--ink-soft) hover:text-(--ink)"
                    }`}
                >
                    <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                    {t("fastOrders.tabOrders")}
                </button>
                <button
                    type="button"
                    onClick={() => {
                        setInvoiceSearch("");
                        setActiveTab("invoices");
                    }}
                    className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                        activeTab === "invoices"
                            ? "border-(--brand) text-(--brand)"
                            : "border-transparent text-(--ink-soft) hover:text-(--ink)"
                    }`}
                >
                    <FileText className="h-4 w-4" aria-hidden="true" />
                    {t("fastOrders.tabInvoices")}
                </button>
                <button
                    type="button"
                    onClick={() => setActiveTab("requests")}
                    className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                        activeTab === "requests"
                            ? "border-(--brand) text-(--brand)"
                            : "border-transparent text-(--ink-soft) hover:text-(--ink)"
                    }`}
                >
                    <ClipboardList className="h-4 w-4" aria-hidden="true" />
                    {t("fastOrders.tabRequests")}
                </button>
                <button
                    type="button"
                    onClick={() => setActiveTab("pricelist")}
                    className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                        activeTab === "pricelist"
                            ? "border-(--brand) text-(--brand)"
                            : "border-transparent text-(--ink-soft) hover:text-(--ink)"
                    }`}
                >
                    <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                    {t("fastOrders.tabPriceList")}
                </button>
            </div>

            {activeTab === "search" ? (
                <div className="mt-6 space-y-4">
                    <SalesStockBrowser
                        query={query}
                        onQueryChange={setQuery}
                        onRequest={openRequestPanel}
                        onRequestFromRow={openRequestPanelFromRow}
                    />
                </div>
            ) : activeTab === "orders" || activeTab === "invoices" ? (
                <MyDocuments
                    key={`${activeTab}:${invoiceSearch}`}
                    kind={activeTab}
                    initialSearch={activeTab === "invoices" ? invoiceSearch : ""}
                    onShowInvoices={(orderName) => {
                        setInvoiceSearch(orderName);
                        setActiveTab("invoices");
                    }}
                />
            ) : activeTab === "pricelist" ? (
                <div className="mt-6">
                    <PriceListRequest />
                </div>
            ) : (
                <div className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <h2 className="font-display text-xl">{isAdmin ? t("fastOrders.allRequests") : t("fastOrders.myRequests")}</h2>
                            <p className="mt-1 text-sm text-(--ink-soft)">
                                {isAdmin ? t("fastOrders.allRequestsHint") : t("fastOrders.myRequestsHint")}
                            </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => openRequestPanel()}
                                className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink) hover:bg-(--chip)"
                            >
                                <Plus className="h-4 w-4" aria-hidden="true" />
                                {t("fastOrders.newRequest")}
                            </button>
                        </div>
                    </div>

                    {requestsError ? <p className="mt-4 text-sm text-red-600">{requestsError}</p> : null}
                    {rowActionError ? <p className="mt-4 text-sm text-red-600">{rowActionError}</p> : null}

                    {requestsLoading ? (
                        <p className="mt-4 text-sm text-(--ink-soft)">{t("common.loading")}</p>
                    ) : requests.length === 0 ? (
                        <p className="mt-4 text-sm text-(--ink-soft)">
                            {isAdmin ? t("fastOrders.emptyAll") : t("fastOrders.emptyMine")}
                        </p>
                    ) : (
                        <div className="mt-4 overflow-x-auto rounded-xl border border-(--line)">
                            <table className="min-w-full border-collapse text-start text-sm">
                                <thead className="bg-(--chip) text-(--ink-soft)">
                                    <tr>
                                        <th className="border border-(--line) px-4 py-3 font-medium">{t("common.date")}</th>
                                        <th className="border border-(--line) px-4 py-3 font-medium">{t("fastOrders.colType")}</th>
                                        <th className="border border-(--line) px-4 py-3 font-medium">{t("fastOrders.colBrand")}</th>
                                        <th className="border border-(--line) px-4 py-3 font-medium">{t("fastOrders.colSize")}</th>
                                        <th className="border border-(--line) px-4 py-3 font-medium">{t("fastOrders.colPattern")}</th>
                                        <th className="border border-(--line) px-4 py-3 font-medium">{t("fastOrders.colReference")}</th>
                                        <th className="border border-(--line) px-4 py-3 font-medium">{t("fastOrders.colNotes")}</th>
                                        {isAdmin ? (
                                            <th className="border border-(--line) px-4 py-3 font-medium">{t("fastOrders.colRequestedBy")}</th>
                                        ) : null}
                                        <th className="border border-(--line) px-4 py-3 font-medium">{t("common.status")}</th>
                                        {isAdmin ? (
                                            <th className="border border-(--line) px-4 py-3 font-medium" />
                                        ) : null}
                                    </tr>
                                </thead>
                                <tbody>
                                    {requests.map((item) => (
                                        <tr
                                            key={item.id}
                                            className={item.seen ? "bg-[rgba(74,184,72,0.08)]" : undefined}
                                        >
                                            <td className="border border-(--line) px-4 py-3 text-(--ink-soft)">
                                                {formatDateTime(item.createdAt)}
                                            </td>
                                            <td className="border border-(--line) px-4 py-3">
                                                <span
                                                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${REQUEST_TYPE_STYLES[item.requestType]}`}
                                                >
                                                    {t(REQUEST_TYPE_LABELS[item.requestType])}
                                                </span>
                                            </td>
                                            <td className="border border-(--line) px-4 py-3">{item.brand || "-"}</td>
                                            <td className="border border-(--line) px-4 py-3">{item.size || "-"}</td>
                                            <td className="border border-(--line) px-4 py-3">{item.pattern || "-"}</td>
                                            <td className="border border-(--line) px-4 py-3 text-(--ink-soft)">
                                                {item.referenceProductName || "-"}
                                            </td>
                                            <td className="border border-(--line) px-4 py-3 text-(--ink-soft)">
                                                {item.notes || "-"}
                                            </td>
                                            {isAdmin ? (
                                                <td className="border border-(--line) px-4 py-3 text-(--ink-soft)">
                                                    {item.requestedByEmail || "-"}
                                                </td>
                                            ) : null}
                                            <td className="border border-(--line) px-4 py-3">
                                                {isAdmin ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleSeen(item)}
                                                        disabled={pendingRowId === item.id}
                                                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                                                            item.seen
                                                                ? "bg-(--accent) text-white"
                                                                : "bg-(--chip) text-(--ink-soft) hover:bg-[rgba(74,184,72,0.15)]"
                                                        }`}
                                                        title={item.seen ? t("fastOrders.seenBy", { name: item.seenByEmail || t("fastOrders.adminFallback") }) : t("fastOrders.markSeen")}
                                                    >
                                                        <Eye className="h-3 w-3" aria-hidden="true" />
                                                        {item.seen ? t("fastOrders.seen") : t("fastOrders.new")}
                                                    </button>
                                                ) : (
                                                    <span
                                                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                                                            item.seen
                                                                ? "bg-(--accent) text-white"
                                                                : "bg-(--chip) text-(--ink-soft)"
                                                        }`}
                                                    >
                                                        {item.seen ? t("fastOrders.seen") : t("fastOrders.new")}
                                                    </span>
                                                )}
                                            </td>
                                            {isAdmin ? (
                                                <td className="border border-(--line) px-4 py-3">
                                                    {confirmDeleteId === item.id ? (
                                                        <div className="flex items-center gap-1.5 whitespace-nowrap">
                                                            <span className="text-xs text-(--ink-soft)">{t("fastOrders.deleteQuestion")}</span>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDelete(item)}
                                                                disabled={pendingRowId === item.id}
                                                                className="rounded-lg bg-red-600 px-2 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                                                            >
                                                                {pendingRowId === item.id ? "…" : t("common.yes")}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => setConfirmDeleteId(null)}
                                                                disabled={pendingRowId === item.id}
                                                                className="rounded-lg border border-(--line) px-2 py-1 text-xs font-medium text-(--ink-soft) disabled:cursor-not-allowed disabled:opacity-60"
                                                            >
                                                                {t("common.no")}
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => setConfirmDeleteId(item.id)}
                                                            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-(--ink-soft) hover:bg-red-50 hover:text-red-600"
                                                            aria-label={t("fastOrders.deleteRequest")}
                                                            title={t("fastOrders.deleteRequest")}
                                                        >
                                                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                                                        </button>
                                                    )}
                                                </td>
                                            ) : null}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            )}

            {panelOpen ? (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px] animate-[dash-fade_0.2s_ease-out_both]"
                    onClick={() => setPanelOpen(false)}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={t("fastOrders.requestAProduct")}
                        className="w-full max-w-md rounded-2xl border border-(--line) bg-(--card) shadow-2xl animate-[dash-rise_0.25s_ease-out_both]"
                        onClick={(event) => event.stopPropagation()}
                    >
                        {submitSuccess ? (
                            <div className="px-6 py-10 text-center">
                                <CheckCircle2 className="mx-auto h-10 w-10 text-(--accent)" aria-hidden="true" />
                                <p className="mt-3 font-display text-xl">{t("fastOrders.requestSent")}</p>
                                <p className="mt-1 text-sm text-(--ink-soft)">{t("fastOrders.willLookInto")}</p>
                            </div>
                        ) : (
                            <form onSubmit={handleSubmitRequest}>
                                <div className="flex items-center justify-between gap-3 px-6 pt-5">
                                    <h2 className="font-display text-xl">{t("fastOrders.requestTitle")}</h2>
                                    <button
                                        type="button"
                                        onClick={() => setPanelOpen(false)}
                                        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-(--ink-soft) hover:bg-(--chip)"
                                        aria-label={t("common.close")}
                                    >
                                        <X className="h-4 w-4" aria-hidden="true" />
                                    </button>
                                </div>

                                <div className="space-y-4 px-6 pb-2 pt-3">
                                    {referenceProduct ? (
                                        <div className="flex items-center gap-2 rounded-xl bg-(--chip) px-3 py-2 text-sm">
                                            <span className="min-w-0 flex-1 truncate font-medium" title={referenceProduct.name}>
                                                {referenceProduct.name}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={clearReference}
                                                className="shrink-0 rounded-full p-1 text-(--ink-soft) hover:bg-white hover:text-(--ink)"
                                                aria-label={t("fastOrders.removeReference")}
                                                title={t("fastOrders.removeReference")}
                                            >
                                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                                            </button>
                                        </div>
                                    ) : null}

                                    <div className="grid grid-cols-4 gap-1 rounded-xl bg-(--chip) p-1" role="tablist" aria-label={t("fastOrders.whatDoYouNeed")}>
                                        {REQUEST_TYPE_OPTIONS.map((option) => (
                                            <button
                                                key={option.value}
                                                type="button"
                                                role="tab"
                                                aria-selected={requestType === option.value}
                                                title={t(option.hint)}
                                                onClick={() => setRequestType(option.value)}
                                                className={`rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                                                    requestType === option.value ? "bg-white text-(--brand) shadow-sm" : "text-(--ink-soft) hover:text-(--ink)"
                                                }`}
                                            >
                                                {t(option.label)}
                                            </button>
                                        ))}
                                    </div>

                                    {showBrand ? (
                                        <label className="block">
                                            <span className="mb-1 block text-xs font-medium text-(--ink-soft)">{t("fastOrders.colBrand")}</span>
                                            <input
                                                ref={firstFieldRef}
                                                value={brand}
                                                onChange={(event) => setBrand(event.target.value)}
                                                placeholder="Michelin"
                                                list="product-request-brand-options"
                                                className="w-full rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                                            />
                                            <datalist id="product-request-brand-options">
                                                {brands.map((option) => (
                                                    <option key={option.id} value={option.name} />
                                                ))}
                                            </datalist>
                                        </label>
                                    ) : null}
                                    {showSize || showPattern ? (
                                        <div className={`grid gap-3 ${showSize && showPattern ? "grid-cols-2" : ""}`}>
                                            {showSize ? (
                                                <label className="block">
                                                    <span className="mb-1 block text-xs font-medium text-(--ink-soft)">{t("fastOrders.colSize")}</span>
                                                    <input
                                                        ref={showBrand ? undefined : firstFieldRef}
                                                        value={size}
                                                        onChange={(event) => setSize(event.target.value)}
                                                        placeholder="265/65R17"
                                                        className="w-full rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                                                    />
                                                </label>
                                            ) : null}
                                            {showPattern ? (
                                                <label className="block">
                                                    <span className="mb-1 block text-xs font-medium text-(--ink-soft)">{t("fastOrders.colPattern")}</span>
                                                    <input
                                                        ref={showBrand || showSize ? undefined : firstFieldRef}
                                                        value={pattern}
                                                        onChange={(event) => setPattern(event.target.value)}
                                                        placeholder="Primacy 4"
                                                        className="w-full rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                                                    />
                                                </label>
                                            ) : null}
                                        </div>
                                    ) : null}
                                    {showQuantity ? (
                                        <label className="block">
                                            <span className="mb-1 block text-xs font-medium text-(--ink-soft)">{t("fastOrders.howMany")}</span>
                                            <input
                                                ref={showBrand ? undefined : firstFieldRef}
                                                value={quantity}
                                                onChange={(event) => setQuantity(event.target.value.replace(/[^\d]/g, ""))}
                                                inputMode="numeric"
                                                placeholder="40"
                                                className="w-full rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                                            />
                                        </label>
                                    ) : null}

                                    <label className="block">
                                        <span className="mb-1 block text-xs font-medium text-(--ink-soft)">{t("fastOrders.noteOptional")}</span>
                                        <textarea
                                            value={notes}
                                            onChange={(event) => setNotes(event.target.value)}
                                            rows={2}
                                            placeholder={t("fastOrders.notePlaceholder")}
                                            className="w-full resize-none rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                                        />
                                    </label>

                                    {submitError ? <p className="text-sm text-red-600">{submitError}</p> : null}
                                </div>

                                <div className="flex items-center justify-end gap-2 px-6 pb-5 pt-3">
                                    <button
                                        type="button"
                                        onClick={() => setPanelOpen(false)}
                                        className="rounded-xl px-4 py-2 text-sm font-medium text-(--ink-soft) hover:bg-(--chip)"
                                    >
                                        {t("common.cancel")}
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={submitting}
                                        className="rounded-xl bg-(--brand) px-5 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                                    >
                                        {submitting ? t("fastOrders.sending") : t("fastOrders.sendRequest")}
                                    </button>
                                </div>
                            </form>
                        )}
                    </div>
                </div>
            ) : null}
        </section>
    );
}
