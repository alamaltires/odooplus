"use client";

import { FormEvent, Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Download, FileSpreadsheet, Search } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { Select2 } from "@/components/select2";
import { resolveExactNameMatch } from "@/lib/combobox-match";
import { LimitedMultiSelect } from "@/components/limited-multi-select";
import type { Select2Option } from "@/components/select2";
import {
    getProductBrands,
    getProductCategories,
    getProductOrigins,
    getProducts,
    getPurchaseOrderReport,
    getRimDiameters,
    getTireDimensionOptions,
} from "@/lib/client-odoo";
import { writeWorkbook } from "@/lib/client-activity";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";

type Category = {
    id: number;
    name: string;
    model: "product.public.category" | "product.category";
};

type Brand = {
    id: number;
    name: string;
};

type ReportRow = {
    productId: number;
    productName: string;
    soldInPeriod: number;
    currentStock: number;
    averageMonthlySales: number;
    suggestedRestock: number;
    suggestedRestockBeforeIncoming: number;
    pendingFromBackorders: number;
    attributes: {
        brand: string;
        category: string;
        origin: string;
        tireOrigin: string;
        rimSize: string;
        aspectRatio: string;
        tireWidth: string;
    };
    incomingQty: number;
    incomingOrders: Array<{ name: string; quantity: number; expectedDate: string }>;
    stockByLot: Array<{ lotName: string; quantity: number; warehouses: Array<{ name: string; quantity: number }> }>;
    excludedItems: Array<{ kind: "sale" | "purchase"; reasons: string[]; document: string; partner: string; quantity: number }>;
    excludedSoldQty: number;
    excludedIncomingQty: number;
};

type DisplayReportRow = ReportRow & {
    restockDisplayValue: string;
    restockBeforeIncomingDisplayValue: string;
    roundedSuggestedRestockBeforeIncoming: number | null;
    isOverStockBeforeIncoming: boolean;
    roundedSuggestedRestock: number | null;
    isOverStock: boolean;
    suggestedRestockWithPending: number;
};

type SortColumn =
    | "productName"
    | "soldInPeriod"
    | "currentStock"
    | "incomingQty"
    | "averageMonthlySales"
    | "suggestedRestock";

type SortDirection = "asc" | "desc";

type GroupBy = "none" | keyof ReportRow["attributes"];

const GROUP_BY_OPTIONS: Array<{ value: GroupBy; label: MessageKey }> = [
    { value: "none", label: "po.g.none" },
    { value: "brand", label: "po.g.brand" },
    { value: "category", label: "po.g.category" },
    { value: "origin", label: "po.g.origin" },
    { value: "tireOrigin", label: "po.g.tireOrigin" },
    { value: "rimSize", label: "po.g.rimSize" },
    { value: "aspectRatio", label: "po.g.aspectRatio" },
    { value: "tireWidth", label: "po.g.tireWidth" },
];

const MAX_FILTER_SELECTIONS = 50;
const MIN_PRODUCT_QUERY_LENGTH = 2;

function todayISO() {
    return new Date().toISOString().slice(0, 10);
}

function formatSuggestedRestock(
    suggestedRestock: number,
    currentStock: number,
    incomingQty: number,
    averageMonthlySales: number,
    t: (key: MessageKey, params?: Record<string, string | number>) => string
) {
    if (suggestedRestock <= 0) {
        // Stock on the way counts as stock already covered.
        const overStockAmount = Math.max(0, Math.ceil(currentStock + incomingQty - averageMonthlySales));
        return {
            restockDisplayValue: t("po.overStock", { count: overStockAmount }),
            roundedSuggestedRestock: null,
            isOverStock: true,
        };
    }

    return {
        restockDisplayValue: String(Math.ceil(suggestedRestock)),
        roundedSuggestedRestock: Math.ceil(suggestedRestock),
        isOverStock: false,
    };
}

function sanitizeFileName(value: string) {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "report";
}

export default function PurchaseOrderPage() {
    const { t, tn } = useI18n();
    const { user } = useAuth();
    const hasLoadedCategoriesRef = useRef(false);
    const hasLoadedBrandsRef = useRef(false);

    const [categories, setCategories] = useState<Category[]>([]);
    const [categoriesLoading, setCategoriesLoading] = useState(true);
    const [categoriesError, setCategoriesError] = useState<string | null>(null);

    const [categoryQuery, setCategoryQuery] = useState("");
    const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
    const [selectedCategory, setSelectedCategory] = useState<Category | null>(null);

    const [brands, setBrands] = useState<Brand[]>([]);
    const [brandsLoading, setBrandsLoading] = useState(true);
    const [brandsError, setBrandsError] = useState<string | null>(null);

    const [brandQuery, setBrandQuery] = useState("");
    const [brandMenuOpen, setBrandMenuOpen] = useState(false);
    const [selectedBrand, setSelectedBrand] = useState<Brand | null>(null);

    const [productQuery, setProductQuery] = useState("");
    const [productMenuOpen, setProductMenuOpen] = useState(false);
    const [productResults, setProductResults] = useState<Array<{ id: number; name: string }>>([]);
    const [productLoading, setProductLoading] = useState(false);
    const [selectedProducts, setSelectedProducts] = useState<Array<{ id: number; name: string }>>([]);

    const [originOptions, setOriginOptions] = useState<Select2Option[]>([]);
    const [tireOriginOptions, setTireOriginOptions] = useState<Select2Option[]>([]);
    const [rimOptions, setRimOptions] = useState<Select2Option[]>([]);
    const [ratioOptions, setRatioOptions] = useState<Select2Option[]>([]);
    const [widthOptions, setWidthOptions] = useState<Select2Option[]>([]);
    const [filterOptionsLoading, setFilterOptionsLoading] = useState(true);
    const [selectedOrigins, setSelectedOrigins] = useState<string[]>([]);
    const [selectedTireOrigins, setSelectedTireOrigins] = useState<string[]>([]);
    const [selectedRims, setSelectedRims] = useState<string[]>([]);
    const [selectedRatios, setSelectedRatios] = useState<string[]>([]);
    const [selectedWidths, setSelectedWidths] = useState<string[]>([]);
    const [groupBy, setGroupBy] = useState<GroupBy>("none");
    const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

    const [startDate, setStartDate] = useState(() => {
        const now = new Date();
        now.setMonth(now.getMonth() - 1);
        return now.toISOString().slice(0, 10);
    });
    const [endDate, setEndDate] = useState(todayISO);
    const [stockDurationMonths, setStockDurationMonths] = useState(3);
    const [excludeDropshipping, setExcludeDropshipping] = useState(false);
    const [excludeInternalCompanies, setExcludeInternalCompanies] = useState(false);
    // Which exclusions the shown report was built with (the checkboxes can change afterwards).
    const [appliedExclusions, setAppliedExclusions] = useState({ dropshipping: false, internal: false });
    const [excludedFor, setExcludedFor] = useState<ReportRow | null>(null);

    const [reportLoading, setReportLoading] = useState(false);
    const [reportError, setReportError] = useState<string | null>(null);
    const [monthsInRange, setMonthsInRange] = useState<number | null>(null);
    const [rows, setRows] = useState<ReportRow[]>([]);
    const [exportLoading, setExportLoading] = useState<"csv" | "xlsx" | null>(null);
    const [tableSearch, setTableSearch] = useState("");
    const [sortColumn, setSortColumn] = useState<SortColumn>("suggestedRestock");
    const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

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
                setCategories(data.categories);
            } catch (loadError) {
                setCategoriesError(
                    loadError instanceof Error
                        ? loadError.message
                        : t("po.failedToLoadProduct")
                );
            } finally {
                setCategoriesLoading(false);
            }
        }

        void loadCategories();
    }, [user, t]);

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
                setBrandsError(
                    loadError instanceof Error
                        ? loadError.message
                        : t("po.failedToLoadProduct2")
                );
            } finally {
                setBrandsLoading(false);
            }
        }

        void loadBrands();
    }, [user, t]);

    useEffect(() => {
        if (!user) {
            return;
        }

        let cancelled = false;
        const toOptions = (items: Array<{ id: number; name: string }>) =>
            items.map((item) => ({ value: String(item.id), label: item.name }));

        // A missing option list (e.g. a field that doesn't exist in Odoo) only empties that filter.
        void Promise.all([
            getProductOrigins().then((data) => toOptions(data.origins)).catch(() => []),
            getRimDiameters().then((data) => toOptions(data.rimDiameters)).catch(() => []),
            getTireDimensionOptions("tireOrigin").then((data) => data.options).catch(() => []),
            getTireDimensionOptions("ratio").then((data) => data.options).catch(() => []),
            getTireDimensionOptions("width").then((data) => data.options).catch(() => []),
        ]).then(([origins, rims, tireOrigins, ratios, widths]) => {
            if (cancelled) return;
            setOriginOptions(origins);
            setRimOptions(rims);
            setTireOriginOptions(tireOrigins);
            setRatioOptions(ratios);
            setWidthOptions(widths);
            setFilterOptionsLoading(false);
        });

        return () => {
            cancelled = true;
        };
    }, [user]);

    useEffect(() => {
        const trimmed = productQuery.trim();
        if (trimmed.length < MIN_PRODUCT_QUERY_LENGTH) {
            setProductResults([]);
            return;
        }

        const debounceId = window.setTimeout(() => {
            setProductLoading(true);
            getProducts({ query: trimmed, limit: 30, offset: 0 })
                .then((data) => setProductResults(data.products.map((product) => ({ id: product.id, name: product.name }))))
                .catch(() => setProductResults([]))
                .finally(() => setProductLoading(false));
        }, 250);

        return () => window.clearTimeout(debounceId);
    }, [productQuery]);

    const hasAnyFilter =
        Boolean(selectedCategory || selectedBrand || categoryQuery.trim() || brandQuery.trim()) ||
        selectedProducts.length > 0 ||
        selectedOrigins.length > 0 ||
        selectedTireOrigins.length > 0 ||
        selectedRims.length > 0 ||
        selectedRatios.length > 0 ||
        selectedWidths.length > 0;

    const filteredCategories = useMemo(() => {
        if (!categoryQuery.trim()) {
            return categories;
        }

        const query = categoryQuery.toLowerCase();
        return categories.filter((category) => category.name.toLowerCase().includes(query));
    }, [categoryQuery, categories]);

    const filteredBrands = useMemo(() => {
        if (!brandQuery.trim()) {
            return brands;
        }

        const query = brandQuery.toLowerCase();
        return brands.filter((brand) => brand.name.toLowerCase().includes(query));
    }, [brandQuery, brands]);

    const displayRows = useMemo<DisplayReportRow[]>(() => {
        return rows.map((row) => {
            const formatted = formatSuggestedRestock(row.suggestedRestock, row.currentStock, row.incomingQty, row.averageMonthlySales, t);
            const baseRestock = formatted.roundedSuggestedRestock ?? 0;
            const before = formatSuggestedRestock(row.suggestedRestockBeforeIncoming, row.currentStock, 0, row.averageMonthlySales, t);
            return {
                ...row,
                ...formatted,
                restockBeforeIncomingDisplayValue: before.restockDisplayValue,
                roundedSuggestedRestockBeforeIncoming: before.roundedSuggestedRestock,
                isOverStockBeforeIncoming: before.isOverStock,
                suggestedRestockWithPending: baseRestock + row.pendingFromBackorders,
            };
        });
    }, [rows, t]);

    const filteredDisplayRows = useMemo(() => {
        const q = tableSearch.trim().toLowerCase();
        if (!q) return displayRows;
        return displayRows.filter((row) => row.productName.toLowerCase().includes(q));
    }, [displayRows, tableSearch]);

    const sortedFilteredDisplayRows = useMemo(() => {
        const sortedRows = [...filteredDisplayRows].sort((a, b) => {
            if (sortColumn === "productName") {
                return a.productName.localeCompare(b.productName);
            }


            return a[sortColumn] - b[sortColumn];
        });

        return sortDirection === "asc" ? sortedRows : sortedRows.reverse();
    }, [filteredDisplayRows, sortColumn, sortDirection]);

    const groupOption = GROUP_BY_OPTIONS.find((option) => option.value === groupBy);
    const groupLabel = groupOption ? t(groupOption.label) : "";

    // Rows split into groups (one unnamed group when not grouping); each keeps the active sort.
    const groupedRows = useMemo(() => {
        if (groupBy === "none") {
            return [{ key: "", rows: sortedFilteredDisplayRows }];
        }

        const byGroup = new Map<string, DisplayReportRow[]>();
        for (const row of sortedFilteredDisplayRows) {
            const key = row.attributes?.[groupBy]?.trim() || t("po.notSet");
            byGroup.set(key, [...(byGroup.get(key) ?? []), row]);
        }

        return Array.from(byGroup, ([key, groupRows]) => ({ key, rows: groupRows })).sort((a, b) => {
            if (a.key === "Not set") return 1;
            if (b.key === "Not set") return -1;
            return a.key.localeCompare(b.key, undefined, { numeric: true });
        });
    }, [groupBy, sortedFilteredDisplayRows, t]);

    const exportFileName = useMemo(() => {
        const categoryName = selectedCategory?.name ?? categoryQuery;
        const brandName = selectedBrand?.name ?? brandQuery;
        const filterName = [categoryName, brandName].filter(Boolean).join("-") || "category";
        return `purchase-report-${sanitizeFileName(filterName)}-${startDate}-to-${endDate}`;
    }, [brandQuery, categoryQuery, endDate, selectedBrand?.name, selectedCategory?.name, startDate]);

    async function handleGenerateReport(event: FormEvent) {
        event.preventDefault();
        if (!user) {
            return;
        }

        // Typed-but-unclicked text is resolved to an exact name match here,
        // so the user isn't forced to click the dropdown row for it to count.
        const resolvedCategory = selectedCategory ?? resolveExactNameMatch(categoryQuery, categories);
        const resolvedBrand = selectedBrand ?? resolveExactNameMatch(brandQuery, brands);

        if (
            !resolvedCategory && !resolvedBrand && selectedProducts.length === 0 && selectedOrigins.length === 0 &&
            selectedTireOrigins.length === 0 && selectedRims.length === 0 && selectedRatios.length === 0 && selectedWidths.length === 0
        ) {
            return;
        }

        if (resolvedCategory !== selectedCategory) {
            setSelectedCategory(resolvedCategory);
            if (resolvedCategory) setCategoryQuery(resolvedCategory.name);
        }
        if (resolvedBrand !== selectedBrand) {
            setSelectedBrand(resolvedBrand);
            if (resolvedBrand) setBrandQuery(resolvedBrand.name);
        }

        setReportLoading(true);
        setReportError(null);
        setRows([]);
        setTableSearch("");

        try {
            const data = await getPurchaseOrderReport({
                categoryId: resolvedCategory?.id,
                categoryModel: resolvedCategory?.model,
                brandId: resolvedBrand?.id,
                productIds: selectedProducts.map((product) => product.id),
                originIds: selectedOrigins.map(Number),
                tireOriginValues: selectedTireOrigins,
                rimIds: selectedRims.map(Number),
                widthValues: selectedWidths,
                ratioValues: selectedRatios,
                startDate,
                endDate,
                stockDurationMonths,
                excludeDropshipping,
                excludeInternalCompanies,
            });

            setMonthsInRange(data.monthsInRange);
            setAppliedExclusions({ dropshipping: excludeDropshipping, internal: excludeInternalCompanies });
            setRows(data.rows);
        } catch (generateError) {
            setReportError(
                generateError instanceof Error
                    ? generateError.message
                    : t("po.failedToGeneratePurchase")
            );
        } finally {
            setReportLoading(false);
        }
    }

    async function handleExport(format: "csv" | "xlsx") {
        if (displayRows.length === 0) {
            return;
        }

        setExportLoading(format);
        setReportError(null);

        try {
            const XLSX = await import("xlsx");
            const exportRows = groupedRows.flatMap((group) => group.rows);
            const exportData = exportRows.map((row) => ({
                ...(groupBy !== "none" ? { [groupLabel]: row.attributes?.[groupBy]?.trim() || t("po.notSet") } : {}),
                [t("po.h.productName")]: row.productName,
                [t("po.h.soldInPeriod")]: row.soldInPeriod,
                [t("po.h.currentStock")]: row.currentStock,
                [t("po.h.stockByLot")]: (row.stockByLot ?? [])
                    .map((lot) => `${lot.lotName} (${Math.ceil(lot.quantity)}): ${lot.warehouses.map((warehouse) => `${warehouse.name} ${Math.ceil(warehouse.quantity)}`).join(", ")}`)
                    .join("\n"),
                [t("po.h.onTheWay")]: row.incomingQty,
                [t("po.h.onTheWayPo")]: row.incomingOrders.map((order) => `${order.name} (${order.quantity})`).join(", "),
                ...(showExcludedColumn
                    ? {
                        [t("po.h.excludedSold")]: row.excludedSoldQty,
                        [t("po.h.excludedIncoming")]: row.excludedIncomingQty,
                        [t("po.h.excludedOrders")]: row.excludedItems
                            .map((item) => `${item.document} (${Math.ceil(item.quantity)}, ${item.reasons.join("/")})`)
                            .join(", "),
                    }
                    : {}),
                [t("po.h.averageMonthlySales")]: Math.ceil(row.averageMonthlySales),
                [t("po.h.restockWithout")]: row.restockBeforeIncomingDisplayValue,
                [t("po.h.restockWith")]: row.restockDisplayValue,
            }));

            const worksheet = XLSX.utils.json_to_sheet(exportData);
            worksheet["!cols"] = [
                ...(groupBy !== "none" ? [{ wch: 22 }] : []),
                { wch: 42 },
                { wch: 16 },
                { wch: 16 },
                { wch: 44 },
                { wch: 12 },
                { wch: 36 },
                ...(showExcludedColumn ? [{ wch: 18 }, { wch: 20 }, { wch: 44 }] : []),
                { wch: 22 },
                { wch: 24 },
                { wch: 24 },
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
            XLSX.utils.book_append_sheet(workbook, worksheet, "Purchase Report");
            writeWorkbook(XLSX, workbook, `${exportFileName}.xlsx`);
        } catch (exportError) {
            setReportError(
                exportError instanceof Error
                    ? exportError.message
                    : t("po.failedToExportPurchase")
            );
        } finally {
            setExportLoading(null);
        }
    }

    function toggleGroup(key: string) {
        setCollapsedGroups((current) => {
            const next = new Set(current);
            if (!next.delete(key)) next.add(key);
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

    const showExcludedColumn = appliedExclusions.dropshipping || appliedExclusions.internal;

    return (
        <section>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("po.purchaseOrder")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("po.generateACategoryBased")}
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    <Link
                        href="/purchase-order/from-backorder"
                        className="inline-flex items-center rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink)"
                    >
                        {t("po.purchaseFromBackorder")}
                    </Link>
                    <FileSpreadsheet className="h-8 w-8 text-(--brand)" aria-hidden="true" />
                </div>
            </div>

            <form
                onSubmit={handleGenerateReport}
                className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5"
            >
                <div className="grid gap-4 lg:grid-cols-2">
                    <label className="relative block">
                        <span className="mb-2 block text-sm font-medium">{t("po.categorySelector")}</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                value={categoryQuery}
                                onChange={(event) => {
                                    setCategoryQuery(event.target.value);
                                    setCategoryMenuOpen(true);
                                    setSelectedCategory(null);
                                }}
                                onFocus={() => setCategoryMenuOpen(true)}
                                onBlur={() => {
                                    window.setTimeout(() => setCategoryMenuOpen(false), 120);
                                }}
                                placeholder={categoriesLoading ? t("po.loadingCategories") : t("po.searchCategories")}
                                className="w-full rounded-xl border border-(--line) bg-white py-2 ps-10 pe-3"
                                disabled={categoriesLoading || Boolean(categoriesError)}
                            />
                        </div>

                        {categoryMenuOpen && filteredCategories.length > 0 ? (
                            <ul className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-xl border border-(--line) bg-white p-1 shadow-lg">
                                {filteredCategories.map((category) => (
                                    <li key={`${category.model}-${category.id}`}>
                                        <button
                                            type="button"
                                            onMouseDown={() => {
                                                setSelectedCategory(category);
                                                setCategoryQuery(category.name);
                                                setCategoryMenuOpen(false);
                                            }}
                                            className="w-full rounded-lg px-3 py-2 text-start text-sm hover:bg-(--chip)"
                                        >
                                            {category.name}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : null}

                        {selectedCategory ? (
                            <p className="mt-2 text-xs text-(--ink-soft)">{t("rx.purchaseorderpagetsx638", { p1: selectedCategory.model })}</p>
                        ) : null}
                    </label>

                    <label className="relative block">
                        <span className="mb-2 block text-sm font-medium">{t("po.brandSelector")}</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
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
                                onBlur={() => {
                                    window.setTimeout(() => setBrandMenuOpen(false), 120);
                                }}
                                placeholder={brandsLoading ? t("po.loadingBrands") : t("po.searchBrands")}
                                className="w-full rounded-xl border border-(--line) bg-white py-2 ps-10 pe-3"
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
                                            className="w-full rounded-lg px-3 py-2 text-start text-sm hover:bg-(--chip)"
                                        >
                                            {brand.name}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                    </label>

                    <div className="relative block">
                        <span className="mb-2 block text-sm font-medium">{t("po.product")}</span>
                        <div className="relative">
                            <Search
                                className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                value={productQuery}
                                onChange={(event) => {
                                    setProductQuery(event.target.value);
                                    setProductMenuOpen(true);
                                }}
                                onFocus={() => setProductMenuOpen(true)}
                                onBlur={() => {
                                    window.setTimeout(() => setProductMenuOpen(false), 120);
                                }}
                                placeholder={t("po.searchProductsMin", { min: MIN_PRODUCT_QUERY_LENGTH })}
                                className="w-full rounded-xl border border-(--line) bg-white py-2 ps-10 pe-3"
                            />
                        </div>

                        {productMenuOpen && productQuery.trim().length >= MIN_PRODUCT_QUERY_LENGTH ? (
                            <ul className="absolute z-20 mt-2 max-h-64 w-full overflow-auto rounded-xl border border-(--line) bg-white p-1 shadow-lg">
                                {productLoading ? (
                                    <li className="px-3 py-2 text-sm text-(--ink-soft)">{t("po.searching")}</li>
                                ) : productResults.length === 0 ? (
                                    <li className="px-3 py-2 text-sm text-(--ink-soft)">{t("po.noProductsFound")}</li>
                                ) : (
                                    productResults.map((product) => (
                                        <li key={product.id}>
                                            <button
                                                type="button"
                                                onMouseDown={() => {
                                                    setSelectedProducts((current) =>
                                                        current.some((item) => item.id === product.id) ? current : [...current, product]
                                                    );
                                                    setProductQuery("");
                                                    setProductMenuOpen(false);
                                                }}
                                                className="w-full rounded-lg px-3 py-2 text-start text-sm hover:bg-(--chip)"
                                            >
                                                {product.name}
                                            </button>
                                        </li>
                                    ))
                                )}
                            </ul>
                        ) : null}

                        {selectedProducts.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-2">
                                {selectedProducts.map((product) => (
                                    <span key={product.id} className="inline-flex items-center gap-1 rounded-full bg-(--chip) px-3 py-1 text-xs">
                                        {product.name}
                                        <button
                                            type="button"
                                            aria-label={t("common.removeItem", { name: product.name })}
                                            onClick={() => setSelectedProducts((current) => current.filter((item) => item.id !== product.id))}
                                            className="text-(--ink-soft)"
                                        >
                                            ×
                                        </button>
                                    </span>
                                ))}
                            </div>
                        ) : null}
                    </div>

                    {([
                        ["origin", originOptions, selectedOrigins, setSelectedOrigins],
                        ["tireOrigin", tireOriginOptions, selectedTireOrigins, setSelectedTireOrigins],
                        ["rimSize", rimOptions, selectedRims, setSelectedRims],
                        ["aspectRatio", ratioOptions, selectedRatios, setSelectedRatios],
                        ["tireWidth", widthOptions, selectedWidths, setSelectedWidths],
                    ] as const).map(([label, options, values, setValues]) => (
                        <div key={label} className="block">
                            <span className="mb-2 block text-sm font-medium">{t(`po.filter.${label}`)}</span>
                            <LimitedMultiSelect
                                values={values}
                                onChange={setValues}
                                options={options}
                                max={MAX_FILTER_SELECTIONS}
                                placeholder={t(`po.filter.allPh.${label}`)}
                                searchPlaceholder={t(`po.filter.searchPh.${label}`)}
                                loading={filterOptionsLoading}
                            />
                        </div>
                    ))}

                    <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block">
                            <span className="mb-2 block text-sm font-medium">{t("po.productPerformanceStartDate")}</span>
                            <input
                                type="date"
                                value={startDate}
                                onChange={(event) => setStartDate(event.target.value)}
                                className="w-full rounded-xl border border-(--line) bg-white px-3 py-2"
                                required
                            />
                        </label>
                        <label className="block">
                            <span className="mb-2 block text-sm font-medium">{t("po.productPerformanceEndDate")}</span>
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
                        <span className="mb-2 block text-sm font-medium">{t("po.stockDuration")}</span>
                        <Select2
                            value={String(stockDurationMonths)}
                            onChange={(next) => setStockDurationMonths(Number(next))}
                            options={Array.from({ length: 12 }, (_, index) => index + 1).map((month) => ({
                                value: String(month),
                                label: tn("po.months", month),
                            }))}
                        />
                    </label>
                </div>

                <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                        <input type="checkbox" checked={excludeDropshipping} onChange={(event) => setExcludeDropshipping(event.target.checked)} className="h-4 w-4" />
                        {t("po.excludeDropshipping")}
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                        <input type="checkbox" checked={excludeInternalCompanies} onChange={(event) => setExcludeInternalCompanies(event.target.checked)} className="h-4 w-4" />
                        {t("po.excludePurchasesBetweenInternal")}
                    </label>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-3">
                    <button
                        type="submit"
                        disabled={
                            reportLoading ||
                            categoriesLoading ||
                            brandsLoading ||
                            !hasAnyFilter
                        }
                        className="rounded-xl bg-(--brand) px-5 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                    >
                        {reportLoading ? t("po.generating") : t("po.generateReport")}
                    </button>

                    {monthsInRange ? (
                        <p className="text-sm text-(--ink-soft)">{t("rx.purchaseorderpagetsx842", { p1: monthsInRange.toFixed(2) })}</p>
                    ) : null}
                </div>

                {!hasAnyFilter ? (
                    <p className="mt-4 text-xs text-(--ink-soft)">
                        {t("po.selectAtLeastOne")}
                    </p>
                ) : null}

                {categoriesError ? <p className="mt-4 text-sm text-red-600">{categoriesError}</p> : null}
                {brandsError ? <p className="mt-4 text-sm text-red-600">{brandsError}</p> : null}
                {reportError ? <p className="mt-4 text-sm text-red-600">{reportError}</p> : null}
            </form>

            <div className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h2 className="font-display text-2xl">{t("po.suggestedRestock")}</h2>
                    </div>

                    {displayRows.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                onClick={() => void handleExport("csv")}
                                disabled={exportLoading !== null}
                                className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink) disabled:cursor-not-allowed disabled:opacity-70"
                            >
                                <Download className="h-4 w-4" aria-hidden="true" />
                                {exportLoading === "csv" ? t("po.exportingCsv") : t("po.exportCsv")}
                            </button>
                            <button
                                type="button"
                                onClick={() => void handleExport("xlsx")}
                                disabled={exportLoading !== null}
                                className="inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                            >
                                <Download className="h-4 w-4" aria-hidden="true" />
                                {exportLoading === "xlsx" ? t("po.exportingExcel") : t("po.exportExcel")}
                            </button>
                        </div>
                    ) : null}
                </div>

                {reportLoading ? <p className="mt-3 text-sm">{t("po.loadingReportData")}</p> : null}

                {!reportLoading && displayRows.length === 0 ? (
                    <p className="mt-3 text-sm text-(--ink-soft)">
                        {t("po.noResultsYetSelect")}
                    </p>
                ) : null}

                {displayRows.length > 0 ? (
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                        <div className="relative min-w-60 flex-1">
                            <Search
                                className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                                aria-hidden="true"
                            />
                            <input
                                type="search"
                                value={tableSearch}
                                onChange={(e) => setTableSearch(e.target.value)}
                                placeholder={t("po.searchProducts")}
                                className="w-full rounded-xl border border-(--line) bg-white py-2 ps-10 pe-4 text-sm"
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="text-sm font-medium">{t("po.groupBy")}</span>
                            <div className="w-48">
                                <Select2
                                    value={groupBy}
                                    onChange={(next) => {
                                        setGroupBy(next as GroupBy);
                                        setCollapsedGroups(new Set());
                                    }}
                                    options={GROUP_BY_OPTIONS}
                                />
                            </div>
                            {groupBy !== "none" ? (
                                <div className="flex gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setCollapsedGroups(new Set())}
                                        className="rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                                    >
                                        {t("po.expandAll")}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setCollapsedGroups(new Set(groupedRows.map((group) => group.key)))}
                                        className="rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                                    >
                                        {t("po.collapseAll")}
                                    </button>
                                </div>
                            ) : null}
                        </div>
                    </div>
                ) : null}

                {displayRows.length > 0 ? (
                    <div className="mt-3 overflow-x-auto rounded-xl border border-(--line)">
                        <table className="min-w-full border-collapse text-start text-sm">
                            <thead className="bg-(--chip) text-(--ink-soft)">
                                <tr>
                                    <th className="border border-(--line) px-4 py-3 font-medium">
                                        <button type="button" onClick={() => handleSort("productName")} className="cursor-pointer">
                                            {t("po.h.productName")}{getSortIndicator("productName")}
                                        </button>
                                    </th>
                                    <th className="border border-(--line) px-4 py-3 font-medium">
                                        <button type="button" onClick={() => handleSort("soldInPeriod")} className="cursor-pointer">
                                            {t("po.h.soldInPeriod")}{getSortIndicator("soldInPeriod")}
                                        </button>
                                    </th>
                                    <th className="border border-(--line) px-4 py-3 font-medium">
                                        <button type="button" onClick={() => handleSort("currentStock")} className="cursor-pointer">
                                            {t("po.h.currentStock")}{getSortIndicator("currentStock")}
                                        </button>
                                    </th>
                                    <th className="border border-(--line) px-4 py-3 font-medium">
                                        <button type="button" onClick={() => handleSort("incomingQty")} className="cursor-pointer">
                                            {t("po.h.onTheWay")}{getSortIndicator("incomingQty")}
                                        </button>
                                    </th>
                                    {showExcludedColumn ? (
                                        <th className="border border-(--line) px-4 py-3 font-medium">{t("po.excludedQty")}</th>
                                    ) : null}
                                    <th className="border border-(--line) px-4 py-3 font-medium">
                                        <button type="button" onClick={() => handleSort("averageMonthlySales")} className="cursor-pointer">
                                            {t("po.h.avgMonthlySales")}{getSortIndicator("averageMonthlySales")}
                                        </button>
                                    </th>
                                    <th className="border border-(--line) px-4 py-3 font-medium">
                                        <button type="button" onClick={() => handleSort("suggestedRestock")} className="cursor-pointer">
                                            {t("po.h.suggestedRestock")}{getSortIndicator("suggestedRestock")}
                                        </button>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {sortedFilteredDisplayRows.length === 0 ? (
                                    <tr>
                                        <td colSpan={showExcludedColumn ? 7 : 6} className="border border-(--line) px-4 py-6 text-center text-sm text-(--ink-soft)">{t("rx.purchaseorderpagetsx989", { p1: tableSearch })}</td>
                                    </tr>
                                ) : null}
                                {groupedRows.map((group) => (
                                    <Fragment key={group.key || "all"}>
                                {groupBy !== "none" ? (
                                    <tr className="bg-(--chip) font-semibold">
                                        <td className="border border-(--line) px-4 py-2">
                                            <button
                                                type="button"
                                                onClick={() => toggleGroup(group.key)}
                                                aria-expanded={!collapsedGroups.has(group.key)}
                                                className="me-2 inline-flex w-4 cursor-pointer justify-center"
                                            >
                                                {collapsedGroups.has(group.key) ? "▶" : "▼"}
                                            </button>
                                            {groupLabel}: {group.key}
                                            <span className="ms-2 font-normal text-(--ink-soft)">{tn("po.productsCount", group.rows.length)}</span>
                                        </td>
                                        <td className="border border-(--line) px-4 py-2">{Math.ceil(group.rows.reduce((sum, row) => sum + row.soldInPeriod, 0))}</td>
                                        <td className="border border-(--line) px-4 py-2">{Math.ceil(group.rows.reduce((sum, row) => sum + row.currentStock, 0))}</td>
                                        <td className="border border-(--line) px-4 py-2">{Math.ceil(group.rows.reduce((sum, row) => sum + row.incomingQty, 0))}</td>
                                        {showExcludedColumn ? <td className="border border-(--line) px-4 py-2" /> : null}
                                        <td className="border border-(--line) px-4 py-2">{Math.ceil(group.rows.reduce((sum, row) => sum + row.averageMonthlySales, 0))}</td>
                                        <td className="border border-(--line) px-4 py-2">
                                            {group.rows.reduce((sum, row) => sum + (row.roundedSuggestedRestock ?? 0), 0)}
                                            <div className="mt-0.5 text-xs font-normal leading-tight text-(--ink-soft)">{t("rx.purchaseorderpagetsx1017", { p1: group.rows.reduce((sum, row) => sum + (row.roundedSuggestedRestockBeforeIncoming ?? 0), 0) })}</div>
                                        </td>
                                    </tr>
                                ) : null}
                                {(groupBy !== "none" && collapsedGroups.has(group.key) ? [] : group.rows).map((row) => (
                                    <tr key={row.productId}>
                                        <td className="border border-(--line) px-4 py-3">{row.productName}</td>
                                        <td className="border border-(--line) px-4 py-3">{Math.ceil(row.soldInPeriod)}</td>
                                        <td className="border border-(--line) px-4 py-3 align-top">
                                            <span className="font-semibold">{Math.ceil(row.currentStock)}</span>
                                            {(row.stockByLot ?? []).length > 0 ? (
                                                <div className="mt-1 space-y-1.5">
                                                    {(row.stockByLot ?? []).map((lot) => (
                                                        <div key={lot.lotName} className="text-xs">
                                                            <p className="whitespace-nowrap font-medium">
                                                                {lot.lotName} <span className="text-(--ink-soft)">({Math.ceil(lot.quantity)})</span>
                                                            </p>
                                                            <ul className="ms-3 border-s border-(--line) ps-2 text-(--ink-soft)">
                                                                {lot.warehouses.map((warehouse) => (
                                                                    <li key={warehouse.name} className="whitespace-nowrap">
                                                                        {warehouse.name} · {Math.ceil(warehouse.quantity)}
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : null}
                                        </td>
                                        <td className="border border-(--line) px-4 py-3">
                                            {row.incomingQty > 0 ? (
                                                <>
                                                    <span className="font-semibold text-sky-700">{Math.ceil(row.incomingQty)}</span>
                                                    <ul className="mt-1 space-y-0.5 text-xs text-(--ink-soft)">
                                                        {row.incomingOrders.map((order) => (
                                                            <li key={order.name} className="whitespace-nowrap">
                                                                <span className="font-medium text-(--ink)">{order.name}</span> · {Math.ceil(order.quantity)}
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </>
                                            ) : (
                                                <span className="text-(--ink-soft)">—</span>
                                            )}
                                        </td>
                                        {showExcludedColumn ? (
                                            <td className="border border-(--line) px-4 py-3 align-top">
                                                {row.excludedItems.length > 0 ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => setExcludedFor(row)}
                                                        className="rounded-lg border border-(--line) bg-white px-3 py-1 text-xs font-medium hover:bg-(--chip)"
                                                    >
                                                        {t("po.excludedQty")}
                                                        <span className="ms-1.5 text-(--ink-soft)">
                                                            {[
                                                                row.excludedSoldQty > 0 ? t("po.nSold", { count: Math.ceil(row.excludedSoldQty) }) : null,
                                                                row.excludedIncomingQty > 0 ? t("po.nIncoming", { count: Math.ceil(row.excludedIncomingQty) }) : null,
                                                            ]
                                                                .filter(Boolean)
                                                                .join(" · ")}
                                                        </span>
                                                    </button>
                                                ) : (
                                                    <span className="text-(--ink-soft)">—</span>
                                                )}
                                            </td>
                                        ) : null}
                                        <td className="border border-(--line) px-4 py-3">{Math.ceil(row.averageMonthlySales)}</td>
                                        <td
                                            className={`border border-(--line) px-4 py-3 font-medium ${row.isOverStock ? "text-red-600" : "text-green-600"}`}
                                        >
                                            {row.restockDisplayValue}
                                            <div className="mt-0.5 text-xs font-normal leading-tight text-(--ink-soft)">
                                                {t("po.withoutOtw", { value: row.restockBeforeIncomingDisplayValue })}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                                    </Fragment>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : null}
            </div>

            {excludedFor ? (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
                    onClick={() => setExcludedFor(null)}
                    role="dialog"
                    aria-modal="true"
                >
                    <div className="max-h-[85vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-(--card) p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h3 className="font-display text-xl">{t("po.excludedQuantity")}</h3>
                                <p className="mt-0.5 text-sm text-(--ink-soft)">{excludedFor.productName}</p>
                            </div>
                            <button type="button" onClick={() => setExcludedFor(null)} className="rounded-lg px-2 py-1 text-sm text-(--ink-soft)">
                                {t("po.close")}
                            </button>
                        </div>

                        {(["sale", "purchase"] as const).map((kind) => {
                            const items = excludedFor.excludedItems.filter((item) => item.kind === kind);
                            if (items.length === 0) return null;
                            const total = items.reduce((sum, item) => sum + item.quantity, 0);
                            return (
                                <div key={kind} className="mt-4">
                                    <p className="text-sm font-semibold">
                                        {kind === "sale" ? t("po.removedFromSoldIn") : t("po.removedFromOnThe")}
                                        <span className="ms-2 font-normal text-(--ink-soft)">{t("po.totalCount", { count: Math.ceil(total) })}</span>
                                    </p>
                                    <div className="mt-2 overflow-x-auto rounded-xl border border-(--line)">
                                        <table className="min-w-full text-start text-sm">
                                            <thead className="bg-(--chip) text-(--ink-soft)">
                                                <tr>
                                                    <th className="px-3 py-2 font-medium">{kind === "sale" ? t("po.salesOrder") : t("po.purchaseOrderCol")}</th>
                                                    <th className="px-3 py-2 font-medium">{kind === "sale" ? t("po.customer") : t("po.vendor")}</th>
                                                    <th className="px-3 py-2 font-medium">{t("po.reason")}</th>
                                                    <th className="px-3 py-2 text-end font-medium">{t("po.qty")}</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {items.map((item) => (
                                                    <tr key={`${item.document}-${item.reasons.join()}-${item.quantity}`} className="border-t border-(--line)">
                                                        <td className="px-3 py-2 font-medium">{item.document}</td>
                                                        <td className="px-3 py-2 text-(--ink-soft)">{item.partner || "—"}</td>
                                                        <td className="px-3 py-2">{item.reasons.join(", ")}</td>
                                                        <td className="px-3 py-2 text-end font-medium">{Math.ceil(item.quantity)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            ) : null}
        </section>
    );
}
