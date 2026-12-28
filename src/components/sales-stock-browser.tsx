"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
    CheckCircle2,
    ChevronDown,
    ChevronsDownUp,
    ChevronsUpDown,
    Copy,
    Download,
    LayoutGrid,
    List,
    MessageSquarePlus,
    History,
    Loader2,
    Minus,
    Check,
    Package,
    Pencil,
    AlarmClock,
    Timer,
    Plus,
    Search,
    SlidersHorizontal,
    ShoppingCart,
    Trash2,
    X,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
    createSalesQuotation,
    saveQuotationFromCart,
    getCustomers,
    getLotNames,
    getPatternImages,
    getProductBrands,
    getProductCategories,
    getProductOrigins,
    getRimDiameters,
    getTirePatterns,
    searchSalesStock,
    type SalesStockFilters,
    type ProductRequestType,
    type SalesStockRow,
    type MyProductHistoryRow,
    getMyProductHistory,
    getProductIncoming,
    type ProductIncomingShipment,
} from "@/lib/client-odoo";
import { Select2, type Select2Option } from "@/components/select2";
import { OrderModal } from "@/components/my-documents";
import { useI18n } from "@/lib/i18n/provider";
import { fmtDate, fmtNumber } from "@/lib/i18n/format";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { CART_HANDOFF_EVENT, CART_HANDOFF_KEY, type CartHandoff } from "@/lib/cart-handoff";

const MIN_SEARCH_QUERY_LENGTH = 2;
/** 0 = show every matching line on one page (capped at ALL_LIMIT). */
const PAGE_SIZES = [20, 30, 50, 100, 0];
const ALL_LIMIT = 2000;
/** Rows fetched first so the list appears quickly; the remainder (up to ALL_LIMIT) loads right after. */
const FIRST_BATCH = 200;
const DEFAULT_PAGE_SIZE = 30;
const PAGE_SIZE_STORAGE_KEY = "fast-orders:page-size";
const CART_STORAGE_KEY = "odoopp:salesCart"; // the old single cart, moved into cart 1 on first load
const CARTS_STORAGE_KEY = "odoopp:salesCarts:v2";
const VIEW_STORAGE_KEY = "odoopp:salesView:v2";

type CartLine = {
    quantId: number;
    productId: number;
    productName: string;
    lotName: string;
    location: string;
    companyId: number | null;
    companyName: string;
    availableQty: number;
    retailPrice: number | null;
    qty: number;
    /** Unit price typed in the cart; empty = use the customer's pricelist price from Odoo. */
    priceUnit?: number | null;
    /** Set on a line that is already on the quotation being edited. */
    orderLineId?: number;
};

/** One of the user's carts. It is shown as its customer's name once one is chosen, otherwise as its number. */
type Cart = {
    id: string;
    num: number;
    customerId: string;
    customerName: string;
    /** Odoo's invoicing type for the order; carts saved before this existed have none. */
    invoicingType?: "" | "cash" | "credit";
    /** Set when the cart holds an existing quotation being edited: saving updates it instead of creating a new one. */
    editOrderId?: number;
    editOrderName?: string;
    lines: CartLine[];
};

const cartLabel = (cart: Cart) => cart.editOrderName || cart.customerName.trim() || String(cart.num);
const newCartId = () => `cart-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
/** The smallest cart number not used yet (1, 2, 3...). */
function nextCartNum(carts: Cart[]) {
    const used = new Set(carts.map((cart) => cart.num));
    let num = 1;
    while (used.has(num)) num += 1;
    return num;
}
const emptyCart = (carts: Cart[]): Cart => ({ id: newCartId(), num: nextCartNum(carts), customerId: "", customerName: "", invoicingType: "", lines: [] });

type ViewMode = "cards" | "list";
type GroupBy = "location" | "category" | "product" | "lot" | "company" | "brand";

const GROUP_BY_OPTIONS: Array<{ value: GroupBy; label: MessageKey }> = [
    { value: "location", label: "stock.location" },
    { value: "category", label: "stock.category" },
    { value: "product", label: "stock.product" },
    { value: "lot", label: "stock.lot" },
    { value: "company", label: "stock.company" },
    { value: "brand", label: "stock.brand" },
];

/** Pattern picture that only asks for its data once it scrolls near the screen. */
function LazyPatternImage({ patternId, src, box, alt, onVisible }: { patternId: number | null; src: string; box: string; alt: string; onVisible: (id: number) => void }) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const node = ref.current;
        if (!node || patternId === null || src) return;
        if (typeof IntersectionObserver === "undefined") {
            onVisible(patternId);
            return;
        }
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    onVisible(patternId);
                    observer.disconnect();
                }
            },
            { rootMargin: "300px" }
        );
        observer.observe(node);
        return () => observer.disconnect();
    }, [patternId, src, onVisible]);
    if (!src) {
        return (
            <div ref={ref} className={`${box} flex shrink-0 items-center justify-center rounded-lg bg-(--chip) text-(--ink-soft)`}>
                <Package className="h-5 w-5" aria-hidden="true" />
            </div>
        );
    }
    return (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={alt} loading="lazy" decoding="async" className={`${box} shrink-0 rounded-lg bg-white object-contain`} />
    );
}

/** The text the copy button puts on the clipboard: the product name with its lot year, e.g. "215/55R17 FORTUNE FSR602 94 V Thailand (2026)". */
function copyLabelOf(row: SalesStockRow) {
    const base = (row.copyName || [row.productName, row.country].filter(Boolean).join(" ")).trim();
    if (!row.lotYear) return base;
    const lot = `(${row.lotYear})`;
    // The Odoo "copy name" may not carry the lot year, so always make sure it is there.
    if (base.includes(lot)) return base;
    return `${base} ${lot}`;
}

/** The product's pattern picture, full size, with a Download button. */
function ProductImageModal({ row, src, onClose }: { row: SalesStockRow; src: string; onClose: () => void }) {
    const { t } = useI18n();
    const label = copyLabelOf(row);

    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") onClose();
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [onClose]);

    function download() {
        const fileName = `${label.replace(/[\\/:*?"<>|]+/g, "-").trim() || "product"}.png`;
        const link = document.createElement("a");
        link.href = src;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
    }

    return (
        <div role="dialog" aria-modal="true" aria-label={t("stock.productImage")} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
            <div className="flex max-h-[90vh] w-full max-w-md flex-col rounded-2xl border border-(--line) bg-(--card) shadow-xl" onClick={(event) => event.stopPropagation()}>
                <div className="flex items-start justify-between gap-3 border-b border-(--line) p-4">
                    <h2 className="min-w-0 font-display text-base leading-snug">{label}</h2>
                    <button type="button" onClick={onClose} aria-label={t("common.close")} className="shrink-0 rounded-lg p-1.5 text-(--ink-soft) hover:bg-(--chip)">
                        <X className="h-5 w-5" />
                    </button>
                </div>
                <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-white p-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt={row.pattern ? t("stock.patternAlt", { pattern: row.pattern }) : row.productName} className="max-h-[60vh] w-full object-contain" />
                </div>
                <div className="flex gap-2 border-t border-(--line) p-4">
                    <button type="button" onClick={download} className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-(--brand) px-3 py-2 text-sm font-semibold text-white">
                        <Download className="h-4 w-4" aria-hidden="true" />
                        {t("common.download")}
                    </button>
                </div>
            </div>
        </div>
    );
}

function groupLabelOf(row: SalesStockRow, groupBy: GroupBy, notSet: string) {
    const value =
        groupBy === "location" ? row.location
        : groupBy === "category" ? row.categoryName
        : groupBy === "product" ? row.productName
        : groupBy === "lot" ? row.lotName
        : groupBy === "company" ? row.companyName
        : row.brand;
    return value.trim() || notSet;
}

type SmartFilterValues = {
    category: string;
    brand: string;
    rim: string;
    lot: string;
    origin: string;
    pattern: string;
};

const EMPTY_SMART_FILTERS: SmartFilterValues = { category: "", brand: "", rim: "", lot: "", origin: "", pattern: "" };

type SmartOptions = Record<keyof SmartFilterValues, Select2Option[]>;

const SMART_FIELDS: Array<{ key: keyof SmartFilterValues; label: MessageKey }> = [
    { key: "category", label: "stock.category" },
    { key: "brand", label: "stock.brand" },
    { key: "rim", label: "stock.rimSize" },
    { key: "lot", label: "stock.lot" },
    { key: "origin", label: "stock.origin" },
    { key: "pattern", label: "stock.pattern" },
];

function readStorage<T>(key: string, fallback: T): T {
    try {
        const raw = window.localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
        return fallback;
    }
}

function writeStorage(key: string, value: unknown) {
    try {
        window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // Storage can be unavailable (private window) — the cart just won't persist.
    }
}

function formatQty(value: number | null) {
    return value === null ? "-" : fmtNumber(value, { maximumFractionDigits: 2 });
}

function formatMoney(value: number | null) {
    return value === null ? "-" : fmtNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const HISTORY_STATE_LABEL: Record<string, string> = { draft: "Quotation", sent: "Quotation", sale: "Confirmed", done: "Done" };

/** True when the expected arrival date is before today. */
function isEtaPassed(date: string) {
    if (!date) return false;
    const parsed = new Date(date.includes("T") ? date : `${date.replace(" ", "T")}Z`);
    if (Number.isNaN(parsed.getTime())) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()) < today;
}

/** True on phone-width screens (false while rendering on the server). */
function useIsMobile() {
    return useSyncExternalStore(
        (listener) => {
            const media = window.matchMedia("(max-width: 767px)");
            media.addEventListener("change", listener);
            return () => media.removeEventListener("change", listener);
        },
        () => window.matchMedia("(max-width: 767px)").matches,
        () => false
    );
}

function formatEta(date: string, notSet: string) {
    if (!date) return notSet;
    const parsed = new Date(date.includes("T") ? date : `${date.replace(" ", "T")}Z`);
    return Number.isNaN(parsed.getTime()) ? date : fmtDate(parsed);
}

/** The open purchase shipments behind a product's Incoming quantity, with the expected arrival of each. */
function IncomingShipmentsModal({ row, onClose }: { row: SalesStockRow; onClose: () => void }) {
    const { t, tn } = useI18n();
    const [shipments, setShipments] = useState<ProductIncomingShipment[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        getProductIncoming(row.productId)
            .then((data) => {
                if (!cancelled) setShipments(data.shipments);
            })
            .catch((err) => {
                if (!cancelled) setError(err instanceof Error ? err.message : t("stock.shipmentsFailed"));
            });
        return () => {
            cancelled = true;
        };
    }, [row.productId, t]);

    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") onClose();
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [onClose]);

    const totalOpen = (shipments ?? []).reduce((sum, item) => sum + item.openQty, 0);
    const nextEta = (shipments ?? []).find((item) => item.expectedDate)?.expectedDate ?? "";

    return (
        <div role="dialog" aria-modal="true" aria-label={t("stock.incomingShipments")} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
            <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border border-(--line) bg-(--card) shadow-xl" onClick={(event) => event.stopPropagation()}>
                <div className="flex items-start justify-between gap-4 border-b border-(--line) p-5">
                    <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-xs text-(--ink-soft)">
                            <Timer className="h-3.5 w-3.5" aria-hidden="true" /> {t("stock.incomingShipments")}
                        </p>
                        <h2 className="truncate font-display text-xl">{row.productName}</h2>
                        {shipments && shipments.length > 0 ? (
                            <p className="mt-1 text-sm text-(--ink-soft)">
                                {t("stock.shipmentsSummary", { qty: tn("stock.pcs", totalOpen), eta: formatEta(nextEta, t("stock.notSet")) })}
                            </p>
                        ) : null}
                    </div>
                    <button type="button" onClick={onClose} aria-label={t("common.close")} className="rounded-lg p-1.5 text-(--ink-soft) hover:bg-(--chip)">
                        <X className="h-5 w-5" />
                    </button>
                </div>
                <div className="overflow-auto p-5">
                    {error ? (
                        <p className="text-sm text-red-600">{error}</p>
                    ) : shipments === null ? (
                        <p className="flex items-center gap-2 text-sm text-(--ink-soft)">
                            <Loader2 className="h-4 w-4 animate-spin" /> {t("stock.loadingShipments")}
                        </p>
                    ) : shipments.length === 0 ? (
                        <p className="py-8 text-center text-sm text-(--ink-soft)">{t("stock.noShipments")}</p>
                    ) : (
                        <table className="min-w-full text-sm">
                            <thead className="bg-(--chip) text-start text-xs text-(--ink-soft)">
                                <tr>
                                    <th className="px-3 py-2 font-medium">{t("stock.colShipment")}</th>
                                    <th className="px-3 py-2 text-end font-medium">{t("stock.colQtyOnWay")}</th>
                                    <th className="px-3 py-2 text-end font-medium">{t("stock.colOrdered")}</th>
                                    <th className="px-3 py-2 text-end font-medium">{t("stock.colReceived")}</th>
                                    <th className="px-3 py-2 font-medium">{t("stock.colEstArrival")}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-(--line)">
                                {shipments.map((item) => (
                                    <tr key={item.orderId}>
                                        <td className="px-3 py-2">
                                            <p className="font-medium">{item.orderName}</p>
                                        </td>
                                        <td className="px-3 py-2 text-end font-semibold tabular-nums">{formatQty(item.openQty)}</td>
                                        <td className="px-3 py-2 text-end tabular-nums text-(--ink-soft)">{formatQty(item.orderedQty)}</td>
                                        <td className="px-3 py-2 text-end tabular-nums text-(--ink-soft)">{formatQty(item.receivedQty)}</td>
                                        <td className="whitespace-nowrap px-3 py-2">
                                            {isEtaPassed(item.expectedDate) && !item.arrived ? (
                                                <span className="inline-flex items-center gap-1.5 font-semibold text-red-600" title={t("stock.etaPassed")}>
                                                    <AlarmClock className="h-4 w-4" aria-hidden="true" />
                                                    {formatEta(item.expectedDate, t("stock.notSet"))}
                                                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">{t("stock.delayed")}</span>
                                                </span>
                                            ) : (
                                                <>
                                                    {formatEta(item.expectedDate, t("stock.notSet"))}
                                                    {item.arrived ? <span className="ms-1.5 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">{t("stock.arrived")}</span> : null}
                                                </>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>
        </div>
    );
}

/** Everything the signed-in user has sold of one product, in a popup. */
function ProductHistoryModal({ row, onClose }: { row: SalesStockRow; onClose: () => void }) {
    const { t, tn } = useI18n();
    const [rows, setRows] = useState<MyProductHistoryRow[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        getMyProductHistory(row.productId)
            .then((data) => {
                if (!cancelled) setRows(data.rows);
            })
            .catch((err) => {
                if (!cancelled) setError(err instanceof Error ? err.message : t("stock.historyFailed"));
            });
        return () => {
            cancelled = true;
        };
    }, [row.productId, t]);

    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") onClose();
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [onClose]);

    const totalQty = (rows ?? []).reduce((sum, item) => sum + item.quantity, 0);

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={t("stock.orderHistory")}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={onClose}
        >
            <div className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-2xl border border-(--line) bg-(--card) shadow-xl" onClick={(event) => event.stopPropagation()}>
                <div className="flex items-start justify-between gap-4 border-b border-(--line) p-5">
                    <div className="min-w-0">
                        <p className="text-xs text-(--ink-soft)">{t("stock.yourSales")}</p>
                        <h2 className="truncate font-display text-xl">{row.productName}</h2>
                        {rows ? (
                            <p className="mt-1 text-sm text-(--ink-soft)">
                                {t("stock.historySummary", { lines: tn("stock.lines", rows.length), qty: tn("stock.pcs", totalQty) })}
                            </p>
                        ) : null}
                    </div>
                    <button type="button" onClick={onClose} aria-label={t("common.close")} className="rounded-lg p-1.5 text-(--ink-soft) hover:bg-(--chip)">
                        <X className="h-5 w-5" />
                    </button>
                </div>
                <div className="overflow-auto p-5">
                    {error ? (
                        <p className="text-sm text-red-600">{error}</p>
                    ) : rows === null ? (
                        <p className="flex items-center gap-2 text-sm text-(--ink-soft)">
                            <Loader2 className="h-4 w-4 animate-spin" /> {t("stock.loadingHistory")}
                        </p>
                    ) : rows.length === 0 ? (
                        <p className="py-8 text-center text-sm text-(--ink-soft)">{t("stock.noHistory")}</p>
                    ) : (
                        <table className="min-w-full text-sm">
                            <thead className="sticky top-0 bg-(--chip) text-start text-xs text-(--ink-soft)">
                                <tr>
                                    <th className="px-3 py-2 font-medium">{t("common.date")}</th>
                                    <th className="px-3 py-2 font-medium">{t("stock.colOrder")}</th>
                                    <th className="px-3 py-2 font-medium">{t("common.customer")}</th>
                                    <th className="px-3 py-2 text-end font-medium">{t("docs.lineQty")}</th>
                                    <th className="px-3 py-2 text-end font-medium">{t("docs.lineUnitPrice")}</th>
                                    <th className="px-3 py-2 text-end font-medium">{t("stock.colDiscount")}</th>
                                    <th className="px-3 py-2 text-end font-medium">{t("docs.colTotal")}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-(--line)">
                                {rows.map((item, index) => (
                                    <tr key={`${item.orderId}-${index}`}>
                                        <td className="px-3 py-2 whitespace-nowrap">{item.date ? fmtDate(new Date(item.date.includes("T") ? item.date : `${item.date.replace(" ", "T")}Z`)) : "-"}</td>
                                        <td className="px-3 py-2 whitespace-nowrap">
                                            {item.orderName}
                                            {HISTORY_STATE_LABEL[item.state] === "Quotation" ? (
                                                <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-[13px] text-amber-800">{t("state.quotation")}</span>
                                            ) : null}
                                        </td>
                                        <td className="px-3 py-2">{item.customerName || "-"}</td>
                                        <td className="px-3 py-2 text-end">{fmtNumber(item.quantity)}</td>
                                        <td className="px-3 py-2 text-end whitespace-nowrap">{item.currency} {formatMoney(item.unitPrice)}</td>
                                        <td className="px-3 py-2 text-end">{item.discount > 0 ? `${item.discount}%` : "-"}</td>
                                        <td className="px-3 py-2 text-end font-medium whitespace-nowrap">{item.currency} {formatMoney(item.subtotal)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>
        </div>
    );
}

type SearchAnswer = Awaited<ReturnType<typeof searchSalesStock>>;
/** Recent searches of this visit (cleared on reload, so stock changes show up after a refresh). */
const searchCache = new Map<string, SearchAnswer>();

const PLACEHOLDER_EXAMPLES = [
    "265/65R17 Michelin",
    "Pilot Sport 4 225/45R17",
    "Bridgestone 205/55R16",
    "Hankook LT 245/75R16",
];

/** Types example searches into the empty search box, then erases them and moves on to the next. */
function TypingPlaceholder() {
    const { t } = useI18n();
    const examples = useMemo(() => [...PLACEHOLDER_EXAMPLES, t("stock.skuOrLot")], [t]);
    const [text, setText] = useState("");

    useEffect(() => {
        let index = 0;
        let length = 0;
        let deleting = false;
        let timer = 0;

        const tick = () => {
            const phrase = examples[index];
            length += deleting ? -1 : 1;
            setText(phrase.slice(0, length));

            let delay = deleting ? 28 : 65;
            if (!deleting && length === phrase.length) {
                deleting = true;
                delay = 1400;
            } else if (deleting && length === 0) {
                deleting = false;
                index = (index + 1) % examples.length;
                delay = 350;
            }
            timer = window.setTimeout(tick, delay);
        };

        timer = window.setTimeout(tick, 400);
        return () => window.clearTimeout(timer);
    }, [examples]);

    return (
        <span className="pointer-events-none absolute start-10 end-3 top-1/2 -translate-y-1/2 truncate text-(--ink-soft) opacity-70" aria-hidden="true">
            {t("stock.searchHint", { example: "" })}<bdi>{text}</bdi>
            <span className="ms-px inline-block h-4 w-px translate-y-0.5 animate-pulse bg-(--ink-soft)" />
        </span>
    );
}

export function SalesStockBrowser({
    query,
    onQueryChange,
    onRequest,
    onRequestFromRow,
}: {
    query: string;
    onQueryChange: (value: string) => void;
    onRequest: (type?: ProductRequestType) => void;
    onRequestFromRow: (row: SalesStockRow) => void;
}) {
    const { role, user } = useAuth();
    const { t, tn, dir } = useI18n();
    const uid = user?.uid ?? "";
    const searchInputRef = useRef<HTMLInputElement>(null);
    const [historyRow, setHistoryRow] = useState<SalesStockRow | null>(null);
    const [imageRow, setImageRow] = useState<SalesStockRow | null>(null);
    const [incomingRow, setIncomingRow] = useState<SalesStockRow | null>(null);
    const isMobile = useIsMobile();
    // The cart line whose unit price is being typed; the price field stays tucked away until the small pencil is used.
    const [priceEditId, setPriceEditId] = useState<number | null>(null);
    const [priceDraft, setPriceDraft] = useState("");
    const groupMenuRef = useRef<HTMLDetailsElement>(null);

    // The Group by menu closes when you click anywhere else (or press Escape).
    useEffect(() => {
        function closeMenu(event: Event) {
            const menu = groupMenuRef.current;
            if (!menu?.open) return;
            if (event.type === "keydown" && (event as KeyboardEvent).key !== "Escape") return;
            if (event.type === "mousedown" && menu.contains(event.target as Node)) return;
            menu.open = false;
        }
        document.addEventListener("mousedown", closeMenu);
        document.addEventListener("keydown", closeMenu);
        return () => {
            document.removeEventListener("mousedown", closeMenu);
            document.removeEventListener("keydown", closeMenu);
        };
    }, []);

    // Typing anywhere outside an input jumps to the product search; the keystroke lands in it.
    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return;
            // A space on a focused button/link should still activate it.
            if (event.key === " " && target && target !== document.body) return;
            // Leave open dialogs/panels alone.
            if (document.querySelector("[role='dialog'], [aria-modal='true']")) return;
            searchInputRef.current?.focus();
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, []);
    // Same rule as the sales targets page: salespeople don't see cost/margin data.
    const showCosts = role !== "salesperson";

    const [view, setView] = useState<ViewMode>("list");
    const [allRows, setAllRows] = useState<SalesStockRow[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [totalCount, setTotalCount] = useState(0);
    const [loadingMore, setLoadingMore] = useState(false);
    const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
    // Sections are built from the rows in hand, so a grouped search loads every matching line at once; otherwise a group would be cut in half by a page boundary.
    const [groupBy, setGroupBy] = useState<GroupBy[]>([]);
    // "Save as default" remembers the grouping per user (in this browser) and applies it on the next visit.
    const groupDefaultKey = `odoopp:groupByDefault:${uid}`;
    const [savedGroupDefault, setSavedGroupDefault] = useState<GroupBy[] | null>(null);
    useEffect(() => {
        if (!uid) return;
        const saved = readStorage<GroupBy[] | null>(groupDefaultKey, null);
        const valid = Array.isArray(saved) ? saved.filter((value) => GROUP_BY_OPTIONS.some((option) => option.value === value)) : null;
        setSavedGroupDefault(valid && valid.length > 0 ? valid : null);
        if (valid && valid.length > 0) setGroupBy(valid);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [uid]);
    const groupIsDefault = savedGroupDefault !== null && savedGroupDefault.join("|") === groupBy.join("|");
    function saveGroupDefault() {
        if (groupBy.length === 0) {
            try {
                window.localStorage.removeItem(groupDefaultKey);
            } catch {
                // storage unavailable
            }
            setSavedGroupDefault(null);
            return;
        }
        writeStorage(groupDefaultKey, groupBy);
        setSavedGroupDefault([...groupBy]);
    }
    const grouped = groupBy.length > 0;
    const foldLocations = !groupBy.includes("location");
    const effectivePageSize = grouped ? 0 : pageSize;
    // The page number belongs to one search; a new keyword / filter / page size starts again at page 1.
    const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: "", page: 1 });
    const [unresolved, setUnresolved] = useState<string[]>([]);
    // Smart Search: `smartDraft` is what's being edited in the modal,
    // `smartApplied` is what the search actually uses.
    const [smartOpen, setSmartOpen] = useState(false);
    const [smartDraft, setSmartDraft] = useState<SmartFilterValues>(EMPTY_SMART_FILTERS);
    const [smartApplied, setSmartApplied] = useState<SmartFilterValues>(EMPTY_SMART_FILTERS);
    const [smartPatternName, setSmartPatternName] = useState<string | null>(null);
    const [smartOptions, setSmartOptions] = useState<SmartOptions | null>(null);
    const [smartLoading, setSmartLoading] = useState(false);
    const [smartError, setSmartError] = useState<string | null>(null);
    const [copiedId, setCopiedId] = useState<number | null>(null);
    // Pattern images (tire.pattern.image_512) by pattern id; an id mapped to ""
    // means "looked up, no image" so it isn't requested again.
    const [patternImages, setPatternImages] = useState<Record<number, string>>({});

    const [carts, setCarts] = useState<Cart[]>([]);
    const [cartLoaded, setCartLoaded] = useState(false);
    const [cartOpen, setCartOpen] = useState(false);
    // The cart new products go into. Not saved: with several carts the user is asked once per visit.
    const [activeCartId, setActiveCartId] = useState<string | null>(null);
    // The cart the side menu is showing (any cart can be looked at without making it the active one).
    const [viewedCartId, setViewedCartId] = useState<string | null>(null);
    // A product waiting for the user to choose which cart it goes into.
    const [pendingAdd, setPendingAdd] = useState<{ row: SalesStockRow; qty: number } | null>(null);
    const [customers, setCustomers] = useState<Select2Option[]>([]);
    const [customersLoading, setCustomersLoading] = useState(false);
    const [customerMissing, setCustomerMissing] = useState(false);
    const [invoicingMissing, setInvoicingMissing] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [createWarnings, setCreateWarnings] = useState<string[]>([]);
    /** The just-created order shown in the details modal (with its Confirm button). */
    const [openCreatedId, setOpenCreatedId] = useState<number | null>(null);
    const [created, setCreated] = useState<Array<{ id: number; name: string; companyName: string }> | null>(null);

    useEffect(() => {
        setView(readStorage<ViewMode>(VIEW_STORAGE_KEY, "list"));
        const savedSize = readStorage<number>(PAGE_SIZE_STORAGE_KEY, DEFAULT_PAGE_SIZE);
        if (PAGE_SIZES.includes(savedSize)) setPageSize(savedSize);
        let saved = readStorage<Cart[]>(CARTS_STORAGE_KEY, []).filter((cart) => cart && Array.isArray(cart.lines));
        if (saved.length === 0) {
            const legacy = readStorage<CartLine[]>(CART_STORAGE_KEY, []);
            saved = [{ ...emptyCart([]), lines: Array.isArray(legacy) ? legacy : [] }];
        }
        setCarts(saved);
        // A single cart is simply the active one; with several, the first add asks which.
        setActiveCartId(saved.length === 1 ? saved[0].id : null);
        setViewedCartId(saved[0].id);
        setCartLoaded(true);
    }, []);

    useEffect(() => {
        if (cartLoaded) writeStorage(CARTS_STORAGE_KEY, carts);
    }, [carts, cartLoaded]);

    // A quotation sent here with "Edit in cart" becomes its own cart (reopening the same quotation replaces that cart).
    useEffect(() => {
        if (!cartLoaded) return;
        function takeHandoff() {
            let handoff: CartHandoff | null = null;
            try {
                const raw = window.localStorage.getItem(CART_HANDOFF_KEY);
                if (raw) handoff = JSON.parse(raw) as CartHandoff;
                window.localStorage.removeItem(CART_HANDOFF_KEY);
            } catch {
                return;
            }
            if (!handoff || !Array.isArray(handoff.lines)) return;
            const incoming = handoff;
            const id = newCartId();
            setCarts((current) => {
                const others = current.filter((cart) => cart.editOrderId !== incoming.editOrderId);
                // The empty starter cart is not kept next to the quotation.
                const kept = others.filter((cart) => cart.lines.length > 0 || cart.customerId);
                return [
                    ...kept,
                    {
                        id,
                        num: nextCartNum(kept),
                        customerId: incoming.customerId,
                        customerName: incoming.customerName,
                        invoicingType: incoming.invoicingType,
                        editOrderId: incoming.editOrderId,
                        editOrderName: incoming.editOrderName,
                        lines: incoming.lines,
                    },
                ];
            });
            setActiveCartId(id);
            setViewedCartId(id);
            setSubmitError(null);
            setCartOpen(true);
        }
        takeHandoff();
        window.addEventListener(CART_HANDOFF_EVENT, takeHandoff);
        return () => window.removeEventListener(CART_HANDOFF_EVENT, takeHandoff);
    }, [cartLoaded]);


    function changeView(next: ViewMode) {
        setView(next);
        writeStorage(VIEW_STORAGE_KEY, next);
    }

    // The search box holds tags (comma-separated in `query`); a search only runs when a term is
    // entered with Enter (or a comma), never while typing. A product matching any tag is listed.
    const [draft, setDraft] = useState("");
    const tags = useMemo(() => query.split(",").map((tag) => tag.trim()).filter(Boolean), [query]);
    const terms = useMemo(
        () => tags.filter((term) => term.length >= MIN_SEARCH_QUERY_LENGTH),
        [tags]
    );
    const termsKey = terms.join("\u0001");
    const trimmed = termsKey;
    const activeSmartCount = Object.values(smartApplied).filter(Boolean).length;
    const canSearch = terms.length > 0 || activeSmartCount > 0;

    function commitDraft() {
        const value = draft.replace(/,/g, " ").trim();
        if (!value) return;
        if (value.length < MIN_SEARCH_QUERY_LENGTH) return;
        if (!tags.some((tag) => tag.toLowerCase() === value.toLowerCase())) onQueryChange([...tags, value].join(","));
        setDraft("");
    }

    function removeTag(index: number) {
        onQueryChange(tags.filter((_, position) => position !== index).join(","));
    }

    const smartFilters = useMemo<SalesStockFilters>(() => {
        return {
            categoryId: smartApplied.category ? Number(smartApplied.category) : null,
            brandId: smartApplied.brand ? Number(smartApplied.brand) : null,
            rimId: smartApplied.rim ? Number(smartApplied.rim) : null,
            originId: smartApplied.origin ? Number(smartApplied.origin) : null,
            patternId: smartApplied.pattern ? Number(smartApplied.pattern) : null,
            patternName: smartApplied.pattern ? smartPatternName : null,
            lotName: smartApplied.lot || null,
        };
    }, [smartApplied, smartPatternName]);

    useEffect(() => {
        if (!smartOpen || smartOptions || smartLoading) return;
        setSmartLoading(true);
        setSmartError(null);
        Promise.all([
            getProductCategories(),
            getProductBrands(),
            getRimDiameters(),
            getLotNames(),
            getProductOrigins(),
            getTirePatterns(),
        ])
            .then(([categories, brands, rims, lots, origins, patterns]) => {
                setSmartOptions({
                    category: categories.categories.map((item) => ({ value: String(item.id), label: item.name })),
                    brand: brands.brands.map((item) => ({ value: String(item.id), label: item.name })),
                    rim: rims.rimDiameters.map((item) => ({ value: String(item.id), label: item.name })),
                    lot: lots.lots.map((name) => ({ value: name, label: name })),
                    origin: origins.origins.map((item) => ({ value: String(item.id), label: item.name })),
                    // `description` carries the plain pattern name, used when the
                    // product's pattern field is text rather than a link.
                    pattern: patterns.patterns.map((item) => ({
                        value: String(item.id),
                        label: item.brandName ? `${item.name} (${item.brandName})` : item.name,
                        description: item.name,
                    })),
                });
            })
            .catch((loadError) => setSmartError(loadError instanceof Error ? loadError.message : t("stock.filterOptionsFailed")))
            .finally(() => setSmartLoading(false));
    }, [smartOpen, smartOptions, smartLoading, t]);

    // Every matching line (up to ALL_LIMIT) is fetched once per search and paged here, by folded line: the same product and lot in several locations is one line,
    // so a server-side page boundary could cut it in half.
    const searchKey = JSON.stringify([trimmed, smartFilters]);
    const pageKey = JSON.stringify([trimmed, smartFilters, effectivePageSize]);
    const foldKeyOf = (row: SalesStockRow) => (foldLocations ? `${row.productId}|${row.lotName}` : `row:${row.id}`);
    const lineKeys = useMemo(() => Array.from(new Set(allRows.map(foldKeyOf))),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [allRows, foldLocations]);
    const linesPerPage = effectivePageSize === 0 ? Math.max(1, lineKeys.length) : effectivePageSize;
    const pageCount = Math.max(1, Math.ceil(lineKeys.length / linesPerPage));
    const page = Math.min(pageState.key === pageKey ? pageState.page : 1, pageCount);
    const rows = useMemo(() => {
        if (effectivePageSize === 0) return allRows;
        const keep = new Set(lineKeys.slice((page - 1) * linesPerPage, page * linesPerPage));
        return allRows.filter((row) => keep.has(foldKeyOf(row)));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [allRows, lineKeys, page, linesPerPage, effectivePageSize, foldLocations]);

    useEffect(() => {
        if (!canSearch) {
            setAllRows([]);
            setTotalCount(0);
            setError(null);
            return;
        }
        // Searches already seen in this visit come back instantly; a slow older answer can never replace a newer one.
        const cachedAnswer = searchCache.get(searchKey);
        let stale = false;
        const controller = new AbortController();
        const debounceId = window.setTimeout(() => {
            if (cachedAnswer) {
                setAllRows(cachedAnswer.rows);
                setTotalCount(cachedAnswer.totalCount);
                setUnresolved(cachedAnswer.unresolvedFields);
                setError(null);
                setLoading(false);
                return;
            }
            setLoading(true);
            setError(null);
            // The first rows are shown as soon as they arrive; the rest of the matches follow right behind.
            const byStock = (rows: SalesStockRow[]) => [...rows].sort((a, b) => b.onHandQty - a.onHandQty || a.id - b.id);
            searchSalesStock({ query: "", queries: terms, limit: FIRST_BATCH, offset: 0, filters: smartFilters, skipCount: true }, controller.signal)
                .then(async (first) => {
                    if (stale) return;
                    let data = { ...first, rows: byStock(first.rows) };
                    setAllRows(data.rows);
                    setTotalCount(data.totalCount);
                    setUnresolved(data.unresolvedFields);
                    if (first.rows.length >= FIRST_BATCH && first.totalCount > FIRST_BATCH) {
                        setLoading(false);
                        setLoadingMore(true);
                        const rest = await searchSalesStock({ query: "", queries: terms, limit: ALL_LIMIT - FIRST_BATCH, offset: FIRST_BATCH, filters: smartFilters }, controller.signal);
                        if (stale) return;
                        data = { ...first, rows: byStock([...first.rows, ...rest.rows]), totalCount: rest.totalCount, hasMore: rest.hasMore };
                        setAllRows(data.rows);
                        setTotalCount(data.totalCount);
                    }
                    searchCache.set(searchKey, data);
                    if (searchCache.size > 60) searchCache.delete(searchCache.keys().next().value as string);
                })
                .catch((fetchError) => {
                    if (stale) return;
                    if (fetchError instanceof DOMException && fetchError.name === "AbortError") return;
                    setError(fetchError instanceof Error ? fetchError.message : t("stock.searchFailed"));
                    setAllRows([]);
                })
                .finally(() => {
                    if (!stale) {
                        setLoading(false);
                        setLoadingMore(false);
                    }
                });
        }, 0);
        return () => {
            stale = true;
            // A request still running for an older keystroke is dropped, not waited for.
            controller.abort();
            window.clearTimeout(debounceId);
        };
    // `draft` only sets how long to wait, so it is read through a ref-free closure on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [trimmed, canSearch, smartFilters, searchKey]);

    // On a phone, once a search has finished: close the keyboard and bring the results to the top of the screen.
    const resultsRef = useRef<HTMLDivElement>(null);
    const wasLoadingRef = useRef(false);
    useEffect(() => {
        if (loading) {
            wasLoadingRef.current = true;
            return;
        }
        if (!wasLoadingRef.current) return;
        wasLoadingRef.current = false;
        if (window.innerWidth >= 768) return;
        (document.activeElement as HTMLElement | null)?.blur?.();
        window.setTimeout(() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
    }, [loading]);

    // Pattern pictures are requested only for the rows that have scrolled into view (batched).
    const [visiblePatterns, setVisiblePatterns] = useState<Set<number>>(new Set());
    const markPatternVisible = useCallback((id: number) => {
        setVisiblePatterns((current) => (current.has(id) ? current : new Set(current).add(id)));
    }, []);
    useEffect(() => {
        const missing = Array.from(visiblePatterns).filter((id) => patternImages[id] === undefined);
        if (missing.length === 0) return;
        let cancelled = false;
        const timer = window.setTimeout(() => {
            getPatternImages(missing)
                .then((data) => {
                    if (cancelled) return;
                    setPatternImages((current) => {
                        const next = { ...current };
                        for (const id of missing) next[id] = data.images[String(id)] ?? "";
                        return next;
                    });
                })
                .catch(() => undefined);
        }, 150);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visiblePatterns]);

    function renderPatternImage(row: SalesStockRow, size: "thumb" | "large") {
        const src = row.patternId !== null ? patternImages[row.patternId] : "";
        const box = size === "thumb" ? "h-12 w-12" : "h-32 w-full";
        const image = <LazyPatternImage patternId={row.patternId} src={src ?? ""} box={box} alt={row.pattern ? t("stock.patternAlt", { pattern: row.pattern }) : t("stock.patternGeneric")} onVisible={markPatternVisible} />;
        if (!src) return image;
        return (
            <button
                type="button"
                onClick={(event) => {
                    event.stopPropagation();
                    setImageRow(row);
                }}
                className={`${size === "thumb" ? "shrink-0" : "block w-full"} cursor-zoom-in rounded-lg`}
                aria-label={t("stock.viewImage")}
            >
                {image}
            </button>
        );
    }

    function goToPage(next: number) {
        setPageState({ key: pageKey, page: Math.min(Math.max(1, next), pageCount) });
    }

    function changePageSize(next: number) {
        setPageSize(next);
        writeStorage(PAGE_SIZE_STORAGE_KEY, next);
    }

    // First, last, and a window of pages around the current one.
    const pageNumbers = (() => {
        const numbers = new Set<number>([1, pageCount, page - 1, page, page + 1]);
        if (page <= 3) [2, 3, 4].forEach((n) => numbers.add(n));
        if (page >= pageCount - 2) [pageCount - 1, pageCount - 2, pageCount - 3].forEach((n) => numbers.add(n));
        const sorted = Array.from(numbers).filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b);
        const out: Array<number | "gap"> = [];
        sorted.forEach((n, index) => {
            if (index > 0 && n - sorted[index - 1] > 1) out.push("gap");
            out.push(n);
        });
        return out;
    })();

    // --- Cart ---
    const activeCart = carts.find((cart) => cart.id === activeCartId) ?? null;
    const viewedCart = carts.find((cart) => cart.id === viewedCartId) ?? activeCart ?? carts[0] ?? null;
    // The product rows show (and change) the active cart's quantities.
    const cartByQuantId = useMemo(() => new Map((activeCart?.lines ?? []).map((line) => [line.quantId, line])), [activeCart]);
    const viewedLines = viewedCart?.lines ?? [];
    const viewedCount = viewedLines.reduce((sum, line) => sum + line.qty, 0);
    const viewedRetailTotal = viewedLines.reduce((sum, line) => sum + (typeof line.priceUnit === "number" ? line.priceUnit : line.retailPrice ?? 0) * line.qty, 0);
    const badgeCount = (activeCart ?? null) ? (activeCart?.lines ?? []).reduce((sum, line) => sum + line.qty, 0) : carts.reduce((sum, cart) => sum + cart.lines.reduce((inner, line) => inner + line.qty, 0), 0);

    function updateCart(id: string, patch: Partial<Cart>) {
        setCarts((current) => current.map((cart) => (cart.id === id ? { ...cart, ...patch } : cart)));
    }

    function addCart() {
        const created = emptyCart(carts);
        setCarts((current) => [...current, created]);
        setActiveCartId(created.id);
        setViewedCartId(created.id);
        setCustomerMissing(false);
        return created.id;
    }

    function deleteCart(id: string) {
        const remaining = carts.filter((cart) => cart.id !== id);
        if (remaining.length === 0) {
            // The last cart is never removed, only emptied.
            const fresh = emptyCart([]);
            setCarts([fresh]);
            setActiveCartId(fresh.id);
            setViewedCartId(fresh.id);
        } else {
            setCarts(remaining);
            if (activeCartId === id) setActiveCartId(remaining.length === 1 ? remaining[0].id : null);
            if (viewedCartId === id) setViewedCartId(remaining[0].id);
        }
        setCustomerMissing(false);
    }

    function writeLineQty(cartId: string, row: SalesStockRow, qty: number) {
        const max = Math.max(0, Math.floor(row.availableQty));
        const next = Math.min(Math.max(0, Math.floor(qty)), max);
        setCreated(null);
        setCarts((current) =>
            current.map((cart) => {
                if (cart.id !== cartId) return cart;
                const without = cart.lines.filter((line) => line.quantId !== row.id);
                if (next <= 0) return { ...cart, lines: without };
                const line: CartLine = {
                    quantId: row.id,
                    productId: row.productId,
                    productName: row.productName,
                    lotName: row.lotName,
                    location: row.location,
                    companyId: row.companyId,
                    companyName: row.companyName,
                    availableQty: row.availableQty,
                    retailPrice: row.retailPrice,
                    qty: next,
                };
                const exists = cart.lines.some((item) => item.quantId === row.id);
                return { ...cart, lines: exists ? cart.lines.map((item) => (item.quantId === row.id ? line : item)) : [...cart.lines, line] };
            })
        );
    }

    function setLineQty(row: SalesStockRow, qty: number) {
        if (activeCart) {
            writeLineQty(activeCart.id, row, qty);
        } else if (carts.length === 1) {
            setActiveCartId(carts[0].id);
            writeLineQty(carts[0].id, row, qty);
        } else {
            // Several carts and none chosen yet: ask once, then the product goes into the chosen cart.
            setPendingAdd({ row, qty });
        }
    }

    function chooseActiveCart(id: string) {
        setActiveCartId(id);
        setViewedCartId(id);
        if (pendingAdd) {
            writeLineQty(id, pendingAdd.row, pendingAdd.qty);
            setPendingAdd(null);
        }
    }

    function chooseNewCart() {
        const id = addCart();
        if (pendingAdd) {
            writeLineQty(id, pendingAdd.row, pendingAdd.qty);
            setPendingAdd(null);
        }
    }

    function setCartLinePrice(quantId: number, raw: string) {
        if (!viewedCart) return;
        const value = raw.trim() === "" ? null : Math.max(0, Number(raw));
        updateCart(viewedCart.id, {
            lines: viewedCart.lines.map((line) => (line.quantId === quantId ? { ...line, priceUnit: value !== null && Number.isFinite(value) ? value : null } : line)),
        });
    }

    function setCartLineQty(quantId: number, qty: number) {
        if (!viewedCart) return;
        updateCart(viewedCart.id, {
            lines: viewedCart.lines
                .map((line) =>
                    line.quantId === quantId
                        ? { ...line, qty: line.orderLineId ? Math.max(0, Math.floor(qty)) : Math.min(Math.max(0, Math.floor(qty)), Math.max(0, Math.floor(line.availableQty))) }
                        : line
                )
                .filter((line) => line.qty > 0),
        });
    }

    useEffect(() => {
        if (!cartOpen || customers.length > 0) return;
        setCustomersLoading(true);
        getCustomers()
            .then((data) => setCustomers(data.customers.map((customer) => ({ value: String(customer.id), label: customer.name }))))
            .catch((loadError) => setSubmitError(loadError instanceof Error ? loadError.message : t("stock.customersFailed")))
            .finally(() => setCustomersLoading(false));
    }, [cartOpen, customers.length, t]);

    async function handleCreateQuotation() {
        setSubmitError(null);
        if (!viewedCart) return;
        if (!viewedCart.customerId) {
            setCustomerMissing(true);
            return;
        }
        if (!viewedCart.invoicingType) {
            setInvoicingMissing(true);
            return;
        }
        setSubmitting(true);
        try {
            const result = await createSalesQuotation({
                customerId: Number(viewedCart.customerId),
                invoicingType: viewedCart.invoicingType,
                lines: viewedCart.lines.map((line) => ({
                    productId: line.productId,
                    quantity: line.qty,
                    companyId: line.companyId,
                    quantId: line.quantId,
                    lotName: line.lotName,
                    priceUnit: typeof line.priceUnit === "number" && line.priceUnit >= 0 ? line.priceUnit : undefined,
                    description: line.lotName ? `${line.productName}\nLot: ${line.lotName}` : undefined,
                })),
            });
            setCreated(result.quotations);
            setCreateWarnings(result.warnings ?? []);
            setOpenCreatedId(result.quotations[0]?.id ?? null);
            setCartOpen(false);
            // The cart has been sent to Odoo: it is removed (the last one is just emptied).
            deleteCart(viewedCart.id);
        } catch (createError) {
            setSubmitError(createError instanceof Error ? createError.message : t("stock.createFailed"));
        } finally {
            setSubmitting(false);
        }
    }

    // Saves the cart back onto the quotation it came from (same number, new / changed / removed lines).
    async function handleSaveQuotation() {
        setSubmitError(null);
        if (!viewedCart?.editOrderId) return;
        if (!viewedCart.invoicingType) {
            setInvoicingMissing(true);
            return;
        }
        setSubmitting(true);
        try {
            const result = await saveQuotationFromCart({
                orderId: viewedCart.editOrderId,
                invoicingType: viewedCart.invoicingType,
                lines: viewedCart.lines.map((line) => ({
                    lineId: line.orderLineId,
                    productId: line.productId,
                    quantity: line.qty,
                    companyId: line.companyId,
                    quantId: line.orderLineId ? undefined : line.quantId,
                    lotName: line.lotName,
                    priceUnit: typeof line.priceUnit === "number" && line.priceUnit >= 0 ? line.priceUnit : undefined,
                    description: line.orderLineId ? undefined : line.lotName ? `${line.productName}\nLot: ${line.lotName}` : undefined,
                })),
            });
            setCreated([{ id: result.order.id, name: result.order.name, companyName: result.order.companyName }]);
            setCreateWarnings(result.warnings ?? []);
            setOpenCreatedId(result.order.id);
            setCartOpen(false);
            deleteCart(viewedCart.id);
        } catch (saveError) {
            setSubmitError(saveError instanceof Error ? saveError.message : t("stock.saveChangesFailed"));
        } finally {
            setSubmitting(false);
        }
    }

    async function copyName(row: SalesStockRow) {
        try {
            await navigator.clipboard.writeText(copyLabelOf(row));
            setCopiedId(row.id);
            window.setTimeout(() => setCopiedId((current) => (current === row.id ? null : current)), 1500);
        } catch {
            // Clipboard can be blocked; nothing else to do.
        }
    }

    // Phone layout for the list view: one clear card per product instead of a wide table.
    function renderMobileList() {
        const stat = (label: React.ReactNode, value: React.ReactNode, tone = "") => (
            <div className="min-w-0 text-center">
                <p className="truncate text-xs text-(--ink-soft)">{label}</p>
                <p className={`text-base font-semibold tabular-nums ${tone}`}>{value}</p>
            </div>
        );
        const actions = (row: SalesStockRow) => (
            <div className="flex items-center gap-2">
                <button type="button" onClick={() => setHistoryRow(row)} className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-(--line) bg-white text-(--ink-soft)" aria-label={t("stock.historyOf")}>
                    <History className="h-5 w-5" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => onRequestFromRow(row)} className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-(--line) bg-white text-(--ink-soft)" aria-label={t("stock.requestDifferent")}>
                    <MessageSquarePlus className="h-5 w-5" aria-hidden="true" />
                </button>
            </div>
        );
        return (
            <div className="space-y-3">
                {displayItems.map((entry) => {
                    if (entry.kind === "header") {
                        return (
                            <button
                                key={entry.key}
                                type="button"
                                onClick={() => toggleSection(entry.key)}
                                aria-expanded={!collapsedSections.has(entry.key)}
                                className="flex w-full items-center gap-2 rounded-xl border border-(--line) bg-(--chip) px-3 py-2.5 text-start text-sm"
                                style={{ marginInlineStart: entry.depth * 12, width: `calc(100% - ${entry.depth * 12}px)` }}
                            >
                                <ChevronDown className={`h-4 w-4 shrink-0 text-(--ink-soft) transition ${collapsedSections.has(entry.key) ? "-rotate-90 rtl:rotate-90" : ""}`} aria-hidden="true" />
                                <span className="min-w-0 truncate font-semibold">{entry.label}</span>
                                <span className="shrink-0 text-(--ink-soft)">
                                    {entry.count} · {formatQty(entry.available)}
                                </span>
                            </button>
                        );
                    }
                    const group = entry.group;
                    const folded = group.rows.length > 1;
                    const row = folded ? group.summary : group.rows[0];
                    const open = expanded.has(group.key);
                    return (
                        <article key={group.key} className={`overflow-hidden rounded-2xl border bg-(--card) shadow-[0_6px_18px_rgba(8,23,41,0.06)] ${folded ? "border-(--brand)/40" : "border-(--line)"}`}>
                            <div className="p-3.5">
                                <div className="flex items-start gap-3">
                                    {renderPatternImage(row, "thumb")}
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-start justify-between gap-2">
                                            <h3 className="text-[15px] font-bold leading-snug">{row.productName}</h3>
                                            <button type="button" onClick={() => void copyName(row)} className="shrink-0 p-1 text-(--ink-soft)" aria-label={t("stock.copyName")}>
                                                {copiedId === row.id ? <CheckCircle2 className="h-4 w-4 text-(--accent)" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                                            </button>
                                        </div>
                                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                            {row.brand ? <span className="rounded-full bg-(--ink) px-2.5 py-0.5 text-xs font-semibold text-white">{row.brand}</span> : null}
                                            {[row.pattern, row.country, row.lotYear && t("stock.lotYear", { year: row.lotYear })].filter(Boolean).map((chip) => (
                                                <span key={String(chip)} className="rounded-full bg-(--chip) px-2.5 py-0.5 text-xs font-medium">{chip}</span>
                                            ))}
                                            {!folded && row.lotName ? (
                                                <span className="rounded-full border border-[rgba(229,26,39,0.25)] bg-[rgba(229,26,39,0.08)] px-2.5 py-0.5 text-xs font-semibold text-(--brand)">{t("docs.lot", { name: row.lotName })}</span>
                                            ) : null}
                                            {row.sku ? <span className="rounded-full border border-[rgba(15,23,42,0.2)] bg-[rgba(15,23,42,0.06)] px-2.5 py-0.5 text-xs font-semibold">{row.sku}</span> : null}
                                        </div>
                                        {!folded && (row.location || row.companyName) ? (
                                            <p className="mt-1.5 text-xs text-(--ink-soft)">{[row.location, row.companyName].filter(Boolean).join(" · ")}</p>
                                        ) : null}
                                    </div>
                                </div>

                                <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-(--chip)/60 px-2 py-2.5">
                                    {stat(t("stock.available"), formatQty(row.availableQty), "text-(--accent)")}
                                    {stat(t("stock.onHand"), formatQty(row.onHandQty))}
                                    {stat(t("stock.reserved"), formatQty(row.reservedQty))}
                                </div>
                                <div className="mt-2 grid grid-cols-2 gap-2 px-1 text-sm">
                                    <p className="flex items-center gap-1.5 text-(--ink-soft)">
                                        {t("stock.incoming")} <span className="font-semibold text-(--ink)">{formatQty(row.incomingQty)}</span>
                                        {shipButton(row)}
                                    </p>
                                    <p className="text-end text-(--ink-soft)">
                                        {t("stock.forecast")} <span className="font-semibold text-(--ink)">{formatQty(row.forecastedQty)}</span>
                                    </p>
                                </div>

                                <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-(--line) pt-2.5">
                                    {stat(t("stock.retail"), formatMoney(row.retailPrice))}
                                    {stat(t("stock.wholesale"), formatMoney(row.wholesalePrice))}
                                    {stat(t("stock.special"), formatMoney(row.specialPrice))}
                                </div>
                                {showCosts ? (
                                    <div className="mt-2 grid grid-cols-2 gap-2 border-t border-(--line) pt-2.5">
                                        {stat(t("stock.realCostLot"), formatMoney(row.realCostLot))}
                                        {stat(t("stock.lotAvgCost"), formatMoney(row.lotAverageCost))}
                                    </div>
                                ) : null}

                                <div className="mt-3 flex items-center justify-between gap-2 border-t border-(--line) pt-3">
                                    {folded ? (
                                        <button
                                            type="button"
                                            onClick={() => toggleGroup(group.key)}
                                            aria-expanded={open}
                                            className="inline-flex h-10 items-center gap-2 rounded-xl bg-(--brand) px-4 text-sm font-semibold text-white"
                                        >
                                            <ChevronDown className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} aria-hidden="true" />
                                            {tn("stock.locations", group.rows.length)}
                                        </button>
                                    ) : (
                                        renderCartControl(row)
                                    )}
                                    {actions(row)}
                                </div>
                            </div>

                            {folded && open ? (
                                <ul className="divide-y divide-(--line) border-t border-(--line) bg-(--chip)/50">
                                    {group.rows.map((item) => (
                                        <li key={item.id} className="flex items-center justify-between gap-3 px-3.5 py-3">
                                            <div className="min-w-0">
                                                <p className="truncate text-sm font-semibold">{item.location || "-"}</p>
                                                <p className="truncate text-xs text-(--ink-soft)">
                                                    {[item.companyName, item.lotName && t("docs.lot", { name: item.lotName })].filter(Boolean).join(" · ")}
                                                </p>
                                                <p className="text-sm">
                                                    <span className="font-bold text-(--accent)">{formatQty(item.availableQty)}</span>
                                                    <span className="text-xs text-(--ink-soft)"> {t("stock.available")}</span>
                                                </p>
                                            </div>
                                            {renderCartControl(item)}
                                        </li>
                                    ))}
                                </ul>
                            ) : null}
                        </article>
                    );
                })}
            </div>
        );
    }

    function renderCartControl(row: SalesStockRow) {
        const line = cartByQuantId.get(row.id);
        const max = Math.max(0, Math.floor(row.availableQty));
        if (!line) {
            return (
                <button
                    type="button"
                    disabled={max <= 0}
                    onClick={() => setLineQty(row, 1)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-(--brand) text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                    aria-label={t("stock.addToCart")}
                    title={max <= 0 ? t("stock.nothingToAdd") : t("stock.addToCart")}
                >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
            );
        }
        return (
            <div className="inline-flex items-center rounded-lg border border-(--line) bg-white">
                <button type="button" onClick={() => setLineQty(row, line.qty - 1)} className="px-2 py-1" aria-label={t("stock.decreaseQty")}>
                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <input
                    type="number"
                    min={0}
                    max={max}
                    value={line.qty}
                    onChange={(event) => setLineQty(row, Number(event.target.value))}
                    className="w-12 border-x border-(--line) py-1 text-center text-xs"
                    aria-label={t("stock.quantity")}
                />
                <button
                    type="button"
                    disabled={line.qty >= max}
                    onClick={() => setLineQty(row, line.qty + 1)}
                    className="px-2 py-1 disabled:opacity-40"
                    aria-label={t("stock.increaseQty")}
                >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
            </div>
        );
    }

    // Sections on the rows of the current page, nested in the order they were chosen. Without a location section, the same product and lot sitting in several
    // locations is folded into one line instead; opening it shows each location.
    const sectionLevels = groupBy;
    const groups = useMemo(() => {
        const byKey = new Map<string, SalesStockRow[]>();
        for (const row of rows) {
            const key = foldLocations ? `${row.productId}|${row.lotName}` : `row:${row.id}`;
            const list = byKey.get(key);
            if (list) list.push(row);
            else byKey.set(key, [row]);
        }
        return Array.from(byKey, ([key, items]) => ({
            key,
            rows: items,
            summary: {
                ...items[0],
                location: tn("stock.locations", items.length),
                availableQty: items.reduce((total, item) => total + item.availableQty, 0),
                onHandQty: items.reduce((total, item) => total + item.onHandQty, 0),
                reservedQty: items.reduce((total, item) => total + item.reservedQty, 0),
            } as SalesStockRow,
        }));
    }, [rows, foldLocations, tn]);
    const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
    type DisplayEntry =
        | { kind: "header"; key: string; label: string; depth: number; count: number; available: number }
        | { kind: "group"; group: (typeof groups)[number] };
    const displayItems = useMemo<DisplayEntry[]>(() => {
        const entries: DisplayEntry[] = [];
        const build = (items: typeof groups, level: number, parentKey: string) => {
            if (level >= sectionLevels.length) {
                entries.push(...items.map((group) => ({ kind: "group" as const, group })));
                return;
            }
            const bySection = new Map<string, typeof groups>();
            for (const group of items) {
                const label = groupLabelOf(group.rows[0], sectionLevels[level], t("stock.notSet"));
                const list = bySection.get(label);
                if (list) list.push(group);
                else bySection.set(label, [group]);
            }
            for (const [label, subItems] of Array.from(bySection).sort((x, y) => x[0].localeCompare(y[0]))) {
                const key = `${parentKey}/${sectionLevels[level]}:${label}`;
                entries.push({
                    kind: "header",
                    key,
                    label,
                    depth: level,
                    count: subItems.length,
                    available: subItems.reduce((total, item) => total + item.summary.availableQty, 0),
                });
                if (!collapsedSections.has(key)) build(subItems, level + 1, key);
            }
        };
        build(groups, 0, "");
        return entries;
    }, [groups, sectionLevels, collapsedSections, t]);
    // Fresh results, or a changed grouping, arrive folded: the user opens only the sections and lines they want.
    useEffect(() => {
        // Every section at every depth starts folded, so each one is opened on its own.
        const keys = new Set<string>();
        for (const row of rows) {
            let key = "";
            for (const level of sectionLevels) {
                key += `/${level}:${groupLabelOf(row, level, t("stock.notSet"))}`;
                keys.add(key);
            }
        }
        setCollapsedSections(keys);
        setExpanded(new Set());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows, groupBy]);
    const toggleSection = (key: string) =>
        setCollapsedSections((current) => {
            const next = new Set(current);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    // The cost column is blank by design for logins Odoo doesn't let read it, so it isn't worth a warning.
    const unresolvedShown = unresolved.filter((name) => name !== "lotAverageCost");
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const foldedKeys = useMemo(() => groups.filter((group) => group.rows.length > 1).map((group) => group.key), [groups]);
    const sectionKeys = useMemo(
        () => displayItems.filter((entry): entry is Extract<DisplayEntry, { kind: "header" }> => entry.kind === "header").map((entry) => entry.key),
        [displayItems]
    );
    const canFold = foldedKeys.length > 0 || sectionKeys.length > 0;
    // Expand/collapse every section and every multi-location line at once.
    const setAllOpen = (open: boolean) => {
        setCollapsedSections(open ? new Set() : new Set(sectionKeys));
        setExpanded(open ? new Set(foldedKeys) : new Set());
    };
    const toggleGroup = (key: string) =>
        setExpanded((current) => {
            const next = new Set(current);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });

    // A little ship next to a non-zero Incoming quantity opens the shipment breakdown.
    const shipButton = (row: SalesStockRow) =>
        row.incomingQty && row.incomingQty > 0 ? (
            <button
                type="button"
                onClick={(event) => {
                    event.stopPropagation();
                    setIncomingRow(row);
                }}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-(--brand)/30 bg-[rgba(229,26,39,0.06)] text-(--brand) transition hover:bg-[rgba(229,26,39,0.14)]"
                aria-label={t("stock.incomingAria")}
                title={t("stock.incomingAria")}
            >
                <Timer className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
        ) : null;

    // Related fields share a column (stacked on two or three lines) so the whole row fits without sideways scrolling.
    const pair = (label: React.ReactNode, value: React.ReactNode) => (
        <div className="flex items-baseline justify-between gap-3 whitespace-nowrap">
            <span className="text-xs uppercase tracking-wide text-(--ink-soft)">{label}</span>
            <span className="tabular-nums">{value}</span>
        </div>
    );
    const columns: Array<{ label: string; render: (row: SalesStockRow) => React.ReactNode; align?: "right" }> = [
        {
            label: t("stock.colProduct"),
            render: (row) => (
                <div className="flex min-w-0 items-center gap-3">
                    {renderPatternImage(row, "thumb")}
                    <div className="min-w-0">
                        <div className="flex items-start gap-1.5">
                            <span className="font-semibold leading-snug">{row.productName}</span>
                            <button
                                type="button"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    void copyName(row);
                                }}
                                className="mt-0.5 shrink-0 text-(--ink-soft) hover:text-(--brand)"
                                aria-label={t("stock.copyName")}
                                title={copyLabelOf(row)}
                            >
                                {copiedId === row.id ? <CheckCircle2 className="h-3.5 w-3.5 text-(--accent)" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                            </button>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                            {row.brand ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-(--ink) bg-(--ink) px-2.5 py-0.5 text-[13px] font-semibold text-white">
                                    <span className="text-[11px] font-medium uppercase tracking-wider opacity-60">{t("stock.brandLabel")}</span>
                                    {row.brand}
                                </span>
                            ) : null}
                            {[row.pattern, row.country, row.lotYear && t("stock.lotYear", { year: row.lotYear })].filter(Boolean).map((chip) => (
                                <span key={String(chip)} className="rounded-full bg-(--chip) px-2 py-0.5 text-[13px] font-medium">
                                    {chip}
                                </span>
                            ))}
                        </div>
                        {row.categoryName ? <p className="mt-1 text-[13px] text-(--ink-soft)">{row.categoryName}</p> : null}
                    </div>
                </div>
            ),
        },
        {
            label: t("stock.colLocation"),
            render: (row) => (
                <div>
                    <p className="font-medium">{row.location || "-"}</p>
                    <p className="text-[13px] text-(--ink-soft)">{row.companyName || "-"}</p>
<div className="flex flex-wrap items-center gap-x-1.5">
                    {row.lotName ? (
                        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-[rgba(229,26,39,0.25)] bg-[rgba(229,26,39,0.08)] px-2.5 py-0.5 text-[13px] font-semibold text-(--brand)">
                            <span className="text-[11px] font-medium uppercase tracking-wider opacity-70">{t("stock.lotLabel")}</span>
                            {row.lotName}
                        </span>
                    ) : (
                        <span className="mt-1.5 inline-flex rounded-full bg-(--chip) px-2.5 py-0.5 text-[13px] text-(--ink-soft)">{t("stock.noLot")}</span>
                    )}
                    {row.sku ? (
                        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-[rgba(15,23,42,0.2)] bg-[rgba(15,23,42,0.06)] px-2.5 py-0.5 text-[13px] font-semibold text-(--ink)">
                            <span className="text-[11px] font-medium uppercase tracking-wider opacity-70">{t("stock.skuLabel")}</span>
                            {row.sku}
                        </span>
                    ) : null}
                    </div>
                </div>
            ),
        },
        {
            label: t("stock.colStock"),
            render: (row) => (
                <div className="min-w-28">
                    {pair(t("stock.available"), <span className="font-bold text-(--accent)">{formatQty(row.availableQty)}</span>)}
                    {pair(t("stock.onHand"), formatQty(row.onHandQty))}
                    {pair(t("stock.reserved"), formatQty(row.reservedQty))}
                </div>
            ),
        },
        {
            label: t("stock.colIncoming"),
            render: (row) => (
                <div className="min-w-24">
                    {pair(<span className="inline-flex items-center gap-1.5">{t("stock.incoming")}{shipButton(row)}</span>, formatQty(row.incomingQty))}
                    {pair(t("stock.forecast"), formatQty(row.forecastedQty))}
                </div>
            ),
        },
        {
            label: t("stock.colPrices"),
            render: (row) => (
                <div className="min-w-32">
                    {pair(t("stock.retail"), <span className="font-semibold">{formatMoney(row.retailPrice)}</span>)}
                    {pair(t("stock.wholesale"), formatMoney(row.wholesalePrice))}
                    {pair(t("stock.special"), formatMoney(row.specialPrice))}
                </div>
            ),
        },
        ...(showCosts
            ? [
                  {
                      label: t("stock.colCost"),
                      render: (row: SalesStockRow) => (
                          <div className="min-w-32">
                              {pair(t("stock.real"), formatMoney(row.realCostLot))}
                              {pair(t("stock.average"), formatMoney(row.lotAverageCost))}
                          </div>
                      ),
                  },
              ]
            : []),
    ];

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 rounded-2xl border border-(--line) bg-(--card) p-5 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                    <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                    <div className="flex min-h-11 w-full flex-wrap items-center gap-1.5 rounded-xl border border-(--line) bg-white py-1.5 ps-10 pe-3">
                        {tags.map((tag, index) => (
                            <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-(--chip) py-1 ps-3 pe-1.5 text-sm font-medium">
                                {tag}
                                <button
                                    type="button"
                                    onClick={() => removeTag(index)}
                                    aria-label={t("stock.removeTag", { tag })}
                                    className="flex h-5 w-5 items-center justify-center rounded-full text-(--ink-soft) hover:bg-white hover:text-(--brand)"
                                >
                                    ×
                                </button>
                            </span>
                        ))}
                        <input
                            ref={searchInputRef}
                            value={draft}
                            onChange={(event) => {
                                const value = event.target.value;
                                if (value.includes(",")) {
                                    const parts = value.split(",");
                                    const added = parts.slice(0, -1).map((part) => part.trim()).filter(Boolean);
                                    const next = [...tags];
                                    for (const part of added) if (!next.some((tag) => tag.toLowerCase() === part.toLowerCase())) next.push(part);
                                    onQueryChange(next.join(","));
                                    setDraft(parts[parts.length - 1]);
                                } else {
                                    setDraft(value);
                                }
                            }}
                            onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                    event.preventDefault();
                                    commitDraft();
                                    // On a phone, hide the keyboard so the results are visible.
                                    if (window.innerWidth < 768) event.currentTarget.blur();
                                } else if (event.key === "Backspace" && !draft && tags.length > 0) {
                                    removeTag(tags.length - 1);
                                }
                            }}
                            aria-label={t("stock.searchAria")}
                            className="min-w-40 flex-1 bg-transparent py-1 outline-none"
                        />
                    </div>
                    {query || draft ? null : <TypingPlaceholder />}
                    {draft.trim() ? (
                        <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 rounded-md bg-(--chip) px-2 py-0.5 text-[13px] text-(--ink-soft)">
                            {t("stock.pressEnter")}
                        </span>
                    ) : null}
                </div>
                <details ref={groupMenuRef} className="relative shrink-0">
                    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl border border-(--line) bg-white px-3 py-2.5 text-sm">
                        <span className="text-(--ink-soft)">{t("stock.groupBy")}</span>
                        <span className="font-medium">
                            {groupBy.length === 0 ? t("stock.groupNone") : groupBy.map((value) => t(GROUP_BY_OPTIONS.find((option) => option.value === value)?.label ?? "stock.notSet")).join(" › ")}
                        </span>
                        <ChevronDown className="h-4 w-4 text-(--ink-soft)" aria-hidden="true" />
                    </summary>
                    <div className="absolute end-0 z-20 mt-1 w-56 rounded-xl border border-(--line) bg-white p-2 shadow-lg">
                        {GROUP_BY_OPTIONS.map((option) => {
                            const position = groupBy.indexOf(option.value);
                            return (
                                <label key={option.value} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-(--chip)">
                                    <input
                                        type="checkbox"
                                        checked={position >= 0}
                                        onChange={() => {
                                            setGroupBy((current) =>
                                                current.includes(option.value) ? current.filter((value) => value !== option.value) : [...current, option.value]
                                            );
                                        }}
                                    />
                                    <span className="flex-1">{t(option.label)}</span>
                                    {position >= 0 ? <span className="text-xs text-(--ink-soft)">{position + 1}</span> : null}
                                </label>
                            );
                        })}
                        <div className="mt-1 border-t border-(--line) pt-2">
                            <button
                                type="button"
                                onClick={saveGroupDefault}
                                disabled={groupIsDefault || (groupBy.length === 0 && savedGroupDefault === null)}
                                className="w-full rounded-lg bg-(--chip) px-2 py-1.5 text-sm font-medium text-(--ink) hover:bg-(--line) disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {groupIsDefault ? t("stock.savedAsDefault") : groupBy.length === 0 && savedGroupDefault !== null ? t("stock.clearSavedDefault") : t("stock.saveAsDefault")}
                            </button>
                        </div>
                    </div>
                </details>
                {canFold ? (
                    <div className="inline-flex shrink-0 overflow-hidden rounded-xl border border-(--line) bg-white" role="group" aria-label={t("stock.fold")}>
                        <button type="button" onClick={() => setAllOpen(true)} className="inline-flex items-center gap-1.5 px-3 py-2 text-sm text-(--ink-soft) hover:bg-(--chip)">
                            <ChevronsUpDown className="h-4 w-4" aria-hidden="true" />
                            {t("stock.expandAll")}
                        </button>
                        <button type="button" onClick={() => setAllOpen(false)} className="inline-flex items-center gap-1.5 border-s border-(--line) px-3 py-2 text-sm text-(--ink-soft) hover:bg-(--chip)">
                            <ChevronsDownUp className="h-4 w-4" aria-hidden="true" />
                            {t("stock.collapseAll")}
                        </button>
                    </div>
                ) : null}
                <div className="inline-flex shrink-0 overflow-hidden rounded-xl border border-(--line) bg-white" role="group" aria-label={t("stock.view")}>
                    <button
                        type="button"
                        onClick={() => changeView("cards")}
                        aria-pressed={view === "cards"}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm ${view === "cards" ? "bg-(--chip) font-medium text-(--brand)" : "text-(--ink-soft)"}`}
                    >
                        <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                        {t("stock.cards")}
                    </button>
                    <button
                        type="button"
                        onClick={() => changeView("list")}
                        aria-pressed={view === "list"}
                        className={`inline-flex items-center gap-1.5 border-s border-(--line) px-3 py-2 text-sm ${view === "list" ? "bg-(--chip) font-medium text-(--brand)" : "text-(--ink-soft)"}`}
                    >
                        <List className="h-4 w-4" aria-hidden="true" />
                        {t("stock.list")}
                    </button>
                </div>
                <button
                    type="button"
                    onClick={() => {
                        setSmartDraft(smartApplied);
                        setSmartOpen(true);
                    }}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2.5 text-sm font-medium text-(--ink) hover:bg-(--chip)"
                >
                    <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                    {t("stock.smartSearch")}
                    {activeSmartCount > 0 ? (
                        <span className="rounded-full bg-(--brand) px-2 py-0.5 text-xs font-semibold text-white">{activeSmartCount}</span>
                    ) : null}
                </button>
                <button
                    type="button"
                    onClick={() => setCartOpen(true)}
                    className="relative inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-(--brand) px-4 py-2.5 text-sm font-medium text-white max-sm:fixed max-sm:bottom-[max(1rem,env(safe-area-inset-bottom))] max-sm:end-4 max-sm:z-30 max-sm:rounded-full max-sm:px-5 max-sm:py-3 max-sm:shadow-xl"
                >
                    <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                    {t("stock.cart")}
                    {badgeCount > 0 ? (
                        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-(--brand)">{badgeCount}</span>
                    ) : null}
                    {carts.length > 1 ? <span className="text-xs opacity-80">{tn("stock.carts", carts.length)}</span> : null}
                </button>
            </div>

            {created ? (
                <div className="flex items-start gap-2 rounded-2xl border border-(--accent) bg-[rgba(74,184,72,0.1)] p-4 text-sm">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-(--accent)" aria-hidden="true" />
                    <div>
                        <p className="font-medium">
                            {t(created.length === 1 ? "stock.createdOne" : "stock.createdMany", {
                                names: created.map((order) => (order.companyName ? `${order.name} (${order.companyName})` : order.name)).join(", "),
                            })}
                        </p>
                        {createWarnings.length > 0 ? (
                            <ul className="mt-1 list-disc ps-5 text-xs text-amber-700">
                                {createWarnings.map((warning, index) => (
                                    <li key={index}>{warning}</li>
                                ))}
                            </ul>
                        ) : null}
                    </div>
                </div>
            ) : null}

            {created && openCreatedId !== null ? (
                <OrderModal
                    key={openCreatedId}
                    order={created.find((item) => item.id === openCreatedId) ?? { id: openCreatedId, name: "" }}
                    others={created}
                    onSwitch={setOpenCreatedId}
                    canConfirm
                    canEdit
                    onClose={() => setOpenCreatedId(null)}
                />
            ) : null}

            <div ref={resultsRef} className="scroll-mt-16" />
            {error ? <p className="text-sm text-red-600">{error}</p> : null}
            {!error && rows.length > 0 && unresolvedShown.length > 0 ? (
                <p className="text-xs text-(--ink-soft)">
                    {t("stock.unresolvedColumns", { names: unresolvedShown.join(", ") })}
                </p>
            ) : null}

            {activeSmartCount > 0 ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-(--ink-soft)">
                    <span>
                        {t("stock.smartActive", { filters: tn("stock.filters", activeSmartCount), withKeyword: trimmed ? t("stock.andKeyword") : "" })}
                    </span>
                    <button type="button" onClick={() => setSmartApplied(EMPTY_SMART_FILTERS)} className="font-medium text-(--brand)">
                        {t("stock.clearFilters")}
                    </button>
                </div>
            ) : null}

            {!canSearch ? (
                <p className="rounded-2xl border border-dashed border-(--line) bg-(--card) p-8 text-center text-sm text-(--ink-soft)">
                    {t("stock.typeToSearch", { min: MIN_SEARCH_QUERY_LENGTH })}
                </p>
            ) : loading && rows.length === 0 ? (
                <div className="space-y-2 rounded-2xl border border-(--line) bg-(--card) p-4" role="status" aria-label={t("stock.searching")}>
                    <p className="flex items-center gap-2 text-sm text-(--ink-soft)">
                        <Search className="h-4 w-4 animate-pulse" aria-hidden="true" />
                        {t("stock.searchingStock")}
                    </p>
                    {[0, 1, 2, 3].map((item) => (
                        <div key={item} className="flex animate-pulse items-center gap-3" style={{ animationDelay: `${item * 120}ms` }}>
                            <div className="h-12 w-12 shrink-0 rounded-lg bg-(--chip)" />
                            <div className="flex-1 space-y-2">
                                <div className="h-3 w-2/3 rounded bg-(--chip)" />
                                <div className="h-3 w-1/3 rounded bg-(--chip)" />
                            </div>
                            <div className="h-6 w-16 rounded-full bg-(--chip)" />
                        </div>
                    ))}
                </div>
            ) : rows.length === 0 && !error ? (
                <div className="rounded-2xl border border-dashed border-(--line) bg-(--card) p-8 text-center">
                    <Package className="mx-auto h-8 w-8 text-(--ink-soft)" aria-hidden="true" />
                    <p className="mt-3 text-sm font-medium">{t("stock.noMatch", { terms: terms.join(", ") })}</p>
                    <p className="mt-1 text-sm text-(--ink-soft)">{t("stock.cantFind")}</p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                        {(
                            [
                                ["new_product", t("stock.reqProduct")],
                                ["missing_pattern", t("stock.reqPattern")],
                                ["missing_size", t("stock.reqSize")],
                                ["more_quantity", t("stock.reqQuantity")],
                            ] as Array<[ProductRequestType, string]>
                        ).map(([type, label]) => (
                            <button
                                key={type}
                                type="button"
                                onClick={() => onRequest(type)}
                                className="inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white"
                            >
                                <Plus className="h-4 w-4" aria-hidden="true" />
                                {label}
                            </button>
                        ))}
                    </div>
                </div>
            ) : rows.length > 0 ? (
                <div className={`space-y-4 transition-opacity duration-200 ${loading ? "pointer-events-none opacity-60" : ""}`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs text-(--ink-soft)">
                            {t("stock.showingRange", { from: fmtNumber((page - 1) * linesPerPage + 1), to: fmtNumber(Math.min(page * linesPerPage, lineKeys.length)), lines: tn("stock.stockLines", lineKeys.length) })}
                            {loadingMore ? t("stock.loadingMore") : ""}
                            {!loadingMore && totalCount > allRows.length ? t("stock.onlyFirst", { loaded: fmtNumber(allRows.length), total: fmtNumber(totalCount) }) : ""}
                        </p>
                        <div className="flex flex-wrap items-center justify-end gap-3 text-xs">
                            {grouped ? null : <label className="inline-flex items-center gap-2 text-(--ink-soft)">
                                {t("stock.show")}
                                <select
                                    value={pageSize}
                                    onChange={(event) => changePageSize(Number(event.target.value))}
                                    className="rounded-lg border border-(--line) bg-white px-2 py-1.5 text-(--ink)"
                                >
                                    {PAGE_SIZES.map((size) => (
                                        <option key={size} value={size}>
                                            {size === 0 ? t("common.all") : size}
                                        </option>
                                    ))}
                                </select>
                            </label>}
                            {pageCount > 1 ? (
                                <nav className="inline-flex items-center gap-1" aria-label={t("stock.pagination")}>
                                    <button
                                        type="button"
                                        onClick={() => goToPage(page - 1)}
                                        disabled={page <= 1 || loading}
                                        className="rounded-lg border border-(--line) bg-white px-2.5 py-1.5 font-medium disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                        {t("common.previous")}
                                    </button>
                                    {pageNumbers.map((entry, index) =>
                                        entry === "gap" ? (
                                            <span key={`gap-${index}`} className="px-1 text-(--ink-soft)">
                                                &hellip;
                                            </span>
                                        ) : (
                                            <button
                                                key={entry}
                                                type="button"
                                                onClick={() => goToPage(entry)}
                                                disabled={loading}
                                                aria-current={entry === page ? "page" : undefined}
                                                className={`min-w-8 rounded-lg border px-2 py-1.5 font-medium transition ${entry === page ? "border-(--brand) bg-(--brand) text-white shadow-sm" : "border-(--line) bg-white hover:bg-(--chip)"}`}
                                            >
                                                {entry}
                                            </button>
                                        )
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => goToPage(page + 1)}
                                        disabled={page >= pageCount || loading}
                                        className="rounded-lg border border-(--line) bg-white px-2.5 py-1.5 font-medium disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                        {t("common.next")}
                                    </button>
                                </nav>
                            ) : null}
                        </div>
                    </div>

                    {view === "list" && isMobile ? (
                        renderMobileList()
                    ) : view === "list" ? (
                        <div className="overflow-x-auto rounded-2xl border border-(--line) bg-(--card)">
                            <table className="min-w-full border-collapse text-start text-sm">
                                <thead className="bg-(--chip) text-(--ink-soft)">
                                    <tr>
                                        {columns.map((column) => (
                                            <th key={column.label} className="border border-(--line) px-3 py-2.5 font-medium">
                                                {column.label}
                                            </th>
                                        ))}
                                        <th className="whitespace-nowrap border border-(--line) px-3 py-2.5 font-medium">{t("stock.cart")}</th>
                                        <th className="border border-(--line) px-3 py-2.5" />
                                    </tr>
                                </thead>
                                <tbody>
                                    {displayItems.map((entry) => {
                                        if (entry.kind === "header") {
                                            return (
                                                <tr
                                                    key={entry.key}
                                                    onClick={() => toggleSection(entry.key)}
                                                    className="cursor-pointer bg-(--chip) hover:bg-(--chip)/70"
                                                    aria-expanded={!collapsedSections.has(entry.key)}
                                                >
                                                    <td colSpan={columns.length + 2} className="border border-(--line) px-3 py-2 text-sm" style={{ paddingInlineStart: 12 + entry.depth * 24 }}>
                                                        <span className="inline-flex items-center gap-2">
                                                            <ChevronDown className={`h-4 w-4 text-(--ink-soft) transition ${collapsedSections.has(entry.key) ? "-rotate-90 rtl:rotate-90" : ""}`} aria-hidden="true" />
                                                            <span className="font-semibold">{entry.label}</span>
                                                            <span className="text-(--ink-soft)">
                                                                {t("stock.headerSummary", { lines: tn("stock.lines", entry.count), qty: formatQty(entry.available) })}
                                                            </span>
                                                        </span>
                                                    </td>
                                                </tr>
                                            );
                                        }
                                        const group = entry.group;
                                        // A folded product and its location lines read as one rounded card: soft ring, brand accent bar on the left.
                                        const ring = "rgba(229,26,39,0.32)";
                                        const groupEdge = (row: SalesStockRow, mode: "single" | "parent" | "child", side: "left" | "right" | "mid"): React.CSSProperties | undefined => {
                                            if (mode === "single") return undefined;
                                            const isLast = mode === "parent" ? !expanded.has(group.key) : group.rows[group.rows.length - 1].id === row.id;
                                            const shadows: string[] = [];
                                            if (mode === "parent") shadows.push(`inset 0 1.5px 0 ${ring}`);
                                            if (isLast) shadows.push(`inset 0 -1.5px 0 ${ring}`);
                                            // "left" is the first (start) column and "right" the last (end) one; in Arabic they sit on the opposite sides.
                                            const rtl = dir === "rtl";
                                            if (side === "left") shadows.push(rtl ? "inset -4px 0 0 var(--brand)" : "inset 4px 0 0 var(--brand)");
                                            if (side === "right") shadows.push(rtl ? `inset 1.5px 0 0 ${ring}` : `inset -1.5px 0 0 ${ring}`);
                                            const radius = 14;
                                            const startSide = rtl ? "Right" : "Left";
                                            const endSide = rtl ? "Left" : "Right";
                                            return {
                                                boxShadow: shadows.join(", "),
                                                [`borderTop${startSide}Radius`]: side === "left" && mode === "parent" ? radius : undefined,
                                                [`borderTop${endSide}Radius`]: side === "right" && mode === "parent" ? radius : undefined,
                                                [`borderBottom${startSide}Radius`]: side === "left" && isLast ? radius : undefined,
                                                [`borderBottom${endSide}Radius`]: side === "right" && isLast ? radius : undefined,
                                            };
                                        };
                                        const renderRow = (row: SalesStockRow, mode: "single" | "parent" | "child") => (
                                            <tr
                                                key={mode === "parent" ? `group-${group.key}` : row.id}
                                                onClick={mode === "parent" ? () => toggleGroup(group.key) : undefined}
                                                className={`${mode === "parent" ? "cursor-pointer bg-[rgba(229,26,39,0.06)] transition-colors hover:bg-[rgba(229,26,39,0.11)]" : ""} ${mode === "child" ? "bg-white/60" : ""}`}
                                                aria-expanded={mode === "parent" ? expanded.has(group.key) : undefined}
                                            >
                                                {columns.map((column, index) => (
                                                    <td
                                                        key={column.label}
                                                        className={`border border-(--line)/70 px-3 py-2.5 ${index === 0 ? "align-middle" : "align-top"} ${mode === "child" && index === 0 ? "ps-14" : ""}`}
                                                        style={groupEdge(row, mode, index === 0 ? "left" : "mid")}
                                                    >
                                                        {index === 0 ? (
                                                            // Every row reserves the same slot for the fold arrow, so the images line up.
                                                            <div className="flex items-center gap-1">
                                                                <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                                                                    {mode === "parent" ? (
                                                                        <ChevronDown className={`h-4 w-4 text-(--ink-soft) transition ${expanded.has(group.key) ? "" : "-rotate-90 rtl:rotate-90"}`} aria-hidden="true" />
                                                                    ) : null}
                                                                </span>
                                                                <div className="min-w-0 flex-1">
                                                                    {column.render(row)}
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            column.render(row)
                                                        )}
                                                    </td>
                                                ))}
                                                <td className="border border-(--line)/70 px-3 py-2.5 align-top" style={groupEdge(row, mode, "mid")} onClick={(event) => event.stopPropagation()}>
                                                    {mode === "parent" ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => toggleGroup(group.key)}
                                                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-(--ink-soft) transition hover:border-(--brand) hover:text-(--brand)"
                                                            aria-label={expanded.has(group.key) ? t("stock.hideLocations") : t("stock.showLocations")}
                                                            title={expanded.has(group.key) ? t("stock.hideLocations") : t("stock.showLocations")}
                                                        >
                                                            {expanded.has(group.key) ? <ChevronsDownUp className="h-4 w-4" aria-hidden="true" /> : <ChevronsUpDown className="h-4 w-4" aria-hidden="true" />}
                                                        </button>
                                                    ) : (
                                                        renderCartControl(row)
                                                    )}
                                                </td>
                                                <td className="border border-(--line)/70 px-3 py-2.5 align-top" style={groupEdge(row, mode, "right")} onClick={(event) => event.stopPropagation()}>
                                                    <div className="flex items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => setHistoryRow(row)}
                                                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-(--ink-soft) shadow-sm transition hover:border-(--brand) hover:bg-[rgba(229,26,39,0.06)] hover:text-(--brand)"
                                                        aria-label={t("stock.historyOf")}
                                                        title={t("stock.historyOf")}
                                                    >
                                                        <History className="h-4 w-4" aria-hidden="true" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => onRequestFromRow(row)}
                                                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-(--ink-soft) shadow-sm transition hover:border-(--brand) hover:bg-[rgba(229,26,39,0.06)] hover:text-(--brand)"
                                                        aria-label={t("stock.requestDifferent")}
                                                        title={t("stock.requestDifferent")}
                                                    >
                                                        <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                                                    </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                        if (group.rows.length === 1) return renderRow(group.rows[0], "single");
                                        return (
                                            <Fragment key={group.key}>
                                                {renderRow(group.summary, "parent")}
                                                {expanded.has(group.key) ? group.rows.map((row) => renderRow(row, "child")) : null}
                                            </Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            {displayItems.map((entry) => {
                                if (entry.kind === "header") {
                                    return (
                                        <button
                                            key={entry.key}
                                            type="button"
                                            onClick={() => toggleSection(entry.key)}
                                            aria-expanded={!collapsedSections.has(entry.key)}
                                            className="col-span-full flex items-center gap-2 rounded-xl border border-(--line) bg-(--chip) px-4 py-2 text-start text-sm"
                                            style={{ marginInlineStart: entry.depth * 20 }}
                                        >
                                            <ChevronDown className={`h-4 w-4 text-(--ink-soft) transition ${collapsedSections.has(entry.key) ? "-rotate-90 rtl:rotate-90" : ""}`} aria-hidden="true" />
                                            <span className="font-semibold">{entry.label}</span>
                                            <span className="text-(--ink-soft)">
                                                {t("stock.headerSummary", { lines: tn("stock.lines", entry.count), qty: formatQty(entry.available) })}
                                            </span>
                                        </button>
                                    );
                                }
                                const group = entry.group;
                                const row = group.rows.length > 1 ? group.summary : group.rows[0];
                                const folded = group.rows.length > 1;
                                return (
                                <article key={group.key} className="rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)]">
                                    <div className="mb-3">{renderPatternImage(row, "large")}</div>
                                    <div className="flex items-start justify-between gap-2">
                                        <h3 className="text-base font-bold leading-snug">{row.productName}</h3>
                                        <button type="button" onClick={() => void copyName(row)} className="shrink-0 text-(--ink-soft) hover:text-(--brand)" aria-label={t("stock.copyName")} title={copyLabelOf(row)}>
                                            {copiedId === row.id ? <CheckCircle2 className="h-4 w-4 text-(--accent)" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                                        </button>
                                    </div>
                                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                        {row.brand ? (
                                            <span className="inline-flex items-center gap-1 rounded-full border border-(--ink) bg-(--ink) px-2.5 py-0.5 text-[13px] font-semibold text-white">
                                                <span className="text-[11px] font-medium uppercase tracking-wider opacity-60">{t("stock.brandLabel")}</span>
                                                {row.brand}
                                            </span>
                                        ) : null}
                                        {[row.pattern, row.country, row.lotYear && t("stock.lotYear", { year: row.lotYear })].filter(Boolean).map((chip) => (
                                            <span key={String(chip)} className="rounded-full bg-(--chip) px-2.5 py-1 text-xs font-semibold text-(--ink)">
                                                {chip}
                                            </span>
                                        ))}
                                    </div>
                                    <p className="mt-2 text-xs text-(--ink-soft)">{row.categoryName}</p>
                                    <p className="mt-1 text-xs text-(--ink-soft)">
                                        {row.location} · {row.companyName}
                                    </p>
<div className="flex flex-wrap items-center gap-x-1.5">
                                    {row.lotName ? (
                                        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-[rgba(229,26,39,0.25)] bg-[rgba(229,26,39,0.08)] px-2.5 py-0.5 text-[13px] font-semibold text-(--brand)">
                                            <span className="text-[11px] font-medium uppercase tracking-wider opacity-70">{t("stock.lotLabel")}</span>
                                            {row.lotName}
                                        </span>
                                    ) : null}
                                    {row.sku ? (
                                        <span className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-[rgba(15,23,42,0.2)] bg-[rgba(15,23,42,0.06)] px-2.5 py-0.5 text-[13px] font-semibold text-(--ink)">
                            <span className="text-[11px] font-medium uppercase tracking-wider opacity-70">{t("stock.skuLabel")}</span>
                            {row.sku}
                        </span>
                                    ) : null}
                                    </div>
                                    {folded ? (
                                        <ul className="mt-2 space-y-1.5 rounded-xl bg-(--chip)/50 p-2 text-sm">
                                            {group.rows.map((item) => (
                                                <li key={item.id} className="flex items-center justify-between gap-2">
                                                    <span className="min-w-0 truncate" title={item.location}>
                                                        {item.location} <span className="font-semibold text-(--accent)">· {formatQty(item.availableQty)}</span>
                                                    </span>
                                                    {renderCartControl(item)}
                                                </li>
                                            ))}
                                        </ul>
                                    ) : null}

                                    <div className="mt-3 grid grid-cols-3 gap-2 border-t border-(--line) pt-3 text-center">
                                        <div>
                                            <p className="text-[13px] text-(--ink-soft)">{t("stock.available")}</p>
                                            <p className="text-base font-bold text-(--accent)">{formatQty(row.availableQty)}</p>
                                        </div>
                                        <div>
                                            <p className="text-[13px] text-(--ink-soft)">{t("stock.onHand")}</p>
                                            <p className="text-base font-semibold">{formatQty(row.onHandQty)}</p>
                                        </div>
                                        <div>
                                            <p className="text-[13px] text-(--ink-soft)">{t("stock.reserved")}</p>
                                            <p className="text-base font-semibold">{formatQty(row.reservedQty)}</p>
                                        </div>
                                        <div>
                                            <p className="flex items-center gap-1.5 text-[13px] text-(--ink-soft)">{t("stock.incoming")}{shipButton(row)}</p>
                                            <p className="text-sm">{formatQty(row.incomingQty)}</p>
                                        </div>
                                        <div>
                                            <p className="text-[13px] text-(--ink-soft)">{t("stock.forecasted")}</p>
                                            <p className="text-sm">{formatQty(row.forecastedQty)}</p>
                                        </div>
                                    </div>

                                    <div className="mt-3 grid grid-cols-3 gap-2 border-t border-(--line) pt-3 text-center">
                                        <div>
                                            <p className="text-[13px] text-(--ink-soft)">{t("stock.retail")}</p>
                                            <p className="text-sm font-semibold">{formatMoney(row.retailPrice)}</p>
                                        </div>
                                        <div>
                                            <p className="text-[13px] text-(--ink-soft)">{t("stock.wholesale")}</p>
                                            <p className="text-sm font-semibold">{formatMoney(row.wholesalePrice)}</p>
                                        </div>
                                        <div>
                                            <p className="text-[13px] text-(--ink-soft)">{t("stock.special")}</p>
                                            <p className="text-sm font-semibold">{formatMoney(row.specialPrice)}</p>
                                        </div>
                                    </div>
                                    {showCosts ? (
                                        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-(--line) pt-3 text-center">
                                            <div>
                                                <p className="text-[13px] text-(--ink-soft)">{t("stock.realCostLot")}</p>
                                                <p className="text-sm">{formatMoney(row.realCostLot)}</p>
                                            </div>
                                            <div>
                                                <p className="text-[13px] text-(--ink-soft)">{t("stock.lotAvgCost")}</p>
                                                <p className="text-sm">{formatMoney(row.lotAverageCost)}</p>
                                            </div>
                                        </div>
                                    ) : null}

                                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-(--line) pt-3">
                                        {folded ? <span className="text-xs text-(--ink-soft)">{t("stock.addFromLocation")}</span> : renderCartControl(row)}
                                        <div className="flex items-center gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => setHistoryRow(row)}
                                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-(--ink-soft) shadow-sm transition hover:border-(--brand) hover:bg-[rgba(229,26,39,0.06)] hover:text-(--brand)"
                                            aria-label={t("stock.historyOf")}
                                            title={t("stock.historyOf")}
                                        >
                                            <History className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => onRequestFromRow(row)}
                                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-(--ink-soft) shadow-sm transition hover:border-(--brand) hover:bg-[rgba(229,26,39,0.06)] hover:text-(--brand)"
                                            aria-label={t("stock.requestDifferent")}
                                            title={t("stock.requestDifferent")}
                                        >
                                            <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                        </div>
                                    </div>
                                </article>
                                );
                            })}
                        </div>
                    )}
                </div>
            ) : null}

            {smartOpen ? (
                <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8" onClick={() => setSmartOpen(false)}>
                    <div className="w-full max-w-lg rounded-2xl border border-(--line) bg-(--card) p-6 shadow-xl" onClick={(event) => event.stopPropagation()}>
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h2 className="font-display text-xl">{t("stock.smartSearch")}</h2>
                                <p className="mt-1 text-sm text-(--ink-soft)">
                                    {t("stock.smartDescPre")}<span className="font-medium">{t("stock.smartAny")}</span>{t("stock.smartDescPost")}
                                </p>
                            </div>
                            <button type="button" onClick={() => setSmartOpen(false)} className="rounded-full p-1.5 text-(--ink-soft) hover:bg-(--chip)" aria-label={t("common.close")}>
                                <X className="h-4 w-4" aria-hidden="true" />
                            </button>
                        </div>

                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                            {SMART_FIELDS.map((field) => (
                                <label key={field.key} className="block">
                                    <span className="mb-1 block text-sm font-medium">{t(field.label)}</span>
                                    <Select2
                                        value={smartDraft[field.key]}
                                        onChange={(value) => setSmartDraft((current) => ({ ...current, [field.key]: value }))}
                                        options={[{ value: "", label: t("stock.any") }, ...(smartOptions?.[field.key] ?? [])]}
                                        loading={smartLoading}
                                        placeholder={t("stock.any")}
                                    />
                                </label>
                            ))}
                        </div>
                        {smartError ? <p className="mt-3 text-sm text-red-600">{smartError}</p> : null}

                        <div className="mt-5 flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setSmartPatternName(
                                        smartOptions?.pattern.find((option) => option.value === smartDraft.pattern)?.description ?? null
                                    );
                                    setSmartApplied(smartDraft);
                                    setSmartOpen(false);
                                }}
                                className="flex-1 rounded-xl bg-(--brand) px-4 py-2.5 text-sm font-medium text-white"
                            >
                                {t("common.apply")}
                            </button>
                            <button
                                type="button"
                                onClick={() => setSmartDraft(EMPTY_SMART_FILTERS)}
                                className="rounded-xl border border-(--line) bg-white px-4 py-2.5 text-sm text-(--ink-soft)"
                            >
                                {t("common.clear")}
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}

            {cartOpen && viewedCart ? (
                <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={() => setCartOpen(false)}>
                    <aside
                        className="flex h-full w-full max-w-md flex-col bg-(--card) shadow-xl"
                        onClick={(event) => event.stopPropagation()}
                        aria-label={t("stock.cart")}
                    >
                        <div className="flex items-center justify-between border-b border-(--line) px-5 py-4">
                            <h2 className="font-display text-xl">{t("stock.cartsTitle")}</h2>
                            <button type="button" onClick={() => setCartOpen(false)} className="rounded-full p-1.5 text-(--ink-soft) hover:bg-(--chip)" aria-label={t("stock.closeCart")}>
                                <X className="h-4 w-4" aria-hidden="true" />
                            </button>
                        </div>

                        <div className="border-b border-(--line) px-5 py-3">
                            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t("stock.yourCarts")}>
                                {carts.map((item) => {
                                    const count = item.lines.reduce((sum, line) => sum + line.qty, 0);
                                    const viewing = item.id === viewedCart.id;
                                    const isActive = item.id === activeCartId;
                                    return (
                                        <button
                                            key={item.id}
                                            type="button"
                                            role="tab"
                                            aria-selected={viewing}
                                            onClick={() => {
                                                setViewedCartId(item.id);
                                                setCustomerMissing(false);
                                                setSubmitError(null);
                                            }}
                                            className={`inline-flex max-w-44 items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${viewing ? "border-(--brand) bg-(--brand) text-white" : "border-(--line) bg-white hover:bg-(--chip)"}`}
                                            title={isActive ? t("stock.cartActiveTitle", { name: cartLabel(item) }) : cartLabel(item)}
                                        >
                                            <span className={`h-2 w-2 shrink-0 rounded-full ${isActive ? "bg-(--accent) ring-2 ring-white/70" : "bg-transparent"}`} aria-hidden="true" />
                                            <span className="truncate">{cartLabel(item)}</span>
                                            {count > 0 ? <span className={`rounded-full px-1.5 text-xs font-semibold ${viewing ? "bg-white text-(--brand)" : "bg-(--chip)"}`}>{count}</span> : null}
                                        </button>
                                    );
                                })}
                                <button
                                    type="button"
                                    onClick={() => {
                                        addCart();
                                        setSubmitError(null);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-(--line) bg-white px-3 py-1 text-sm font-medium text-(--brand) hover:bg-(--chip)"
                                >
                                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                    {t("stock.newCart")}
                                </button>
                            </div>
                            <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
                                {viewedCart.id === activeCartId ? (
                                    <span className="inline-flex items-center gap-1 font-medium text-(--accent)">
                                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> {t("stock.activeCartNote")}
                                    </span>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => setActiveCartId(viewedCart.id)}
                                        className="rounded-lg border border-(--accent) px-2.5 py-1 font-medium text-(--accent) hover:bg-[rgba(74,184,72,0.1)]"
                                    >
                                        {t("stock.setActiveCart")}
                                    </button>
                                )}
                                {carts.length > 1 ? (
                                    <button type="button" onClick={() => deleteCart(viewedCart.id)} disabled={submitting} className="text-(--ink-soft) hover:text-red-600">
                                        {t("stock.deleteCart")}
                                    </button>
                                ) : null}
                            </div>
                        </div>

                        <div className="border-b border-(--line) bg-(--chip)/40 px-5 py-3">
                            <label className="block">
                                <span className="mb-1 flex items-center gap-1 text-sm font-semibold">
                                    {t("common.customer")} <span className="text-(--brand)" aria-hidden="true">*</span>
                                    <span className="text-xs font-normal text-(--ink-soft)">{t("stock.customerRequired")}</span>
                                </span>
                                {viewedCart.editOrderId ? (
                                    <div className="rounded-xl border border-(--line) bg-white px-3 py-2 text-sm">
                                        <span className="font-medium">{viewedCart.customerName}</span>
                                        <span className="ms-2 text-xs text-(--ink-soft)">{t("stock.editing", { name: viewedCart.editOrderName ?? "" })}</span>
                                    </div>
                                ) : (
                                <div className={`rounded-xl ${customerMissing && !viewedCart.customerId ? "ring-2 ring-red-500" : ""}`}>
                                    <Select2
                                        value={viewedCart.customerId}
                                        onChange={(value) => {
                                            updateCart(viewedCart.id, {
                                                customerId: value,
                                                customerName: customers.find((option) => option.value === value)?.label ?? "",
                                            });
                                            setCustomerMissing(false);
                                        }}
                                        options={customers}
                                        loading={customersLoading}
                                        placeholder={t("stock.selectCustomer")}
                                    />
                                </div>
                                )}
                                {customerMissing && !viewedCart.customerId ? <span className="mt-1 block text-xs text-red-600">{t("stock.chooseCustomer")}</span> : null}
                            </label>

                            <div className="mt-3">
                                <span className="mb-1 flex items-center gap-1 text-sm font-semibold">
                                    {t("stock.invoicingType")} <span className="text-(--brand)" aria-hidden="true">*</span>
                                </span>
                                <div
                                    role="radiogroup"
                                    aria-label={t("stock.invoicingType")}
                                    className={`grid grid-cols-2 gap-2 rounded-xl ${invoicingMissing && !viewedCart.invoicingType ? "ring-2 ring-red-500" : ""}`}
                                >
                                    {(["cash", "credit"] as const).map((type) => {
                                        const on = viewedCart.invoicingType === type;
                                        return (
                                            <button
                                                key={type}
                                                type="button"
                                                role="radio"
                                                aria-checked={on}
                                                onClick={() => {
                                                    updateCart(viewedCart.id, { invoicingType: type });
                                                    setInvoicingMissing(false);
                                                }}
                                                className={`rounded-xl border px-3 py-2 text-sm font-medium transition ${on ? "border-(--brand) bg-(--brand) text-white" : "border-(--line) bg-white text-(--ink) hover:bg-(--chip)"}`}
                                            >
                                                {type === "cash" ? t("stock.cash") : t("stock.credit")}
                                            </button>
                                        );
                                    })}
                                </div>
                                {invoicingMissing && !viewedCart.invoicingType ? <span className="mt-1 block text-xs text-red-600">{t("stock.chooseInvoicing")}</span> : null}
                            </div>
                        </div>

                        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
                            {viewedLines.length === 0 ? (
                                <p className="text-sm text-(--ink-soft)">
                                    {viewedCart.id === activeCartId ? t("stock.cartEmptyActive") : t("stock.cartEmptyInactive")}
                                </p>
                            ) : (
                                viewedLines.map((line) => (
                                    <div key={line.quantId} className="rounded-xl border border-(--line) bg-white p-3">
                                        <div className="flex items-start justify-between gap-2">
                                            <p className="text-sm font-medium leading-snug">{line.productName}</p>
                                            <button type="button" onClick={() => setCartLineQty(line.quantId, 0)} className="shrink-0 text-(--ink-soft) hover:text-red-600" aria-label={t("stock.remove")}>
                                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                        </div>
                                        <p className="mt-0.5 text-xs text-(--ink-soft)">
                                            {[line.lotName, line.companyName, line.location].filter(Boolean).join(" · ")}
                                        </p>
                                        <div className="mt-2 flex items-center justify-between">
                                            <div className="inline-flex items-center rounded-lg border border-(--line)">
                                                <button type="button" onClick={() => setCartLineQty(line.quantId, line.qty - 1)} className="px-2 py-1" aria-label={t("stock.decreaseQty")}>
                                                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                                                </button>
                                                <input
                                                    type="number"
                                                    min={1}
                                                    max={line.orderLineId ? undefined : Math.floor(line.availableQty)}
                                                    value={line.qty}
                                                    onChange={(event) => setCartLineQty(line.quantId, Number(event.target.value))}
                                                    className="w-14 border-x border-(--line) py-1 text-center text-sm"
                                                    aria-label={t("stock.quantity")}
                                                />
                                                <button
                                                    type="button"
                                                    disabled={!line.orderLineId && line.qty >= Math.floor(line.availableQty)}
                                                    onClick={() => setCartLineQty(line.quantId, line.qty + 1)}
                                                    className="px-2 py-1 disabled:opacity-40"
                                                    aria-label={t("stock.increaseQty")}
                                                >
                                                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                                </button>
                                            </div>
                                            <span className="text-xs text-(--ink-soft)">{line.orderLineId ? t("stock.onQuotation") : t("stock.ofAvailable", { qty: formatQty(line.availableQty) })}</span>
                                        </div>
                                        {(() => {
                                            const overridden = typeof line.priceUnit === "number";
                                            const unit = overridden ? (line.priceUnit as number) : line.retailPrice;
                                            const commit = () => {
                                                setCartLinePrice(line.quantId, priceDraft);
                                                setPriceEditId(null);
                                            };
                                            return (
                                                <div className="mt-3 rounded-lg bg-(--chip)/50 px-3 py-2">
                                                    <div className="flex items-center justify-between gap-3">
                                                        <span className="text-xs font-medium text-(--ink-soft)">{t("docs.lineUnitPrice")}</span>
                                                        {priceEditId === line.quantId ? (
                                                            <div className="flex items-center gap-1.5">
                                                                <div className="flex items-center overflow-hidden rounded-lg border border-(--brand)/60 bg-white shadow-sm ring-2 ring-(--brand)/15">
                                                                    <input
                                                                        type="number"
                                                                        min={0}
                                                                        step="any"
                                                                        inputMode="decimal"
                                                                        autoFocus
                                                                        value={priceDraft}
                                                                        onChange={(event) => setPriceDraft(event.target.value)}
                                                                        onKeyDown={(event) => {
                                                                            if (event.key === "Enter") commit();
                                                                            if (event.key === "Escape") setPriceEditId(null);
                                                                        }}
                                                                        placeholder="0.00"
                                                                        className="w-24 bg-transparent px-2.5 py-1.5 text-end text-sm font-semibold tabular-nums text-(--ink) outline-none"
                                                                        aria-label={t("docs.lineUnitPrice")}
                                                                    />
                                                                </div>
                                                                <button type="button" onClick={commit} className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-(--brand) text-white shadow-sm transition hover:brightness-110" aria-label={t("stock.applyPrice")} title={t("common.apply")}>
                                                                    <Check className="h-4 w-4" aria-hidden="true" />
                                                                </button>
                                                                <button type="button" onClick={() => setPriceEditId(null)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-(--ink-soft) transition hover:bg-(--chip)" aria-label={t("common.cancel")} title={t("common.cancel")}>
                                                                    <X className="h-4 w-4" aria-hidden="true" />
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <div className="flex items-center gap-1.5">
                                                                <span className="text-sm font-semibold tabular-nums text-(--ink)">{unit === null ? t("stock.perPricelist") : formatMoney(unit)}</span>
                                                                {overridden ? (
                                                                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">{t("stock.custom")}</span>
                                                                ) : unit !== null ? (
                                                                    <span className="text-[11px] text-(--ink-soft)">{line.orderLineId ? t("stock.onOrder") : t("stock.retailTag")}</span>
                                                                ) : null}
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setPriceDraft(unit === null ? "" : String(unit));
                                                                        setPriceEditId(line.quantId);
                                                                    }}
                                                                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-(--ink-soft)/60 transition hover:bg-white hover:text-(--ink)"
                                                                    aria-label={t("stock.changePrice")}
                                                                    title={t("stock.changePrice")}
                                                                >
                                                                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                                                </button>
                                                            </div>
                                                        )}
                                                    </div>
                                                    {unit !== null ? (
                                                        <div className="mt-1 flex items-center justify-between text-xs text-(--ink-soft)">
                                                            <span>
                                                                {formatQty(line.qty)} × {formatMoney(unit)}
                                                                {overridden && !line.orderLineId ? (
                                                                    <>
                                                                        {" · "}
                                                                        <button type="button" onClick={() => setCartLinePrice(line.quantId, "")} className="text-(--brand) hover:underline">
                                                                            {t("stock.resetPrice")}
                                                                        </button>
                                                                    </>
                                                                ) : null}
                                                            </span>
                                                            <span className="text-sm font-semibold text-(--ink)">{formatMoney(unit * line.qty)}</span>
                                                        </div>
                                                    ) : null}
                                                </div>
                                            );
                                        })()}
                                    </div>
                                ))
                            )}
                        </div>

                        {viewedLines.length > 0 ? (
                            <div className="space-y-3 border-t border-(--line) px-5 py-4">
                                <div className="flex items-center justify-between text-sm">
                                    <span className="text-(--ink-soft)">{tn("stock.items", viewedCount)}</span>
                                    {viewedRetailTotal > 0 ? (
                                        <span className="font-medium">{t("stock.estTotal", { amount: formatMoney(viewedRetailTotal) })}</span>
                                    ) : null}
                                </div>
                                {submitError ? <p className="text-sm text-red-600">{submitError}</p> : null}
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => void (viewedCart.editOrderId ? handleSaveQuotation() : handleCreateQuotation())}
                                        disabled={submitting}
                                        className="flex-1 rounded-xl bg-(--brand) px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                                    >
                                        {viewedCart.editOrderId ? (submitting ? t("stock.saving") : t("stock.saveChanges")) : submitting ? t("stock.creating") : t("stock.createOrder")}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => updateCart(viewedCart.id, { lines: [] })}
                                        disabled={submitting}
                                        className="rounded-xl border border-(--line) bg-white px-3 py-2.5 text-sm text-(--ink-soft)"
                                    >
                                        {t("common.clear")}
                                    </button>
                                </div>
                                <p className="text-xs text-(--ink-soft)">
                                    {t("stock.cartNote")}
                                </p>
                            </div>
                        ) : submitError ? (
                            <p className="border-t border-(--line) px-5 py-3 text-sm text-red-600">{submitError}</p>
                        ) : null}
                    </aside>
                </div>
            ) : null}

            {pendingAdd ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setPendingAdd(null)}>
                    <div className="w-full max-w-sm rounded-2xl bg-(--card) p-5 shadow-xl" onClick={(event) => event.stopPropagation()} role="dialog" aria-label={t("stock.chooseActiveCart")}>
                        <h2 className="font-display text-lg">{t("stock.whichCart")}</h2>
                        <p className="mt-1 text-sm text-(--ink-soft)">
                            {t("stock.pickCartPre", { carts: tn("stock.carts", carts.length) })}<span className="font-medium text-(--ink)">{pendingAdd.row.productName}</span>{t("stock.pickCartPost")}
                        </p>
                        <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto">
                            {carts.map((item) => {
                                const count = item.lines.reduce((sum, line) => sum + line.qty, 0);
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => chooseActiveCart(item.id)}
                                        className="flex w-full items-center justify-between rounded-xl border border-(--line) bg-white px-3 py-2 text-start text-sm hover:bg-(--chip)"
                                    >
                                        <span className="truncate font-medium">{cartLabel(item)}</span>
                                        <span className="shrink-0 text-xs text-(--ink-soft)">{tn("stock.items", count)}</span>
                                    </button>
                                );
                            })}
                        </div>
                        <div className="mt-3 flex items-center justify-between">
                            <button type="button" onClick={chooseNewCart} className="inline-flex items-center gap-1 text-sm font-medium text-(--brand)">
                                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> {t("stock.newCart")}
                            </button>
                            <button type="button" onClick={() => setPendingAdd(null)} className="rounded-xl px-3 py-1.5 text-sm text-(--ink-soft) hover:bg-(--chip)">
                                {t("common.cancel")}
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
            {incomingRow ? <IncomingShipmentsModal row={incomingRow} onClose={() => setIncomingRow(null)} /> : null}
            {historyRow ? <ProductHistoryModal row={historyRow} onClose={() => setHistoryRow(null)} /> : null}
            {imageRow && imageRow.patternId !== null && patternImages[imageRow.patternId] ? (
                <ProductImageModal row={imageRow} src={patternImages[imageRow.patternId]} onClose={() => setImageRow(null)} />
            ) : null}
        </div>
    );
}
