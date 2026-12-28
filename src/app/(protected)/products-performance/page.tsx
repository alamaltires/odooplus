"use client";

import { Fragment, FormEvent, UIEvent, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, Search, TrendingUp, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { Select2 } from "@/components/select2";
import { resolveExactNameMatch } from "@/lib/combobox-match";
import { PurchaseOrderCheckModal } from "@/components/po-check-modal";
import { writeWorkbook } from "@/lib/client-activity";
import {
    getProductBrands,
    getProductCategories,
    getProductOrigins,
    getRimDiameters,
    getTireDimensionOptions,
    getProducts,
    getProductsPerformanceReport,
    searchPurchaseOrders,
} from "@/lib/client-odoo";

type Category = {
    id: number;
    name: string;
    model: "product.public.category" | "product.category";
};

type Brand = {
    id: number;
    name: string;
};

type PurchaseOrderOption = {
    id: number;
    name: string;
    vendorName: string;
    dateOrder: string;
    /** First receipt date; empty until the order has been received. */
    receiveDate: string;
};

type ProductOption = {
    id: number;
    name: string;
};

type WarehouseStock = {
    warehouseId: number;
    warehouseName: string;
    quantity: number;
};

type ReportRow = {
    productId: number;
    productName: string;
    brandName: string;
    categoryName: string;
    lots: string[];
    soldQty: number;
    salesValue: number;
    averageSellingPrice: number;
    purchasedQty: number;
    averagePurchasePrice: number;
    purchaseValue: number;
    totalStock: number;
    stockValue: number;
    stockByWarehouse: WarehouseStock[];
    /** Purchase order mode: measured at this order's own unit cost. */
    unitCost?: number;
    soldCost?: number;
    soldMargin?: number;
    soldMarginPercent?: number;
    stockCost?: number;
    stockSellValue?: number | null;
    stockMargin?: number | null;
};

type OrderCheck = {
    lines: Array<{ productId: number; productName: string; ordered: number; received: number; unitCost: number; soldGross: number; returned: number; sold: number; left: number; other: number }>;
    sales: Array<{ orderId: number; orderName: string; customer: string; date: string; state: string; productName: string; qty: number; unitPrice: number; value: number }>;
};

type OrderMargin = {
    sold: { qty: number; sales: number; cost: number; margin: number; marginPercent: number };
    stock: { qty: number; cost: number; pricedQty: number; pricedCost: number; sellValue: number; margin: number; marginPercent: number; unpricedQty: number; unpricedCost: number };
};

type PurchaseOrderDetails = {
    name: string;
    vendorName: string;
    vendorReference: string;
    confirmationDate: string;
    expectedArrival: string;
    arrival: string;
    deliverTo: string;
};

type Report = {
    startDate: string;
    endDate: string;
    currencyCode: string;
    matchedProductCount: number;
    rows: ReportRow[];
    totals: { soldQty: number; salesValue: number; purchasedQty: number; purchaseValue: number; totalStock: number; stockValue: number };
    unconvertedCurrencyCodes: string[];
    purchaseOrderDetails: PurchaseOrderDetails | null;
    orderMargin: OrderMargin | null;
    orderCheck: OrderCheck | null;
};

type SortColumn =
    | "productName"
    | "soldQty"
    | "averageSellingPrice"
    | "salesValue"
    | "purchasedQty"
    | "averagePurchasePrice"
    | "purchaseValue"
    | "totalStock"
    | "stockValue";
type SortDirection = "asc" | "desc";

function todayISO() {
    return new Date().toISOString().slice(0, 10);
}

function formatNumber(value: number) {
    return value.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatCurrency(value: number, currencyCode: string) {
    return `${currencyCode} ${formatNumber(value)}`;
}

/** Counts up to `value` when it appears or changes. */
function CountUp({ value, format }: { value: number; format: (value: number) => string }) {
    const [shown, setShown] = useState(0);
    useEffect(() => {
        const start = performance.now();
        const duration = 700;
        let frame = 0;
        const tick = (now: number) => {
            const progress = Math.min(1, (now - start) / duration);
            setShown(value * (1 - Math.pow(1 - progress, 3)));
            if (progress < 1) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [value]);
    return <>{format(shown)}</>;
}

/** Progress bar that grows from 0 to `percent`. */
function BarFill({ percent }: { percent: number }) {
    const [width, setWidth] = useState(0);
    useEffect(() => {
        const frame = requestAnimationFrame(() => setWidth(percent));
        return () => cancelAnimationFrame(frame);
    }, [percent]);
    return <div className="h-full rounded-full bg-(--brand) transition-[width] duration-700 ease-out" style={{ width: `${width}%` }} />;
}

const CARD_MOTION = "transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_28px_rgba(8,23,41,0.1)]";
const cardStyle = (index: number) => ({ animation: "dash-rise 0.5s ease-out both", animationDelay: `${index * 60}ms` });

function formatDateTime(value: string) {
    return value ? value.replace("T", " ") : "-";
}

const SEARCH_PAGE_SIZE = 20;
const MIN_SEARCH_QUERY_LENGTH = 3;
const MAX_SELECTED_PRODUCTS = 20;
const SCROLL_LOAD_MORE_THRESHOLD_PX = 48;

function sanitizeFileName(value: string) {
    return (
        value
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "report"
    );
}

export default function ProductsPerformancePage() {
    const { user } = useAuth();
    const hasLoadedCategoriesRef = useRef(false);
    const hasLoadedBrandsRef = useRef(false);

    const [categories, setCategories] = useState<Category[]>([]);
    const [categoriesLoading, setCategoriesLoading] = useState(true);
    const [categoriesError, setCategoriesError] = useState<string | null>(null);
    const [categoryQuery, setCategoryQuery] = useState("");
    const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
    const [selectedCategories, setSelectedCategories] = useState<Category[]>([]);

    const [origins, setOrigins] = useState<Array<{ id: number; name: string }>>([]);
    const [originsLoading, setOriginsLoading] = useState(true);
    const [originQuery, setOriginQuery] = useState("");
    const [originMenuOpen, setOriginMenuOpen] = useState(false);
    const [selectedOrigins, setSelectedOrigins] = useState<Array<{ id: number; name: string }>>([]);
    const [rims, setRims] = useState<Array<{ id: number; name: string }>>([]);
    const [rimsLoading, setRimsLoading] = useState(true);
    const [rimQuery, setRimQuery] = useState("");
    const [rimMenuOpen, setRimMenuOpen] = useState(false);
    const [selectedRims, setSelectedRims] = useState<Array<{ id: number; name: string }>>([]);
    // Tire width and aspect ratio: options are the distinct values found in Odoo (id = the value to filter by).
    const [widths, setWidths] = useState<Array<{ id: string; name: string }>>([]);
    const [widthsLoading, setWidthsLoading] = useState(true);
    const [widthQuery, setWidthQuery] = useState("");
    const [widthMenuOpen, setWidthMenuOpen] = useState(false);
    const [selectedWidths, setSelectedWidths] = useState<Array<{ id: string; name: string }>>([]);
    const [ratios, setRatios] = useState<Array<{ id: string; name: string }>>([]);
    const [ratiosLoading, setRatiosLoading] = useState(true);
    const [ratioQuery, setRatioQuery] = useState("");
    const [ratioMenuOpen, setRatioMenuOpen] = useState(false);
    const [selectedRatios, setSelectedRatios] = useState<Array<{ id: string; name: string }>>([]);

    const [brands, setBrands] = useState<Brand[]>([]);
    const [brandsLoading, setBrandsLoading] = useState(true);
    const [brandsError, setBrandsError] = useState<string | null>(null);
    const [brandQuery, setBrandQuery] = useState("");
    const [brandMenuOpen, setBrandMenuOpen] = useState(false);
    const [selectedBrand, setSelectedBrand] = useState<Brand | null>(null);

    const [poQuery, setPoQuery] = useState("");
    const [poActivated, setPoActivated] = useState(false);
    const [poMenuOpen, setPoMenuOpen] = useState(false);
    const [poResults, setPoResults] = useState<PurchaseOrderOption[]>([]);
    const [poLoading, setPoLoading] = useState(false);
    const [poLoadingMore, setPoLoadingMore] = useState(false);
    const [poOffset, setPoOffset] = useState(0);
    const [poHasMore, setPoHasMore] = useState(false);
    const [selectedPurchaseOrder, setSelectedPurchaseOrder] = useState<PurchaseOrderOption | null>(null);

    const [productQuery, setProductQuery] = useState("");
    const [productActivated, setProductActivated] = useState(false);
    const [productMenuOpen, setProductMenuOpen] = useState(false);
    const [productResults, setProductResults] = useState<ProductOption[]>([]);
    const [productLoading, setProductLoading] = useState(false);
    const [productLoadingMore, setProductLoadingMore] = useState(false);
    const [productOffset, setProductOffset] = useState(0);
    const [productHasMore, setProductHasMore] = useState(false);
    const [selectedProducts, setSelectedProducts] = useState<ProductOption[]>([]);
    const [poCheckOpen, setPoCheckOpen] = useState(false);

    const [startDate, setStartDate] = useState(() => {
        const now = new Date();
        now.setMonth(now.getMonth() - 1);
        return now.toISOString().slice(0, 10);
    });
    const [endDate, setEndDate] = useState(todayISO);
    const [dateBasis, setDateBasis] = useState<"order" | "transaction">("order");

    const [report, setReport] = useState<Report | null>(null);
    const [reportLoading, setReportLoading] = useState(false);
    const [reportError, setReportError] = useState<string | null>(null);

    const [cardsByBrand, setCardsByBrand] = useState(false);
    const [tableByBrand, setTableByBrand] = useState(false);
    const [collapsedBrands, setCollapsedBrands] = useState<Set<string>>(new Set());
    const [tableSearch, setTableSearch] = useState("");
    const [sortColumn, setSortColumn] = useState<SortColumn>("soldQty");
    const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
    const [expandedProductIds, setExpandedProductIds] = useState<Set<number>>(new Set());
    const [exportLoading, setExportLoading] = useState<"csv" | "xlsx" | null>(null);

    // Totals per brand (sorted by sales value) to compare how the brands perform.
    const brandStats = useMemo(() => {
        const byBrand = new Map<string, { brand: string; products: number; soldQty: number; salesValue: number; purchasedQty: number; purchaseValue: number; totalStock: number; stockValue: number }>();
        for (const row of report?.rows ?? []) {
            const brand = row.brandName?.trim() || "No brand";
            const entry = byBrand.get(brand) ?? { brand, products: 0, soldQty: 0, salesValue: 0, purchasedQty: 0, purchaseValue: 0, totalStock: 0, stockValue: 0 };
            entry.products += 1;
            entry.soldQty += row.soldQty;
            entry.salesValue += row.salesValue;
            entry.purchasedQty += row.purchasedQty;
            entry.purchaseValue += row.purchaseValue;
            entry.totalStock += row.totalStock;
            entry.stockValue += row.stockValue;
            byBrand.set(brand, entry);
        }
        return Array.from(byBrand.values()).sort((a, b) => b.salesValue - a.salesValue || a.brand.localeCompare(b.brand));
    }, [report]);

    useEffect(() => {
        async function loadCategories() {
            if (!user) {
                hasLoadedCategoriesRef.current = false;
                setCategoriesLoading(false);
                return;
            }

            if (hasLoadedCategoriesRef.current) {
                setCategoriesLoading(false);
                return;
            }

            hasLoadedCategoriesRef.current = true;

            try {
                const data = await getProductCategories();
                setCategories(data.categories.filter((category) => category.model === "product.category"));
            } catch (loadError) {
                setCategoriesError(
                    loadError instanceof Error ? loadError.message : "Failed to load product categories."
                );
            } finally {
                setCategoriesLoading(false);
            }
        }

        void loadCategories();
    }, [user]);

    useEffect(() => {
        if (!user) return;
        getTireDimensionOptions("width")
            .then((data) => setWidths(data.options.map((option) => ({ id: option.value, name: option.label }))))
            .catch(() => setWidths([]))
            .finally(() => setWidthsLoading(false));
        getTireDimensionOptions("ratio")
            .then((data) => setRatios(data.options.map((option) => ({ id: option.value, name: option.label }))))
            .catch(() => setRatios([]))
            .finally(() => setRatiosLoading(false));
    }, [user]);

    useEffect(() => {
        if (!user) return;
        getRimDiameters()
            .then((data) => setRims(data.rimDiameters))
            .catch(() => setRims([]))
            .finally(() => setRimsLoading(false));
    }, [user]);

    useEffect(() => {
        if (!user) return;
        getProductOrigins()
            .then((data) => setOrigins(data.origins))
            .catch(() => setOrigins([]))
            .finally(() => setOriginsLoading(false));
    }, [user]);

    useEffect(() => {
        async function loadBrands() {
            if (!user) {
                hasLoadedBrandsRef.current = false;
                setBrandsLoading(false);
                return;
            }

            if (hasLoadedBrandsRef.current) {
                setBrandsLoading(false);
                return;
            }

            hasLoadedBrandsRef.current = true;

            try {
                const data = await getProductBrands();
                setBrands(data.brands);
            } catch (loadError) {
                setBrandsError(loadError instanceof Error ? loadError.message : "Failed to load product brands.");
            } finally {
                setBrandsLoading(false);
            }
        }

        void loadBrands();
    }, [user]);

    useEffect(() => {
        if (!poActivated) {
            return;
        }

        const trimmedQuery = poQuery.trim();
        if (trimmedQuery.length < MIN_SEARCH_QUERY_LENGTH) {
            setPoResults([]);
            setPoHasMore(false);
            setPoOffset(0);
            return;
        }

        const debounceId = window.setTimeout(() => {
            setPoLoading(true);
            searchPurchaseOrders({ query: trimmedQuery, limit: SEARCH_PAGE_SIZE, offset: 0 })
                .then((data) => {
                    setPoResults(data.purchaseOrders);
                    setPoHasMore(data.hasMore);
                    setPoOffset(data.purchaseOrders.length);
                })
                .catch(() => {
                    setPoResults([]);
                    setPoHasMore(false);
                })
                .finally(() => setPoLoading(false));
        }, 250);

        return () => window.clearTimeout(debounceId);
    }, [poActivated, poQuery]);

    function loadMorePurchaseOrders() {
        const trimmedQuery = poQuery.trim();
        if (poLoading || poLoadingMore || !poHasMore || trimmedQuery.length < MIN_SEARCH_QUERY_LENGTH) {
            return;
        }

        setPoLoadingMore(true);
        searchPurchaseOrders({ query: trimmedQuery, limit: SEARCH_PAGE_SIZE, offset: poOffset })
            .then((data) => {
                setPoResults((current) => [...current, ...data.purchaseOrders]);
                setPoHasMore(data.hasMore);
                setPoOffset((current) => current + data.purchaseOrders.length);
            })
            .catch(() => setPoHasMore(false))
            .finally(() => setPoLoadingMore(false));
    }

    function handlePoResultsScroll(event: UIEvent<HTMLUListElement>) {
        const target = event.currentTarget;
        if (target.scrollHeight - target.scrollTop - target.clientHeight < SCROLL_LOAD_MORE_THRESHOLD_PX) {
            loadMorePurchaseOrders();
        }
    }

    useEffect(() => {
        if (!productActivated) {
            return;
        }

        const trimmedQuery = productQuery.trim();
        if (trimmedQuery.length < MIN_SEARCH_QUERY_LENGTH) {
            setProductResults([]);
            setProductHasMore(false);
            setProductOffset(0);
            return;
        }

        const debounceId = window.setTimeout(() => {
            setProductLoading(true);
            getProducts({ query: trimmedQuery, limit: SEARCH_PAGE_SIZE, offset: 0, bySearchName: true })
                .then((data) => {
                    setProductResults(data.products);
                    setProductHasMore(data.hasMore);
                    setProductOffset(data.products.length);
                })
                .catch(() => {
                    setProductResults([]);
                    setProductHasMore(false);
                })
                .finally(() => setProductLoading(false));
        }, 250);

        return () => window.clearTimeout(debounceId);
    }, [productActivated, productQuery]);

    function loadMoreProducts() {
        const trimmedQuery = productQuery.trim();
        if (productLoading || productLoadingMore || !productHasMore || trimmedQuery.length < MIN_SEARCH_QUERY_LENGTH) {
            return;
        }

        setProductLoadingMore(true);
        getProducts({ query: trimmedQuery, limit: SEARCH_PAGE_SIZE, offset: productOffset, bySearchName: true })
            .then((data) => {
                setProductResults((current) => [...current, ...data.products]);
                setProductHasMore(data.hasMore);
                setProductOffset((current) => current + data.products.length);
            })
            .catch(() => setProductHasMore(false))
            .finally(() => setProductLoadingMore(false));
    }

    function handleProductResultsScroll(event: UIEvent<HTMLUListElement>) {
        const target = event.currentTarget;
        if (target.scrollHeight - target.scrollTop - target.clientHeight < SCROLL_LOAD_MORE_THRESHOLD_PX) {
            loadMoreProducts();
        }
    }

    const filteredCategories = useMemo(() => {
        if (!categoryQuery.trim()) {
            return categories;
        }

        const query = categoryQuery.toLowerCase();
        return categories.filter((category) => category.name.toLowerCase().includes(query));
    }, [categoryQuery, categories]);

    const filteredOrigins = useMemo(() => {
        const query = originQuery.trim().toLowerCase();
        return query ? origins.filter((origin) => origin.name.toLowerCase().includes(query)) : origins;
    }, [originQuery, origins]);

    const filteredRims = useMemo(() => {
        const query = rimQuery.trim().toLowerCase();
        return query ? rims.filter((rim) => rim.name.toLowerCase().includes(query)) : rims;
    }, [rimQuery, rims]);

    const filteredWidths = useMemo(() => {
        const query = widthQuery.trim().toLowerCase();
        return query ? widths.filter((item) => item.name.toLowerCase().includes(query)) : widths;
    }, [widthQuery, widths]);

    const filteredRatios = useMemo(() => {
        const query = ratioQuery.trim().toLowerCase();
        return query ? ratios.filter((item) => item.name.toLowerCase().includes(query)) : ratios;
    }, [ratioQuery, ratios]);

    const filteredBrands = useMemo(() => {
        if (!brandQuery.trim()) {
            return brands;
        }

        const query = brandQuery.toLowerCase();
        return brands.filter((brand) => brand.name.toLowerCase().includes(query));
    }, [brandQuery, brands]);

    // Typed-but-unclicked text still counts as intent to filter — it gets
    // resolved to a match (or dropped) inside handleGenerate, so the button
    // shouldn't be disabled just because the user never clicked a dropdown row.
    const hasAnyScanner = Boolean(
        selectedPurchaseOrder ||
        selectedProducts.length > 0 ||
        selectedBrand ||
        selectedCategories.length > 0 ||
        selectedOrigins.length > 0 ||
        selectedRims.length > 0 ||
        selectedWidths.length > 0 ||
        selectedRatios.length > 0 ||
        poQuery.trim() ||
        productQuery.trim() ||
        brandQuery.trim() ||
        categoryQuery.trim()
    );

    const filteredSortedRows = useMemo(() => {
        if (!report) {
            return [];
        }

        const query = tableSearch.trim().toLowerCase();
        const filtered = query
            ? report.rows.filter(
                  (row) =>
                      row.productName.toLowerCase().includes(query) ||
                      row.brandName.toLowerCase().includes(query) ||
                      row.categoryName.toLowerCase().includes(query)
              )
            : report.rows;

        const sorted = [...filtered].sort((a, b) => {
            if (sortColumn === "productName") {
                return a.productName.localeCompare(b.productName);
            }

            return a[sortColumn] - b[sortColumn];
        });

        return sortDirection === "asc" ? sorted : sorted.reverse();
    }, [report, sortColumn, sortDirection, tableSearch]);

    // Rows with a header per brand (sorted by sales value) carrying that brand's totals.
    const tableItems = useMemo(() => {
        type Row = (typeof filteredSortedRows)[number];
        type Item =
            | { type: "row"; row: Row }
            | { type: "group"; brand: string; rows: Row[]; soldQty: number; salesValue: number; purchasedQty: number; purchaseValue: number; totalStock: number; stockValue: number };
        if (!tableByBrand) return filteredSortedRows.map((row): Item => ({ type: "row", row }));
        const groups = new Map<string, Row[]>();
        for (const row of filteredSortedRows) {
            const brand = row.brandName?.trim() || "No brand";
            groups.set(brand, [...(groups.get(brand) ?? []), row]);
        }
        const sum = (rows: Row[], key: "soldQty" | "salesValue" | "purchasedQty" | "purchaseValue" | "totalStock" | "stockValue") => rows.reduce((total, row) => total + row[key], 0);
        const items: Item[] = [];
        const ordered = Array.from(groups.entries()).sort((a, b) => sum(b[1], "salesValue") - sum(a[1], "salesValue") || a[0].localeCompare(b[0]));
        for (const [brand, rows] of ordered) {
            items.push({
                type: "group",
                brand,
                rows,
                soldQty: sum(rows, "soldQty"),
                salesValue: sum(rows, "salesValue"),
                purchasedQty: sum(rows, "purchasedQty"),
                purchaseValue: sum(rows, "purchaseValue"),
                totalStock: sum(rows, "totalStock"),
                stockValue: sum(rows, "stockValue"),
            });
            if (!collapsedBrands.has(brand)) for (const row of rows) items.push({ type: "row", row });
        }
        return items;
    }, [filteredSortedRows, tableByBrand, collapsedBrands]);

    const exportFileName = useMemo(() => {
        const parts = [
            selectedPurchaseOrder?.name,
            selectedProducts.length > 0 ? (selectedProducts.length === 1 ? selectedProducts[0].name : `${selectedProducts.length}-products`) : undefined,
            selectedBrand?.name,
            selectedCategories.length > 0 ? selectedCategories.map((category) => category.name).join("+") : undefined,
            selectedOrigins.length > 0 ? selectedOrigins.map((origin) => origin.name).join("+") : undefined,
            selectedRims.length > 0 ? selectedRims.map((rim) => rim.name).join("+") : undefined,
            selectedWidths.length > 0 ? selectedWidths.map((item) => item.name).join("+") : undefined,
            selectedRatios.length > 0 ? selectedRatios.map((item) => item.name).join("+") : undefined,
        ].filter(Boolean);
        const scope = parts.join("-") || "products-performance";
        return `products-performance-${sanitizeFileName(scope)}-${startDate}-to-${endDate}`;
    }, [endDate, selectedBrand?.name, selectedCategories, selectedOrigins, selectedRims, selectedWidths, selectedRatios, selectedProducts, selectedPurchaseOrder?.name, startDate]);

    // Resolves a scanner field that was typed but never clicked: an exact
    // (case/whitespace-insensitive) name match against whatever's already
    // fetched, falling back to one fresh direct search for the async fields
    // (results can still be mid-debounce the moment Generate is clicked).
    async function resolvePurchaseOrderSelection(): Promise<PurchaseOrderOption | null> {
        if (selectedPurchaseOrder) {
            return selectedPurchaseOrder;
        }
        const trimmed = poQuery.trim();
        if (!trimmed) {
            return null;
        }

        const localMatch = resolveExactNameMatch(trimmed, poResults);
        if (localMatch) {
            return localMatch;
        }

        try {
            const data = await searchPurchaseOrders({ query: trimmed, limit: SEARCH_PAGE_SIZE, offset: 0 });
            return resolveExactNameMatch(trimmed, data.purchaseOrders);
        } catch {
            return null;
        }
    }

    // The ticked products, plus one that was typed in full but never ticked.
    async function resolveProductSelection(): Promise<ProductOption[]> {
        const trimmed = productQuery.trim();
        if (!trimmed || selectedProducts.length >= MAX_SELECTED_PRODUCTS) {
            return selectedProducts;
        }

        let typed = resolveExactNameMatch(trimmed, productResults);
        if (!typed) {
            try {
                const data = await getProducts({ query: trimmed, limit: SEARCH_PAGE_SIZE, offset: 0, bySearchName: true });
                typed = resolveExactNameMatch(trimmed, data.products);
            } catch {
                typed = null;
            }
        }
        return typed && !selectedProducts.some((product) => product.id === typed.id) ? [...selectedProducts, typed] : selectedProducts;
    }

    function resolveBrandSelection(): Brand | null {
        return selectedBrand ?? resolveExactNameMatch(brandQuery, brands);
    }

    // The chosen categories, plus one that was typed in full but never clicked.
    function resolveCategorySelection(): Category[] {
        const typed = categoryQuery.trim() ? resolveExactNameMatch(categoryQuery, categories) : null;
        return typed && !selectedCategories.some((category) => category.id === typed.id) ? [...selectedCategories, typed] : selectedCategories;
    }

    async function handleGenerate(event: FormEvent) {
        event.preventDefault();

        const [resolvedPurchaseOrder, resolvedProducts] = await Promise.all([
            resolvePurchaseOrderSelection(),
            resolveProductSelection(),
        ]);
        const resolvedBrand = resolveBrandSelection();
        const resolvedCategories = resolveCategorySelection();

        if (!resolvedPurchaseOrder && resolvedProducts.length === 0 && !resolvedBrand && resolvedCategories.length === 0 && selectedOrigins.length === 0 && selectedRims.length === 0 && selectedWidths.length === 0 && selectedRatios.length === 0) {
            return;
        }

        // Reflect the resolution back into the visible fields/state — same
        // as if the user had clicked the matching row themselves.
        let effectiveStartDate = startDate;
        let effectiveEndDate = endDate;
        if (resolvedPurchaseOrder !== selectedPurchaseOrder) {
            setSelectedPurchaseOrder(resolvedPurchaseOrder);
            if (resolvedPurchaseOrder) {
                setPoQuery(resolvedPurchaseOrder.name);
                if (resolvedPurchaseOrder.receiveDate.length >= 10) {
                    const receiveDate = resolvedPurchaseOrder.receiveDate.slice(0, 10);
                    effectiveStartDate = receiveDate;
                    effectiveEndDate = endDate < receiveDate ? todayISO() : endDate;
                    setStartDate(effectiveStartDate);
                    setEndDate(effectiveEndDate);
                }
            }
        }
        if (resolvedProducts.length !== selectedProducts.length) {
            setSelectedProducts(resolvedProducts);
        }
        setProductQuery("");
        if (resolvedBrand !== selectedBrand) {
            setSelectedBrand(resolvedBrand);
            if (resolvedBrand) {
                setBrandQuery(resolvedBrand.name);
            }
        }
        if (resolvedCategories.length !== selectedCategories.length) {
            setSelectedCategories(resolvedCategories);
        }
        setCategoryQuery("");

        setReportLoading(true);
        setReportError(null);
        setTableSearch("");
        setExpandedProductIds(new Set());

        try {
            const data = await getProductsPerformanceReport({
                purchaseOrderId: resolvedPurchaseOrder?.id,
                productIds: resolvedProducts.map((product) => product.id),
                brandId: resolvedBrand?.id,
                categoryIds: resolvedCategories.map((category) => category.id),
                originIds: selectedOrigins.map((origin) => origin.id),
                rimIds: selectedRims.map((rim) => rim.id),
                widthValues: selectedWidths.map((item) => item.id),
                ratioValues: selectedRatios.map((item) => item.id),
                startDate: effectiveStartDate,
                endDate: effectiveEndDate,
                // A purchase order is always measured on receiving + invoice dates.
                dateBasis: resolvedPurchaseOrder ? "transaction" : dateBasis,
            });

            if (data.startDate) setStartDate(data.startDate);
            setReport(data);
        } catch (generateError) {
            setReportError(
                generateError instanceof Error ? generateError.message : "Failed to generate products performance report."
            );
        } finally {
            setReportLoading(false);
        }
    }

    function toggleExpanded(productId: number) {
        setExpandedProductIds((current) => {
            const next = new Set(current);
            if (next.has(productId)) {
                next.delete(productId);
            } else {
                next.add(productId);
            }
            return next;
        });
    }

    function handleSort(column: SortColumn) {
        if (sortColumn === column) {
            setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
            return;
        }

        setSortColumn(column);
        setSortDirection(column === "productName" ? "asc" : "desc");
    }

    function getSortIndicator(column: SortColumn) {
        if (sortColumn !== column) {
            return "";
        }

        return sortDirection === "asc" ? " ▲" : " ▼";
    }

    async function handleExport(format: "csv" | "xlsx") {
        if (!report || filteredSortedRows.length === 0) {
            return;
        }

        setExportLoading(format);
        setReportError(null);

        try {
            const XLSX = await import("xlsx");
            const exportData = filteredSortedRows.map((row) => ({
                "Product Name": row.productName,
                Brand: row.brandName,
                Category: row.categoryName,
                Lot: row.lots.join(", "),
                "Sold Qty": row.soldQty,
                [`Avg Selling Price (${report.currencyCode})`]: row.averageSellingPrice,
                [`Sales Value (${report.currencyCode})`]: row.salesValue,
                "Purchased Qty": row.purchasedQty,
                [`Avg Purchase Price (${report.currencyCode})`]: row.averagePurchasePrice,
                [`Purchase Value (${report.currencyCode})`]: row.purchaseValue,
                "Total Stock": row.totalStock,
                [`Stock Value (${report.currencyCode})`]: row.stockValue,
                Warehouses: row.stockByWarehouse
                    .map((warehouse) => `${warehouse.warehouseName}: ${warehouse.quantity}`)
                    .join("; "),
            }));

            const worksheet = XLSX.utils.json_to_sheet(exportData);
            worksheet["!cols"] = [
                { wch: 42 },
                { wch: 18 },
                { wch: 20 },
                { wch: 16 },
                { wch: 12 },
                { wch: 18 },
                { wch: 18 },
                { wch: 14 },
                { wch: 20 },
                { wch: 12 },
                { wch: 48 },
            ];

            if (format === "csv") {
                const csv = XLSX.utils.sheet_to_csv(worksheet);
                const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
                const url = window.URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = url;
                link.download = `${exportFileName}.csv`;
                link.click();
                window.URL.revokeObjectURL(url);
                return;
            }

            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, "Products Performance");
            writeWorkbook(XLSX, workbook, `${exportFileName}.xlsx`);
        } catch (exportError) {
            setReportError(
                exportError instanceof Error ? exportError.message : "Failed to export products performance report."
            );
        } finally {
            setExportLoading(null);
        }
    }

    return (
        <section>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">Products Performance</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        Scan a purchase order, product, brand, or category — or mix them — to see how much sold and
                        how much is left in stock, between two dates. Selecting a purchase order measures that
                        order on its own: it scans only the items in that order, starts on the day it was received, and counts
                        only the sales orders that delivered those same units (by lot), then shows whether it is profitable up to the end date.
                    </p>
                </div>
                <TrendingUp className="h-8 w-8 text-(--brand)" aria-hidden="true" />
            </div>

            <form onSubmit={handleGenerate} className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5">
                <div className="grid gap-4 lg:grid-cols-2">
                    <label className="relative block">
                        <span className="mb-2 block text-sm font-medium">Purchase Order</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                value={poQuery}
                                onChange={(event) => {
                                    setPoQuery(event.target.value);
                                    setPoMenuOpen(true);
                                    setPoActivated(true);
                                    setSelectedPurchaseOrder(null);
                                }}
                                onFocus={() => {
                                    setPoMenuOpen(true);
                                    setPoActivated(true);
                                }}
                                onBlur={() => window.setTimeout(() => setPoMenuOpen(false), 120)}
                                placeholder="Search purchase order number"
                                className="w-full rounded-xl border border-(--line) bg-white py-2 pl-10 pr-3"
                            />
                        </div>

                        {poMenuOpen ? (
                            <ul
                                onScroll={handlePoResultsScroll}
                                className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-xl border border-(--line) bg-white p-1 shadow-lg"
                            >
                                {poQuery.trim().length < MIN_SEARCH_QUERY_LENGTH ? (
                                    <li className="px-3 py-2 text-sm text-(--ink-soft)">
                                        Type at least {MIN_SEARCH_QUERY_LENGTH} characters to search.
                                    </li>
                                ) : poLoading ? (
                                    <li className="px-3 py-2 text-sm text-(--ink-soft)">Searching...</li>
                                ) : poResults.length === 0 ? (
                                    <li className="px-3 py-2 text-sm text-(--ink-soft)">No purchase orders found.</li>
                                ) : (
                                    <>
                                        {poResults.map((po) => (
                                            <li key={po.id}>
                                                <button
                                                    type="button"
                                                    onMouseDown={() => {
                                                        setSelectedPurchaseOrder(po);
                                                        setPoQuery(po.name);
                                                        setPoMenuOpen(false);
                                                        if (po.receiveDate.length >= 10) {
                                                            const receiveDate = po.receiveDate.slice(0, 10);
                                                            setStartDate(receiveDate);
                                                            setEndDate((current) => (current < receiveDate ? todayISO() : current));
                                                        }
                                                    }}
                                                    className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-(--chip)"
                                                >
                                                    <span className="font-medium">{po.name}</span>
                                                    <span className="ml-2 text-(--ink-soft)">
                                                        {po.vendorName} · {po.receiveDate ? `received ${po.receiveDate.slice(0, 10)}` : "not received yet"}
                                                    </span>
                                                </button>
                                            </li>
                                        ))}
                                        {poLoadingMore ? (
                                            <li className="px-3 py-2 text-center text-xs text-(--ink-soft)">Loading more...</li>
                                        ) : null}
                                    </>
                                )}
                            </ul>
                        ) : null}
                    </label>

                    <label className="relative block">
                        <span className="mb-2 block text-sm font-medium">Products</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                value={productQuery}
                                onChange={(event) => {
                                    setProductQuery(event.target.value);
                                    setProductMenuOpen(true);
                                    setProductActivated(true);
                                }}
                                onFocus={() => {
                                    setProductMenuOpen(true);
                                    setProductActivated(true);
                                }}
                                onBlur={() => window.setTimeout(() => setProductMenuOpen(false), 120)}
                                placeholder="Search by search name, e.g. 2155517 or 215/55R17 Austone"
                                className="w-full rounded-xl border border-(--line) bg-white py-2 pl-10 pr-3"
                            />
                        </div>

                        {productMenuOpen ? (
                            <ul
                                onScroll={handleProductResultsScroll}
                                className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-xl border border-(--line) bg-white p-1 shadow-lg"
                            >
                                {productQuery.trim().length < MIN_SEARCH_QUERY_LENGTH ? (
                                    <li className="px-3 py-2 text-sm text-(--ink-soft)">
                                        Type at least {MIN_SEARCH_QUERY_LENGTH} characters to search.
                                    </li>
                                ) : productLoading ? (
                                    <li className="px-3 py-2 text-sm text-(--ink-soft)">Searching...</li>
                                ) : productResults.length === 0 ? (
                                    <li className="px-3 py-2 text-sm text-(--ink-soft)">No products found.</li>
                                ) : (
                                    <>
                                        {productResults.map((product) => {
                                            const picked = selectedProducts.some((item) => item.id === product.id);
                                            const full = !picked && selectedProducts.length >= MAX_SELECTED_PRODUCTS;
                                            return (
                                                <li key={product.id}>
                                                    <button
                                                        type="button"
                                                        disabled={full}
                                                        onMouseDown={(event) => {
                                                            // Keep the list open so several products can be ticked in a row.
                                                            event.preventDefault();
                                                            if (full) return;
                                                            setSelectedProducts((current) =>
                                                                picked ? current.filter((item) => item.id !== product.id) : [...current, product]
                                                            );
                                                        }}
                                                        className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-(--chip) disabled:cursor-not-allowed disabled:opacity-50 ${picked ? "bg-(--chip) font-medium text-(--brand)" : ""}`}
                                                    >
                                                        <input type="checkbox" checked={picked} disabled={full} readOnly tabIndex={-1} className="h-4 w-4 shrink-0 rounded border-(--line)" />
                                                        {product.name}
                                                    </button>
                                                </li>
                                            );
                                        })}
                                        {productLoadingMore ? (
                                            <li className="px-3 py-2 text-center text-xs text-(--ink-soft)">Loading more...</li>
                                        ) : null}
                                    </>
                                )}
                            </ul>
                        ) : null}
                        {selectedProducts.length > 0 ? (
                            <div className="mt-2">
                                <div className="mb-1 flex items-center justify-between text-xs text-(--ink-soft)">
                                    <span>
                                        {selectedProducts.length} of {MAX_SELECTED_PRODUCTS} selected
                                    </span>
                                    <button type="button" onClick={() => setSelectedProducts([])} className="font-medium hover:text-(--brand)">
                                        Clear all
                                    </button>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                    {selectedProducts.map((product) => (
                                        <span key={product.id} className="inline-flex items-center gap-1 rounded-full border border-(--line) bg-(--chip) py-0.5 pl-2.5 pr-1 text-xs font-medium">
                                            {product.name}
                                            <button
                                                type="button"
                                                onClick={() => setSelectedProducts((current) => current.filter((item) => item.id !== product.id))}
                                                className="rounded-full p-0.5 text-(--ink-soft) hover:bg-white hover:text-(--brand)"
                                                aria-label={`Remove ${product.name}`}
                                            >
                                                <X className="h-3 w-3" aria-hidden="true" />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            </div>
                        ) : null}
                    </label>

                    <label className="relative block">
                        <span className="mb-2 block text-sm font-medium">Brand</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                value={brandQuery}
                                onChange={(event) => {
                                    setBrandQuery(event.target.value);
                                    setBrandMenuOpen(true);
                                    setSelectedBrand(null);
                                }}
                                onFocus={() => setBrandMenuOpen(true)}
                                onBlur={() => window.setTimeout(() => setBrandMenuOpen(false), 120)}
                                placeholder={brandsLoading ? "Loading brands..." : "Search brands"}
                                className="w-full rounded-xl border border-(--line) bg-white py-2 pl-10 pr-3"
                                disabled={brandsLoading || Boolean(brandsError)}
                            />
                        </div>

                        {brandMenuOpen && filteredBrands.length > 0 ? (
                            <ul className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-xl border border-(--line) bg-white p-1 shadow-lg">
                                {filteredBrands.map((brand) => (
                                    <li key={brand.id}>
                                        <button
                                            type="button"
                                            onMouseDown={() => {
                                                setSelectedBrand(brand);
                                                setBrandQuery(brand.name);
                                                setBrandMenuOpen(false);
                                            }}
                                            className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-(--chip)"
                                        >
                                            {brand.name}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                    </label>

                    <label className="relative block">
                        <span className="mb-2 block text-sm font-medium">Category</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                value={categoryQuery}
                                onChange={(event) => {
                                    setCategoryQuery(event.target.value);
                                    setCategoryMenuOpen(true);
                                }}
                                onFocus={() => setCategoryMenuOpen(true)}
                                onBlur={() => window.setTimeout(() => setCategoryMenuOpen(false), 120)}
                                placeholder={categoriesLoading ? "Loading categories..." : "Search categories"}
                                className="w-full rounded-xl border border-(--line) bg-white py-2 pl-10 pr-3"
                                disabled={categoriesLoading || Boolean(categoriesError)}
                            />
                        </div>

                        {categoryMenuOpen && filteredCategories.length > 0 ? (
                            <ul className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-xl border border-(--line) bg-white p-1 shadow-lg">
                                {filteredCategories.map((category) => {
                                    const picked = selectedCategories.some((item) => item.id === category.id);
                                    return (
                                        <li key={category.id}>
                                            <button
                                                type="button"
                                                onMouseDown={(event) => {
                                                    // Keep the list open so several categories can be picked in a row.
                                                    event.preventDefault();
                                                    setSelectedCategories((current) =>
                                                        picked ? current.filter((item) => item.id !== category.id) : [...current, category]
                                                    );
                                                }}
                                                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-(--chip) ${picked ? "bg-(--chip) font-medium text-(--brand)" : ""}`}
                                            >
                                                <input type="checkbox" checked={picked} readOnly tabIndex={-1} className="h-4 w-4 shrink-0 rounded border-(--line)" />
                                                {category.name}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : null}
                        {selectedCategories.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {selectedCategories.map((category) => (
                                    <span key={category.id} className="inline-flex items-center gap-1 rounded-full border border-(--line) bg-(--chip) py-0.5 pl-2.5 pr-1 text-xs font-medium">
                                        {category.name}
                                        <button
                                            type="button"
                                            onClick={() => setSelectedCategories((current) => current.filter((item) => item.id !== category.id))}
                                            className="rounded-full p-0.5 text-(--ink-soft) hover:bg-white hover:text-(--brand)"
                                            aria-label={`Remove ${category.name}`}
                                        >
                                            <X className="h-3 w-3" aria-hidden="true" />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        ) : null}
                    </label>

                    <label className="relative block">
                        <span className="mb-2 block text-sm font-medium">Tire Origin</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                value={originQuery}
                                onChange={(event) => {
                                    setOriginQuery(event.target.value);
                                    setOriginMenuOpen(true);
                                }}
                                onFocus={() => setOriginMenuOpen(true)}
                                onBlur={() => window.setTimeout(() => setOriginMenuOpen(false), 120)}
                                placeholder={originsLoading ? "Loading origins..." : "Search origins"}
                                className="w-full rounded-xl border border-(--line) bg-white py-2 pl-10 pr-3"
                                disabled={originsLoading}
                            />
                        </div>

                        {originMenuOpen && filteredOrigins.length > 0 ? (
                            <ul className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-xl border border-(--line) bg-white p-1 shadow-lg">
                                {filteredOrigins.map((origin) => {
                                    const picked = selectedOrigins.some((item) => item.id === origin.id);
                                    return (
                                        <li key={origin.id}>
                                            <button
                                                type="button"
                                                onMouseDown={(event) => {
                                                    event.preventDefault();
                                                    setSelectedOrigins((current) =>
                                                        picked ? current.filter((item) => item.id !== origin.id) : [...current, origin]
                                                    );
                                                }}
                                                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-(--chip) ${picked ? "bg-(--chip) font-medium text-(--brand)" : ""}`}
                                            >
                                                <input type="checkbox" checked={picked} readOnly tabIndex={-1} className="h-4 w-4 shrink-0 rounded border-(--line)" />
                                                {origin.name}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : null}
                        {selectedOrigins.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {selectedOrigins.map((origin) => (
                                    <span key={origin.id} className="inline-flex items-center gap-1 rounded-full border border-(--line) bg-(--chip) py-0.5 pl-2.5 pr-1 text-xs font-medium">
                                        {origin.name}
                                        <button
                                            type="button"
                                            onClick={() => setSelectedOrigins((current) => current.filter((item) => item.id !== origin.id))}
                                            className="rounded-full p-0.5 text-(--ink-soft) hover:bg-white hover:text-(--brand)"
                                            aria-label={`Remove ${origin.name}`}
                                        >
                                            <X className="h-3 w-3" aria-hidden="true" />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        ) : null}
                    </label>

                    <label className="relative block">
                        <span className="mb-2 block text-sm font-medium">Rim Size</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                value={rimQuery}
                                onChange={(event) => {
                                    setRimQuery(event.target.value);
                                    setRimMenuOpen(true);
                                }}
                                onFocus={() => setRimMenuOpen(true)}
                                onBlur={() => window.setTimeout(() => setRimMenuOpen(false), 120)}
                                placeholder={rimsLoading ? "Loading..." : "Search sizes"}
                                className="w-full rounded-xl border border-(--line) bg-white py-2 pl-10 pr-3"
                                disabled={rimsLoading}
                            />
                        </div>

                        {rimMenuOpen && filteredRims.length > 0 ? (
                            <ul className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-xl border border-(--line) bg-white p-1 shadow-lg">
                                {filteredRims.map((option) => {
                                    const picked = selectedRims.some((item) => item.id === option.id);
                                    return (
                                        <li key={option.id}>
                                            <button
                                                type="button"
                                                onMouseDown={(event) => {
                                                    event.preventDefault();
                                                    setSelectedRims((current) =>
                                                        picked ? current.filter((item) => item.id !== option.id) : [...current, option]
                                                    );
                                                }}
                                                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-(--chip) ${picked ? "bg-(--chip) font-medium text-(--brand)" : ""}`}
                                            >
                                                <input type="checkbox" checked={picked} readOnly tabIndex={-1} className="h-4 w-4 shrink-0 rounded border-(--line)" />
                                                {option.name}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : null}
                        {selectedRims.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {selectedRims.map((option) => (
                                    <span key={option.id} className="inline-flex items-center gap-1 rounded-full border border-(--line) bg-(--chip) py-0.5 pl-2.5 pr-1 text-xs font-medium">
                                        {option.name}
                                        <button
                                            type="button"
                                            onClick={() => setSelectedRims((current) => current.filter((item) => item.id !== option.id))}
                                            className="rounded-full p-0.5 text-(--ink-soft) hover:bg-white hover:text-(--brand)"
                                            aria-label={`Remove ${option.name}`}
                                        >
                                            <X className="h-3 w-3" aria-hidden="true" />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        ) : null}
                    </label>

                    <label className="relative block">
                        <span className="mb-2 block text-sm font-medium">Tire Width</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                value={widthQuery}
                                onChange={(event) => {
                                    setWidthQuery(event.target.value);
                                    setWidthMenuOpen(true);
                                }}
                                onFocus={() => setWidthMenuOpen(true)}
                                onBlur={() => window.setTimeout(() => setWidthMenuOpen(false), 120)}
                                placeholder={widthsLoading ? "Loading..." : "Search widths"}
                                className="w-full rounded-xl border border-(--line) bg-white py-2 pl-10 pr-3"
                                disabled={widthsLoading}
                            />
                        </div>

                        {widthMenuOpen && filteredWidths.length > 0 ? (
                            <ul className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-xl border border-(--line) bg-white p-1 shadow-lg">
                                {filteredWidths.map((option) => {
                                    const picked = selectedWidths.some((item) => item.id === option.id);
                                    return (
                                        <li key={option.id}>
                                            <button
                                                type="button"
                                                onMouseDown={(event) => {
                                                    event.preventDefault();
                                                    setSelectedWidths((current) =>
                                                        picked ? current.filter((item) => item.id !== option.id) : [...current, option]
                                                    );
                                                }}
                                                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-(--chip) ${picked ? "bg-(--chip) font-medium text-(--brand)" : ""}`}
                                            >
                                                <input type="checkbox" checked={picked} readOnly tabIndex={-1} className="h-4 w-4 shrink-0 rounded border-(--line)" />
                                                {option.name}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : null}
                        {selectedWidths.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {selectedWidths.map((option) => (
                                    <span key={option.id} className="inline-flex items-center gap-1 rounded-full border border-(--line) bg-(--chip) py-0.5 pl-2.5 pr-1 text-xs font-medium">
                                        {option.name}
                                        <button
                                            type="button"
                                            onClick={() => setSelectedWidths((current) => current.filter((item) => item.id !== option.id))}
                                            className="rounded-full p-0.5 text-(--ink-soft) hover:bg-white hover:text-(--brand)"
                                            aria-label={`Remove ${option.name}`}
                                        >
                                            <X className="h-3 w-3" aria-hidden="true" />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        ) : null}
                    </label>

                    <label className="relative block">
                        <span className="mb-2 block text-sm font-medium">Aspect Ratio</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                value={ratioQuery}
                                onChange={(event) => {
                                    setRatioQuery(event.target.value);
                                    setRatioMenuOpen(true);
                                }}
                                onFocus={() => setRatioMenuOpen(true)}
                                onBlur={() => window.setTimeout(() => setRatioMenuOpen(false), 120)}
                                placeholder={ratiosLoading ? "Loading..." : "Search ratios"}
                                className="w-full rounded-xl border border-(--line) bg-white py-2 pl-10 pr-3"
                                disabled={ratiosLoading}
                            />
                        </div>

                        {ratioMenuOpen && filteredRatios.length > 0 ? (
                            <ul className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-xl border border-(--line) bg-white p-1 shadow-lg">
                                {filteredRatios.map((option) => {
                                    const picked = selectedRatios.some((item) => item.id === option.id);
                                    return (
                                        <li key={option.id}>
                                            <button
                                                type="button"
                                                onMouseDown={(event) => {
                                                    event.preventDefault();
                                                    setSelectedRatios((current) =>
                                                        picked ? current.filter((item) => item.id !== option.id) : [...current, option]
                                                    );
                                                }}
                                                className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-(--chip) ${picked ? "bg-(--chip) font-medium text-(--brand)" : ""}`}
                                            >
                                                <input type="checkbox" checked={picked} readOnly tabIndex={-1} className="h-4 w-4 shrink-0 rounded border-(--line)" />
                                                {option.name}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        ) : null}
                        {selectedRatios.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                                {selectedRatios.map((option) => (
                                    <span key={option.id} className="inline-flex items-center gap-1 rounded-full border border-(--line) bg-(--chip) py-0.5 pl-2.5 pr-1 text-xs font-medium">
                                        {option.name}
                                        <button
                                            type="button"
                                            onClick={() => setSelectedRatios((current) => current.filter((item) => item.id !== option.id))}
                                            className="rounded-full p-0.5 text-(--ink-soft) hover:bg-white hover:text-(--brand)"
                                            aria-label={`Remove ${option.name}`}
                                        >
                                            <X className="h-3 w-3" aria-hidden="true" />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        ) : null}
                    </label>



                    <div className="grid gap-4 sm:grid-cols-2 lg:col-span-2">
                        <label className="block">
                            <span className="mb-2 block text-sm font-medium">Start Date</span>
                            <input
                                type="date"
                                value={startDate}
                                onChange={(event) => setStartDate(event.target.value)}
                                disabled={Boolean(selectedPurchaseOrder)}
                                className="w-full rounded-xl border border-(--line) bg-white px-3 py-2 disabled:cursor-not-allowed disabled:bg-(--chip) disabled:text-(--ink-soft)"
                                required
                            />
                            {selectedPurchaseOrder ? (
                                <p className="mt-1 text-xs text-(--ink-soft)">
                                    Locked to the day {selectedPurchaseOrder.name} was received{selectedPurchaseOrder.receiveDate ? "" : " (not received yet)"}. Clear the purchase order to edit it.
                                </p>
                            ) : null}
                        </label>
                        <label className="block">
                            <span className="mb-2 block text-sm font-medium">End Date</span>
                            <input
                                type="date"
                                value={endDate}
                                onChange={(event) => setEndDate(event.target.value)}
                                min={startDate}
                                className="w-full rounded-xl border border-(--line) bg-white px-3 py-2"
                                required
                            />
                        </label>
                    </div>

                    <label className="block">
                        <span className="mb-2 block text-sm font-medium">Date Basis</span>
                        <Select2
                            value={selectedPurchaseOrder ? "transaction" : dateBasis}
                            disabled={Boolean(selectedPurchaseOrder)}
                            onChange={(next) => setDateBasis(next as "order" | "transaction")}
                            options={[
                                { value: "order", label: "Default (Purchase Order + Sales Order date)" },
                                { value: "transaction", label: "Receiving (validation) + Invoice date" },
                            ]}
                        />
                        <p className="mt-1 text-xs text-(--ink-soft)">
                            {selectedPurchaseOrder
                                ? "Fixed to Receiving + Invoice date while a purchase order is selected."
                                : dateBasis === "order"
                                ? "Scopes by the order's own date — when the PO or SO was placed, regardless of when goods moved or invoices were raised."
                                : "Scopes by when goods were actually received (purchases) and when the customer invoice was raised (sales) — a PO placed in one month but received the next counts toward the month it was received."}
                        </p>
                    </label>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-3">
                    <button
                        type="submit"
                        disabled={reportLoading || !hasAnyScanner}
                        className="rounded-xl bg-(--brand) px-5 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                    >
                        {reportLoading ? "Generating..." : "Generate Report"}
                    </button>
                    {report ? (
                        <p className="text-sm text-(--ink-soft)">{report.matchedProductCount} product(s) matched.</p>
                    ) : null}
                </div>

                {!hasAnyScanner ? (
                    <p className="mt-4 text-xs text-(--ink-soft)">
                        Select a purchase order, product, brand, or category (or mix them) to generate a report.
                    </p>
                ) : null}

                {categoriesError ? <p className="mt-4 text-sm text-red-600">{categoriesError}</p> : null}
                {brandsError ? <p className="mt-4 text-sm text-red-600">{brandsError}</p> : null}
                {reportError ? <p className="mt-4 text-sm text-red-600">{reportError}</p> : null}
            </form>

            {report ? (
                <div className="mt-6 space-y-6">
                    <button
                        type="button"
                        role="switch"
                        aria-checked={cardsByBrand}
                        onClick={() => setCardsByBrand((current) => !current)}
                        className="group flex w-fit items-center gap-3 text-sm font-medium"
                    >
                        <span className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-300 ${cardsByBrand ? "bg-(--brand)" : "bg-(--line)"}`}>
                            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform duration-300 ${cardsByBrand ? "translate-x-5.5" : "translate-x-0.5"}`} />
                        </span>
                        Group statistics by brand
                    </button>
                    {cardsByBrand ? (
                        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                            {brandStats.map((stat, index) => {
                                const share = report.totals.salesValue > 0 ? (stat.salesValue / report.totals.salesValue) * 100 : 0;
                                const metrics: Array<[string, number, (value: number) => string]> = [
                                    ["Sold Qty", stat.soldQty, formatNumber],
                                    ["Sales Value", stat.salesValue, (value) => formatCurrency(value, report.currencyCode)],
                                    ["Purchased Qty", stat.purchasedQty, formatNumber],
                                    ["Purchase Value", stat.purchaseValue, (value) => formatCurrency(value, report.currencyCode)],
                                    ["Current Stock", stat.totalStock, formatNumber],
                                    ["Stock Value", stat.stockValue, (value) => formatCurrency(value, report.currencyCode)],
                                ];
                                return (
                                    <article key={stat.brand} style={cardStyle(index)} className={`rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)] ${CARD_MOTION}`}>
                                        <div className="flex items-start justify-between gap-2">
                                            <p className="font-display text-xl">{stat.brand}</p>
                                            <span className="shrink-0 rounded-full bg-(--chip) px-2.5 py-0.5 text-xs font-medium">{stat.products} product{stat.products === 1 ? "" : "s"}</span>
                                        </div>
                                        <p className="mt-1 text-xs text-(--ink-soft)">{share.toFixed(1)}% of total sales value</p>
                                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-(--chip)">
                                            <BarFill percent={Math.min(100, share)} />
                                        </div>
                                        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                                            {metrics.map(([label, value, format]) => (
                                                <div key={label}>
                                                    <dt className="text-xs text-(--ink-soft)">{label}</dt>
                                                    <dd className="text-sm font-semibold tabular-nums"><CountUp value={value} format={format} /></dd>
                                                </div>
                                            ))}
                                        </dl>
                                    </article>
                                );
                            })}
                        </div>
                    ) : (
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                        <article style={cardStyle(0)} className={`rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)] ${CARD_MOTION}`}>
                            <p className="text-sm text-(--ink-soft)">Sold Qty ({report.startDate} → {report.endDate})</p>
                            <p className="mt-2 font-display text-3xl"><CountUp value={report.totals.soldQty} format={formatNumber} /></p>
                        </article>
                        <article style={cardStyle(1)} className={`rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)] ${CARD_MOTION}`}>
                            <p className="text-sm text-(--ink-soft)">Sales Value ({report.currencyCode})</p>
                            <p className="mt-2 font-display text-3xl"><CountUp value={report.totals.salesValue} format={(value) => formatCurrency(value, report.currencyCode)} /></p>
                        </article>
                        <article style={cardStyle(2)} className={`rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)] ${CARD_MOTION}`}>
                            <p className="text-sm text-(--ink-soft)">Purchased Qty ({report.startDate} → {report.endDate})</p>
                            <p className="mt-2 font-display text-3xl"><CountUp value={report.totals.purchasedQty} format={formatNumber} /></p>
                        </article>
                        <article style={cardStyle(3)} className={`rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)] ${CARD_MOTION}`}>
                            <p className="text-sm text-(--ink-soft)">Purchase Value ({report.currencyCode})</p>
                            <p className="mt-2 font-display text-3xl"><CountUp value={report.totals.purchaseValue} format={(value) => formatCurrency(value, report.currencyCode)} /></p>
                        </article>
                        <article style={cardStyle(4)} className={`rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)] ${CARD_MOTION}`}>
                            <p className="text-sm text-(--ink-soft)">Current Stock (all warehouses)</p>
                            <p className="mt-2 font-display text-3xl"><CountUp value={report.totals.totalStock} format={formatNumber} /></p>
                        </article>
                        <article style={cardStyle(5)} className={`rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)] ${CARD_MOTION}`}>
                            <p className="text-sm text-(--ink-soft)">Stock Value ({report.currencyCode})</p>
                            <p className="mt-2 font-display text-3xl"><CountUp value={report.totals.stockValue} format={(value) => formatCurrency(value, report.currencyCode)} /></p>
                        </article>
                    </div>
                    )}

                    {report.purchaseOrderDetails && report.orderMargin ? (() => {
                        const { sold, stock } = report.orderMargin;
                        const code = report.currencyCode;
                        const tone = (value: number) => (value >= 0 ? "border-emerald-300 bg-emerald-50" : "border-red-300 bg-red-50");
                        const text = (value: number) => (value >= 0 ? "text-emerald-700" : "text-red-700");
                        const signed = (value: number) => `${value > 0 ? "+" : ""}${formatCurrency(value, code)}`;
                        return (
                            <div className="space-y-3">
                                <p className="text-sm text-(--ink-soft)">
                                    {report.purchaseOrderDetails.name}, {report.startDate} → {report.endDate}. Everything is measured at this order&apos;s own cost per unit. Other purchases of the same products are not mixed in: when a lot is shared with other orders, its sales are split first-in-first-out, so this order never shows more sold than it bought.
                                </p>
                                <div className="grid gap-4 lg:grid-cols-2">
                                    <div className={`rounded-2xl border p-5 ${tone(sold.margin)}`}>
                                        <p className="text-sm font-medium">Margin on sold products</p>
                                        <p className={`mt-1 font-display text-3xl ${text(sold.margin)}`}>{signed(sold.margin)}</p>
                                        <p className={`text-sm font-medium ${text(sold.margin)}`}>{sold.marginPercent.toFixed(1)}% of sales</p>
                                        <dl className="mt-4 grid gap-3 sm:grid-cols-3">
                                            <div>
                                                <dt className="text-xs text-(--ink-soft)">Sold qty</dt>
                                                <dd className="text-lg font-semibold tabular-nums">{formatNumber(sold.qty)}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-xs text-(--ink-soft)">Sales</dt>
                                                <dd className="text-lg font-semibold tabular-nums">{formatCurrency(sold.sales, code)}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-xs text-(--ink-soft)">Cost of sold</dt>
                                                <dd className="text-lg font-semibold tabular-nums">{formatCurrency(sold.cost, code)}</dd>
                                            </div>
                                        </dl>
                                    </div>
                                    <div className={`rounded-2xl border p-5 ${tone(stock.margin)}`}>
                                        <p className="text-sm font-medium">Margin on remaining stock</p>
                                        <p className={`mt-1 font-display text-3xl ${text(stock.margin)}`}>{signed(stock.margin)}</p>
                                        <p className={`text-sm font-medium ${text(stock.margin)}`}>{stock.marginPercent.toFixed(1)}% at the price they sold for</p>
                                        <dl className="mt-4 grid gap-3 sm:grid-cols-3">
                                            <div>
                                                <dt className="text-xs text-(--ink-soft)">Left in stock</dt>
                                                <dd className="text-lg font-semibold tabular-nums">{formatNumber(stock.qty)}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-xs text-(--ink-soft)">Cost of remaining</dt>
                                                <dd className="text-lg font-semibold tabular-nums">{formatCurrency(stock.cost, code)}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-xs text-(--ink-soft)">Worth at sold price</dt>
                                                <dd className="text-lg font-semibold tabular-nums">{formatCurrency(stock.sellValue, code)}</dd>
                                            </div>
                                        </dl>
                                        {stock.unpricedQty > 0 ? (
                                            <p className="mt-3 text-xs text-(--ink-soft)">
                                                {formatNumber(stock.unpricedQty)} units (cost {formatCurrency(stock.unpricedCost, code)}) are of products with no sale yet, so they have no price to estimate with and are left out of this margin.
                                            </p>
                                        ) : null}
                                    </div>
                                </div>
                                {(() => {
                                    const left = report.rows.filter((row) => row.totalStock > 0.005).sort((a, b) => (b.stockCost ?? 0) - (a.stockCost ?? 0));
                                    if (left.length === 0) return null;
                                    return (
                                        <div className="overflow-x-auto rounded-2xl border border-(--line) bg-(--card)">
                                            <p className="px-5 pt-4 text-sm font-medium">Remaining stock by product ({left.length})</p>
                                            <table className="mt-2 min-w-full border-collapse text-left text-sm">
                                                <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                                                    <tr>
                                                        <th className="px-4 py-2 font-medium">Product</th>
                                                        <th className="px-4 py-2 text-right font-medium">Left</th>
                                                        <th className="px-4 py-2 text-right font-medium">Unit cost</th>
                                                        <th className="px-4 py-2 text-right font-medium">Cost of remaining</th>
                                                        <th className="px-4 py-2 text-right font-medium">Sold price (avg)</th>
                                                        <th className="px-4 py-2 text-right font-medium">Margin on remaining</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {left.map((row) => (
                                                        <tr key={row.productId} className="border-t border-(--line)/70">
                                                            <td className="px-4 py-2 font-medium">{row.productName}</td>
                                                            <td className="px-4 py-2 text-right tabular-nums">{formatNumber(row.totalStock)}</td>
                                                            <td className="px-4 py-2 text-right tabular-nums">{formatCurrency(row.unitCost ?? 0, code)}</td>
                                                            <td className="px-4 py-2 text-right tabular-nums">{formatCurrency(row.stockCost ?? 0, code)}</td>
                                                            <td className="px-4 py-2 text-right tabular-nums">{row.soldQty > 0 ? formatCurrency(row.averageSellingPrice, code) : <span className="text-(--ink-soft)">no sale yet</span>}</td>
                                                            <td className={`px-4 py-2 text-right font-medium tabular-nums ${row.stockMargin === null || row.stockMargin === undefined ? "text-(--ink-soft)" : row.stockMargin >= 0 ? "text-emerald-700" : "text-red-700"}`}>
                                                                {row.stockMargin === null || row.stockMargin === undefined ? "not priced yet" : signed(row.stockMargin)}
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    );
                                })()}
                            </div>
                        );
                    })() : null}

                    {report.unconvertedCurrencyCodes.length > 0 ? (
                        <p className="text-sm text-red-600">
                            No exchange rate is configured for {report.unconvertedCurrencyCodes.join(", ")} at your
                            home company — sales in those currencies are excluded from the sales value above.
                        </p>
                    ) : null}

                    {report.purchaseOrderDetails && report.orderCheck ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-(--line) bg-(--card) p-5">
                            <p className="text-sm text-(--ink-soft)">Check what {report.purchaseOrderDetails.name} bought against what sold, and open the sales orders behind it.</p>
                            <button type="button" onClick={() => setPoCheckOpen(true)} className="rounded-xl bg-(--brand) px-4 py-2 text-sm font-semibold text-white">
                                Open purchase order check
                            </button>
                        </div>
                    ) : null}

                    {poCheckOpen && report.purchaseOrderDetails && report.orderCheck ? (
                        <PurchaseOrderCheckModal
                            poName={report.purchaseOrderDetails.name}
                            currency={report.currencyCode}
                            startDate={report.startDate}
                            endDate={report.endDate}
                            check={report.orderCheck}
                            onClose={() => setPoCheckOpen(false)}
                        />
                    ) : null}

                    {report.purchaseOrderDetails ? (
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                            <h2 className="font-display text-2xl">Purchase Order Details</h2>
                            <p className="mt-1 text-sm text-(--ink-soft)">
                                {report.purchaseOrderDetails.name} — this applies to the whole report, not per warehouse.
                            </p>
                            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                                <div>
                                    <p className="text-xs text-(--ink-soft)">Vendor</p>
                                    <p className="mt-1 text-sm font-medium">{report.purchaseOrderDetails.vendorName || "-"}</p>
                                </div>
                                <div>
                                    <p className="text-xs text-(--ink-soft)">Vendor Reference</p>
                                    <p className="mt-1 text-sm font-medium">{report.purchaseOrderDetails.vendorReference || "-"}</p>
                                </div>
                                <div>
                                    <p className="text-xs text-(--ink-soft)">Deliver To</p>
                                    <p className="mt-1 text-sm font-medium">{report.purchaseOrderDetails.deliverTo || "-"}</p>
                                </div>
                                <div>
                                    <p className="text-xs text-(--ink-soft)">Confirmation Date</p>
                                    <p className="mt-1 text-sm font-medium">{formatDateTime(report.purchaseOrderDetails.confirmationDate)}</p>
                                </div>
                                <div>
                                    <p className="text-xs text-(--ink-soft)">Expected Arrival</p>
                                    <p className="mt-1 text-sm font-medium">{formatDateTime(report.purchaseOrderDetails.expectedArrival)}</p>
                                </div>
                                <div>
                                    <p className="text-xs text-(--ink-soft)">Arrival</p>
                                    <p className="mt-1 text-sm font-medium">{formatDateTime(report.purchaseOrderDetails.arrival)}</p>
                                </div>
                            </div>
                        </div>
                    ) : null}

                    <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <h2 className="font-display text-2xl">Product Performance</h2>
                                <p className="mt-1 text-sm text-(--ink-soft)">
                                    Average selling price is total sales value divided by quantity sold in the selected period.
                                </p>
                            </div>

                            {report.rows.length > 0 ? (
                                <div className="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        onClick={() => void handleExport("csv")}
                                        disabled={exportLoading !== null}
                                        className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink) disabled:cursor-not-allowed disabled:opacity-70"
                                    >
                                        <Download className="h-4 w-4" aria-hidden="true" />
                                        {exportLoading === "csv" ? "Exporting CSV..." : "Export CSV"}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void handleExport("xlsx")}
                                        disabled={exportLoading !== null}
                                        className="inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                                    >
                                        <Download className="h-4 w-4" aria-hidden="true" />
                                        {exportLoading === "xlsx" ? "Exporting Excel..." : "Export Excel"}
                                    </button>
                                </div>
                            ) : null}
                        </div>

                        {reportLoading ? <p className="mt-3 text-sm">Loading report data...</p> : null}

                        {!reportLoading && report.rows.length === 0 ? (
                            <p className="mt-3 text-sm text-(--ink-soft)">
                                No products matched these filters for the selected period.
                            </p>
                        ) : null}

                        {report.rows.length > 0 ? (
                            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                            <button
                                type="button"
                                role="switch"
                                aria-checked={tableByBrand}
                                onClick={() => setTableByBrand((current) => !current)}
                                className="flex w-fit items-center gap-3 text-sm font-medium"
                            >
                                <span className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-300 ${tableByBrand ? "bg-(--brand)" : "bg-(--line)"}`}>
                                    <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform duration-300 ${tableByBrand ? "translate-x-5.5" : "translate-x-0.5"}`} />
                                </span>
                                Group table by brand
                            </button>
                            {tableByBrand ? (
                                <div className="flex gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setCollapsedBrands(new Set())}
                                        className="rounded-lg border border-(--line) bg-white px-3 py-1.5 text-xs font-medium hover:bg-(--chip)"
                                    >
                                        Expand all
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setCollapsedBrands(new Set(filteredSortedRows.map((row) => row.brandName?.trim() || "No brand")))}
                                        className="rounded-lg border border-(--line) bg-white px-3 py-1.5 text-xs font-medium hover:bg-(--chip)"
                                    >
                                        Collapse all
                                    </button>
                                </div>
                            ) : null}
                            </div>
                        ) : null}

                        {report.rows.length > 0 ? (
                            <div className="mt-4 relative">
                                <Search
                                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                    aria-hidden="true"
                                />
                                <input
                                    type="search"
                                    value={tableSearch}
                                    onChange={(event) => setTableSearch(event.target.value)}
                                    placeholder="Search products, brands, or categories…"
                                    className="w-full rounded-xl border border-(--line) bg-white py-2 pl-10 pr-4 text-sm"
                                />
                            </div>
                        ) : null}

                        {report.rows.length > 0 ? (
                            <div className="mt-3 overflow-x-auto rounded-xl border border-(--line)">
                                <table className="min-w-full border-collapse text-left text-sm">
                                    <thead className="bg-(--chip) text-(--ink-soft)">
                                        <tr>
                                            <th className="border border-(--line) px-4 py-3 font-medium" />
                                            <th className="border border-(--line) px-4 py-3 font-medium">
                                                <button type="button" onClick={() => handleSort("productName")} className="cursor-pointer">
                                                    Product{getSortIndicator("productName")}
                                                </button>
                                            </th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">Brand</th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">Category</th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">Lot</th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">
                                                <button type="button" onClick={() => handleSort("soldQty")} className="cursor-pointer">
                                                    Sold Qty{getSortIndicator("soldQty")}
                                                </button>
                                            </th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">
                                                <button type="button" onClick={() => handleSort("averageSellingPrice")} className="cursor-pointer">
                                                    Avg Selling Price{getSortIndicator("averageSellingPrice")}
                                                </button>
                                            </th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">
                                                <button type="button" onClick={() => handleSort("salesValue")} className="cursor-pointer">
                                                    Sales Value{getSortIndicator("salesValue")}
                                                </button>
                                            </th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">
                                                <button type="button" onClick={() => handleSort("purchasedQty")} className="cursor-pointer">
                                                    Purchased Qty{getSortIndicator("purchasedQty")}
                                                </button>
                                            </th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">
                                                <button type="button" onClick={() => handleSort("averagePurchasePrice")} className="cursor-pointer">
                                                    Avg Purchase Price{getSortIndicator("averagePurchasePrice")}
                                                </button>
                                            </th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">
                                                <button type="button" onClick={() => handleSort("purchaseValue")} className="cursor-pointer">
                                                    Purchase Value{getSortIndicator("purchaseValue")}
                                                </button>
                                            </th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">
                                                <button type="button" onClick={() => handleSort("totalStock")} className="cursor-pointer">
                                                    Total Stock{getSortIndicator("totalStock")}
                                                </button>
                                            </th>
                                            <th className="border border-(--line) px-4 py-3 font-medium">
                                                <button type="button" onClick={() => handleSort("stockValue")} className="cursor-pointer">
                                                    Stock Value{getSortIndicator("stockValue")}
                                                </button>
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredSortedRows.length === 0 ? (
                                            <tr>
                                                <td colSpan={13} className="border border-(--line) px-4 py-6 text-center text-sm text-(--ink-soft)">
                                                    No products match &ldquo;{tableSearch}&rdquo;.
                                                </td>
                                            </tr>
                                        ) : null}
                                        {tableItems.map((item) => {
                                            if (item.type === "group") {
                                                const collapsed = collapsedBrands.has(item.brand);
                                                const money = (value: number) => formatCurrency(value, report.currencyCode);
                                                return (
                                                    <tr
                                                        key={`brand:${item.brand}`}
                                                        onClick={() =>
                                                            setCollapsedBrands((current) => {
                                                                const next = new Set(current);
                                                                if (next.has(item.brand)) next.delete(item.brand);
                                                                else next.add(item.brand);
                                                                return next;
                                                            })
                                                        }
                                                        className="cursor-pointer bg-(--chip) font-semibold hover:bg-(--chip)/70"
                                                    >
                                                        <td className="border border-(--line) px-2 py-3 text-center">
                                                            {collapsed ? <ChevronRight className="inline h-4 w-4" aria-hidden="true" /> : <ChevronDown className="inline h-4 w-4" aria-hidden="true" />}
                                                        </td>
                                                        <td colSpan={4} className="border border-(--line) px-4 py-3">
                                                            {item.brand} <span className="ml-1 text-xs font-normal text-(--ink-soft)">{item.rows.length} product{item.rows.length === 1 ? "" : "s"}</span>
                                                        </td>
                                                        <td className="border border-(--line) px-4 py-3">{formatNumber(item.soldQty)}</td>
                                                        <td className="border border-(--line) px-4 py-3" />
                                                        <td className="border border-(--line) px-4 py-3">{money(item.salesValue)}</td>
                                                        <td className="border border-(--line) px-4 py-3">{formatNumber(item.purchasedQty)}</td>
                                                        <td className="border border-(--line) px-4 py-3" />
                                                        <td className="border border-(--line) px-4 py-3">{money(item.purchaseValue)}</td>
                                                        <td className="border border-(--line) px-4 py-3">{formatNumber(item.totalStock)}</td>
                                                        <td className="border border-(--line) px-4 py-3">{money(item.stockValue)}</td>
                                                    </tr>
                                                );
                                            }
                                            const row = item.row;
                                            const expanded = expandedProductIds.has(row.productId);
                                            return (
                                                <Fragment key={row.productId}>
                                                    <tr>
                                                        <td className="border border-(--line) px-2 py-3 text-center">
                                                            {row.stockByWarehouse.length > 0 ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => toggleExpanded(row.productId)}
                                                                    className="inline-flex items-center justify-center rounded-lg p-1 hover:bg-(--chip)"
                                                                    aria-label={expanded ? "Hide warehouse breakdown" : "Show warehouse breakdown"}
                                                                >
                                                                    {expanded ? (
                                                                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                                                                    ) : (
                                                                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                                                                    )}
                                                                </button>
                                                            ) : null}
                                                        </td>
                                                        <td className="border border-(--line) px-4 py-3">{row.productName}</td>
                                                        <td className="border border-(--line) px-4 py-3 text-(--ink-soft)">{row.brandName}</td>
                                                        <td className="border border-(--line) px-4 py-3 text-(--ink-soft)">{row.categoryName}</td>
                                                        <td className="border border-(--line) px-4 py-3 text-(--ink-soft)">
                                                            {row.lots.length > 0 ? row.lots.join(", ") : "-"}
                                                        </td>
                                                        <td className="border border-(--line) px-4 py-3">{formatNumber(row.soldQty)}</td>
                                                        <td className="border border-(--line) px-4 py-3">
                                                            {formatCurrency(row.averageSellingPrice, report.currencyCode)}
                                                        </td>
                                                        <td className="border border-(--line) px-4 py-3">
                                                            {formatCurrency(row.salesValue, report.currencyCode)}
                                                        </td>
                                                        <td className="border border-(--line) px-4 py-3">
                                                            {formatNumber(row.purchasedQty)}
                                                        </td>
                                                        <td className="border border-(--line) px-4 py-3">
                                                            {formatCurrency(row.averagePurchasePrice, report.currencyCode)}
                                                        </td>
                                                        <td className="border border-(--line) px-4 py-3">
                                                            {formatCurrency(row.purchaseValue, report.currencyCode)}
                                                        </td>
                                                        <td className="border border-(--line) px-4 py-3 font-medium">
                                                            {formatNumber(row.totalStock)}
                                                        </td>
                                                        <td className="border border-(--line) px-4 py-3">
                                                            {formatCurrency(row.stockValue, report.currencyCode)}
                                                        </td>
                                                    </tr>
                                                    {expanded ? (
                                                        <tr>
                                                            <td className="border border-(--line) bg-(--chip) px-4 py-3" />
                                                            <td colSpan={12} className="border border-(--line) bg-(--chip) px-4 py-3">
                                                                <p className="text-xs font-medium text-(--ink)">
                                                                    Stock by warehouse
                                                                </p>
                                                                <div className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                                                                    {row.stockByWarehouse.map((warehouse) => (
                                                                        <div
                                                                            key={warehouse.warehouseId}
                                                                            className="flex items-center justify-between gap-3 text-sm"
                                                                        >
                                                                            <span className="text-(--ink-soft)">{warehouse.warehouseName}</span>
                                                                            <span className="font-medium">{formatNumber(warehouse.quantity)}</span>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    ) : null}
                                                </Fragment>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        ) : null}
                    </div>
                </div>
            ) : null}
        </section>
    );
}
