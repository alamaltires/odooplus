"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, ChevronRight, Download, FileSpreadsheet, Plus, Search, ShoppingCart, X } from "lucide-react";
import {
    createSalesQuotation,
    getCustomers,
    getPriceListFacets,
    getPriceListFilterOptions,
    getPriceListRequest,
    getPricelists,
    getProductBrands,
    getProductOrigins,
    type PriceListFacets,
    type PriceListFilterOptions,
    type PriceListResponse,
    type PriceListRow,
    type PricelistOption,
} from "@/lib/client-odoo";
import { subscribeSelectedCompanyIds } from "@/lib/company-filter";
import { Select2, type Select2Option } from "@/components/select2";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";
import { fmtNumber } from "@/lib/i18n/format";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { writeWorkbook } from "@/lib/client-activity";

type Option = { id: number | string; name: string };
type FilterField = "brand" | "origin" | "category" | "oe" | "lot" | "year" | "source" | "location" | "searchName";
type FilterRow = { id: number; field: FilterField; mode: "is" | "isnot"; values: Array<number | string> };
// Very long lists (lot numbers) only render the first matches; typing narrows them.
const MAX_SHOWN = 200;
// 0 means "show all".
const PAGE_SIZES = [25, 50, 100, 250, 0];

/** A searchable dropdown with tick boxes; the picks show as removable chips underneath. */
function MultiPick({
    label,
    hint,
    tone,
    options,
    lookup,
    value,
    onChange,
    disabledHint,
    hideLabel = false,
}: {
    label: string;
    hint: string;
    tone: "include" | "exclude";
    options: Option[];
    /** Every possible option, so chips keep their names when `options` shrinks. */
    lookup?: Option[];
    value: Array<number | string>;
    onChange: (next: Array<number | string>) => void;
    /** When set, the picker is locked and shows this instead. */
    disabledHint?: string;
    hideLabel?: boolean;
}) {
    const { t } = useI18n();
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState("");
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        function onDown(event: MouseEvent) {
            if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
        }
        function onKey(event: KeyboardEvent) {
            if (event.key === "Escape") setOpen(false);
        }
        document.addEventListener("mousedown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("mousedown", onDown);
            document.removeEventListener("keydown", onKey);
        };
    }, [open]);

    const filtered = useMemo(() => {
        const query = search.trim().toLowerCase();
        return query ? options.filter((option) => option.name.toLowerCase().includes(query)) : options;
    }, [options, search]);
    const chipTone = tone === "include" ? "bg-[rgba(74,184,72,0.14)] text-emerald-800" : "bg-[rgba(229,26,39,0.1)] text-(--brand)";
    const picked = useMemo(() => {
        const byId = new Map((lookup ?? options).map((option) => [option.id, option]));
        return value.map((id) => byId.get(id) ?? { id, name: String(id) });
    }, [options, lookup, value]);

    return (
        <div ref={ref} className="relative">
            {hideLabel ? null : <p className="mb-1 text-sm font-medium">{label}</p>}
            <button
                type="button"
                onClick={() => setOpen((current) => !current)}
                disabled={Boolean(disabledHint)}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-(--line) bg-white px-3 py-2 text-start text-sm disabled:cursor-not-allowed disabled:bg-(--chip)/60"
                aria-expanded={open}
            >
                <span className={value.length === 0 || disabledHint ? "text-(--ink-soft)" : "font-medium"}>
                    {disabledHint ?? (value.length === 0 ? hint : t("pl.selectedCount", { count: fmtNumber(value.length) }))}
                </span>
                <ChevronDown className={`h-4 w-4 text-(--ink-soft) transition ${open ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>

            {open ? (
                <div className="absolute inset-x-0 z-30 mt-1 overflow-hidden rounded-xl border border-(--line) bg-white shadow-lg">
                    <div className="relative border-b border-(--line) p-2">
                        <Search className="pointer-events-none absolute start-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                        <input
                            autoFocus
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder={t("pl.searchEllipsis")}
                            className="w-full rounded-lg border border-(--line) py-1.5 ps-8 pe-3 text-sm focus:outline-none"
                        />
                    </div>
                    <ul className="max-h-60 overflow-x-hidden overflow-y-auto p-1">
                        {filtered.length > 0 ? (
                            <li>
                                <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-semibold hover:bg-(--chip)">
                                    <input
                                        type="checkbox"
                                        checked={filtered.every((option) => value.includes(option.id))}
                                        onChange={(event) => {
                                            const ids = filtered.map((option) => option.id);
                                            onChange(event.target.checked ? Array.from(new Set([...value, ...ids])) : value.filter((id) => !ids.includes(id)));
                                        }}
                                        className="h-4 w-4 rounded border-(--line)"
                                    />
                                    <span>{search.trim() ? t("pl.allMatching") : t("pl.all")}</span>
                                </label>
                            </li>
                        ) : null}
                        {filtered.length === 0 ? <li className="px-3 py-2 text-sm text-(--ink-soft)">{t("pl.noMatches")}</li> : null}
                        {filtered.slice(0, MAX_SHOWN).map((option) => {
                            const checked = value.includes(option.id);
                            return (
                                <li key={option.id}>
                                    <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm hover:bg-(--chip)">
                                        <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() => onChange(checked ? value.filter((id) => id !== option.id) : [...value, option.id])}
                                            className="h-4 w-4 rounded border-(--line)"
                                        />
                                        <span className="min-w-0 break-words">{option.name}</span>
                                    </label>
                                </li>
                            );
                        })}
                        {filtered.length > MAX_SHOWN ? (
                            <li className="px-3 py-2 text-center text-xs text-(--ink-soft)">
                                {t("pl.showingOf", { shown: MAX_SHOWN, total: fmtNumber(filtered.length) })}
                            </li>
                        ) : null}
                    </ul>
                </div>
            ) : null}

            {picked.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                    {picked.map((option) => (
                        <span key={option.id} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${chipTone}`}>
                            {option.name}
                            <button type="button" onClick={() => onChange(value.filter((id) => id !== option.id))} aria-label={t("pl.remove", { name: option.name })}>
                                <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                        </span>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

const RULE_COMPUTE: Record<string, MessageKey> = { fixed: "pl.ruleFixed", percentage: "pl.rulePercentage", formula: "pl.ruleFormula" };
const RULE_APPLIED: Record<string, MessageKey> = {
    "0_product_variant": "pl.appliedVariant",
    "1_product": "pl.appliedProduct",
    "2_product_category": "pl.appliedCategory",
    "3_global": "pl.appliedGlobal",
};

function lotLabel(row: PriceListRow) {
    if (!row.lotName) return "";
    return row.lotYear ? `${row.lotName} (${row.lotYear})` : row.lotName;
}

/** Type or paste several texts (comma, semicolon or one per line); each becomes a removable chip. */
function TextChips({ value, onChange, placeholder }: { value: string[]; onChange: (next: string[]) => void; placeholder: string }) {
    const { t } = useI18n();
    const [draft, setDraft] = useState("");

    function commit(raw: string) {
        const parts = raw.split(/[\n\r,;\t]+/).map((part) => part.trim()).filter(Boolean);
        if (parts.length === 0) return;
        onChange(Array.from(new Set([...value, ...parts])));
        setDraft("");
    }

    return (
        <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-xl border border-(--line) bg-white px-2 py-1.5">
            {value.map((text) => (
                <span key={text} className="inline-flex items-center gap-1 rounded-full bg-(--chip) px-2.5 py-0.5 text-xs font-medium">
                    {text}
                    <button type="button" onClick={() => onChange(value.filter((item) => item !== text))} aria-label={t("pl.remove", { name: text })}>
                        <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                </span>
            ))}
            <input
                value={draft}
                onChange={(event) => {
                    const text = event.target.value;
                    // A comma / semicolon typed at the end closes the current chip.
                    if (/[,;]$/.test(text)) commit(text);
                    else setDraft(text);
                }}
                onKeyDown={(event) => {
                    if (event.key === "Enter") {
                        event.preventDefault();
                        commit(draft);
                    } else if (event.key === "Backspace" && draft === "" && value.length > 0) {
                        onChange(value.slice(0, -1));
                    }
                }}
                onPaste={(event) => {
                    const text = event.clipboardData.getData("text");
                    if (/[\n\r,;\t]/.test(text)) {
                        event.preventDefault();
                        commit(text);
                    }
                }}
                onBlur={() => commit(draft)}
                placeholder={value.length === 0 ? placeholder : t("pl.addAnother")}
                className="min-w-40 flex-1 bg-transparent px-1 py-0.5 text-sm focus:outline-none"
                aria-label={t("pl.searchNames")}
            />
        </div>
    );
}

function formatPrice(value: number | null | undefined) {
    return value === null || value === undefined ? "-" : fmtNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function PriceListRequest() {
    const { t, tn } = useI18n();
    const [brands, setBrands] = useState<Option[]>([]);
    const [origins, setOrigins] = useState<Option[]>([]);
    const [pricelists, setPricelists] = useState<PricelistOption[]>([]);
    const [optionsError, setOptionsError] = useState<string | null>(null);
    const [listsRestricted, setListsRestricted] = useState(false);
    const [listsLoaded, setListsLoaded] = useState(false);

    const [filterOptions, setFilterOptions] = useState<PriceListFilterOptions | null>(null);
    const [facets, setFacets] = useState<PriceListFacets | null>(null);
    const lotOptions = useMemo(() => (filterOptions?.lots ?? []).map((name) => ({ id: name, name })), [filterOptions]);
    // Each row reads "<field> is / is not <values>"; rows combine with AND.
    const [filterRows, setFilterRows] = useState<FilterRow[]>([]);
    const nextRowId = useRef(1);
    const collect = (field: FilterField, mode: "is" | "isnot") =>
        Array.from(new Set(filterRows.filter((row) => row.field === field && row.mode === mode).flatMap((row) => row.values)));
    const brandIds = useMemo(() => collect("brand", "is"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const excludeBrandIds = useMemo(() => collect("brand", "isnot"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const originIds = useMemo(() => collect("origin", "is"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const excludeOriginIds = useMemo(() => collect("origin", "isnot"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const categoryIds = useMemo(() => collect("category", "is"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const excludeCategoryIds = useMemo(() => collect("category", "isnot"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const oeValues = useMemo(() => collect("oe", "is"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const excludeOeValues = useMemo(() => collect("oe", "isnot"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const lotNames = useMemo(() => collect("lot", "is"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const excludeLotNames = useMemo(() => collect("lot", "isnot"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const yearValues = useMemo(() => collect("year", "is"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const excludeYearValues = useMemo(() => collect("year", "isnot"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const sourceValues = useMemo(() => collect("source", "is"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const excludeSourceValues = useMemo(() => collect("source", "isnot"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const locationIds = useMemo(() => collect("location", "is"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const excludeLocationIds = useMemo(() => collect("location", "isnot"), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    // Typed texts: blanks are ignored.
    const searchNames = useMemo(() => collect("searchName", "is").map(String), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const excludeSearchNames = useMemo(() => collect("searchName", "isnot").map(String), [filterRows]); // eslint-disable-line react-hooks/exhaustive-deps
    const [pricelistIds, setPricelistIds] = useState<number[]>([]);
    const [hideOutOfStock, setHideOutOfStock] = useState(true);
    const [hideUnpriced, setHideUnpriced] = useState(true);
    const [onlyUnpriced, setOnlyUnpriced] = useState(false);
    // Columns unticked in the table header are left out of the Excel file.
    const [hiddenCols, setHiddenCols] = useState<Set<string>>(new Set());

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<PriceListResponse | null>(null);
    const [search, setSearch] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(50);
    // null = the order Odoo data came in (brand, then product). The same order is used for the Excel file.
    // Cost is only shown to purchasers, sales managers and admins (the server only sends it to them too).
    const { role } = useAuth();
    const showCost = role === "purchase" || role === "sales_manager" || role === "admin";
    const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
    const [exporting, setExporting] = useState(false);
    // "Create sales order" popup: pick the customer (and which price column to use), then create.
    const [orderOpen, setOrderOpen] = useState(false);
    const [orderCustomers, setOrderCustomers] = useState<Select2Option[]>([]);
    const [orderCustomersLoading, setOrderCustomersLoading] = useState(false);
    const [orderCustomerId, setOrderCustomerId] = useState("");
    const [orderPricelistId, setOrderPricelistId] = useState("");
    const [orderSubmitting, setOrderSubmitting] = useState(false);
    const [orderError, setOrderError] = useState<string | null>(null);
    const [orderCreated, setOrderCreated] = useState<Array<{ id: number; name: string; companyName: string }> | null>(null);
    // Rows ticked for the export (by row key). Everything starts ticked after a build.
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const headerCheckbox = useRef<HTMLInputElement>(null);

    // Each list loads on its own, so one failing never hides the others (the pricelists in particular).
    useEffect(() => {
        const failures: string[] = [];
        const report = (what: string, reason: unknown) =>
            failures.push(`${what}: ${reason instanceof Error ? reason.message : t("pl.loadFailed")}`);
        Promise.allSettled([getProductBrands(), getProductOrigins(), getPricelists(), getPriceListFilterOptions()]).then(([brandData, originData, listData, extraData]) => {
            if (brandData.status === "fulfilled") setBrands(brandData.value.brands);
            else report(t("pl.brandsLbl"), brandData.reason);
            if (originData.status === "fulfilled") setOrigins(originData.value.origins);
            else report(t("pl.originsLbl"), originData.reason);
            if (listData.status === "fulfilled") {
                setPricelists(listData.value.pricelists);
                setListsRestricted(listData.value.restricted === true);
            }
            else report(t("pl.pricelistsLbl"), listData.reason);
            if (extraData.status === "fulfilled") setFilterOptions(extraData.value);
            else report(t("pl.catsLbl"), extraData.reason);
            setListsLoaded(true);
            if (failures.length > 0) setOptionsError(failures.join(" · "));
        });
    }, [t]);

    // Locations belong to companies: reload them when the sidebar company selection changes.
    useEffect(() => {
        let first = true;
        let stale = false;
        const unsubscribe = subscribeSelectedCompanyIds(() => {
            if (first) return;
            getPriceListFilterOptions()
                .then((options) => {
                    if (stale) return;
                    setFilterOptions(options);
                    const valid = new Set(options.locations.map((location) => location.id));
                    setFilterRows((current) =>
                        current.map((row) => (row.field === "location" ? { ...row, values: row.values.filter((value) => valid.has(Number(value))) } : row))
                    );
                })
                .catch(() => undefined);
        });
        first = false;
        return () => {
            stale = true;
            unsubscribe();
        };
    }, []);

    // "Is not" rows only offer what exists inside the products the "is" rows select: ask Odoo which options are left.
    useEffect(() => {
        let stale = false;
        const timer = window.setTimeout(() => {
            getPriceListFacets({ brandIds: brandIds.map(Number), originIds: originIds.map(Number), categoryIds: categoryIds.map(Number), oeValues, lotNames: lotNames.map(String), searchNames })
                .then((data) => {
                    if (!stale) setFacets(data);
                })
                .catch(() => {
                    if (!stale) setFacets(null);
                });
        }, 350);
        return () => {
            stale = true;
            window.clearTimeout(timer);
        };
    }, [brandIds, originIds, categoryIds, oeValues, lotNames, searchNames]);

    // An "is not" value that no longer exists inside the selection is dropped.
    useEffect(() => {
        if (!facets) return;
        const timer = window.setTimeout(() => {
            const available: Record<Exclude<FilterField, "searchName" | "location" | "year" | "source">, Array<{ id: number | string }>> = {
                brand: facets.brands,
                origin: facets.origins,
                category: facets.categories,
                oe: facets.oe ?? [],
                lot: facets.lots,
            };
            setFilterRows((current) => {
                let changed = false;
                const next = current.map((row) => {
                    if (row.mode !== "isnot" || row.field === "searchName" || row.field === "location" || row.field === "year" || row.field === "source") return row;
                    const ids = new Set(available[row.field].map((item) => item.id));
                    const values = row.values.filter((value) => ids.has(value));
                    if (values.length === row.values.length) return row;
                    changed = true;
                    return { ...row, values };
                });
                return changed ? next : current;
            });
        }, 0);
        return () => window.clearTimeout(timer);
    }, [facets]);

    const withCounts = (items: Array<{ id: number | string; name: string; count: number }> | undefined, fallback: Option[]): Option[] =>
        items ? items.map((item) => ({ id: item.id, name: `${item.name} (${fmtNumber(item.count)})` })) : fallback;

    const oeAvailable = !filterOptions || Boolean(filterOptions.oe);
    const fieldChoices: Array<{ value: FilterField; label: string }> = [
        { value: "brand", label: t("pl.fBrand") },
        { value: "origin", label: t("pl.fOrigin") },
        { value: "category", label: t("pl.fCategory") },
        ...(oeAvailable ? [{ value: "oe" as const, label: filterOptions?.oe?.label ?? t("pl.fOe") }] : []),
        { value: "lot", label: t("pl.fLot") },
        ...(!filterOptions || filterOptions.years ? [{ value: "year" as const, label: t("pl.fYear") }] : []),
        ...(!filterOptions || filterOptions.sources ? [{ value: "source" as const, label: t("pl.fSource") }] : []),
        { value: "location", label: t("pl.fLocation") },
        { value: "searchName", label: t("pl.fSearchName") },
    ];
    const fieldLabel = (field: FilterField) => fieldChoices.find((choice) => choice.value === field)?.label ?? field;
    const baseOptions = (field: FilterField): Option[] =>
        field === "brand" ? brands : field === "origin" ? origins : field === "category" ? filterOptions?.categories ?? [] : field === "oe" ? filterOptions?.oe?.options ?? [] : field === "lot" ? lotOptions : field === "location" ? filterOptions?.locations ?? [] : field === "year" ? filterOptions?.years ?? [] : field === "source" ? filterOptions?.sources ?? [] : [];
    const rowOptions = (row: FilterRow): Option[] => {
        if (row.mode === "is" || row.field === "searchName" || row.field === "location" || row.field === "year" || row.field === "source") return baseOptions(row.field);
        const items =
            row.field === "brand" ? facets?.brands : row.field === "origin" ? facets?.origins : row.field === "category" ? facets?.categories : row.field === "oe" ? facets?.oe ?? undefined : facets?.lots;
        return withCounts(items, baseOptions(row.field));
    };

    function addFilterRow() {
        const used = new Set(filterRows.map((row) => row.field));
        const field = fieldChoices.find((choice) => !used.has(choice.value))?.value ?? "brand";
        const hasInclude = filterRows.some((row) => row.field === field && row.mode === "is");
        setFilterRows((current) => [...current, { id: nextRowId.current++, field, mode: hasInclude ? "isnot" : "is", values: [] }]);
    }
    const updateFilterRow = (id: number, patch: Partial<FilterRow>) =>
        setFilterRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));

    // One readable sentence of what the filters add up to.
    const filterSummary = filterRows
        .filter((row) => row.values.length > 0)
        .map((row) => {
            const names = new Map(baseOptions(row.field).map((option) => [option.id, option.name]));
            const list = row.field === "searchName" ? row.values.map((value) => `“${String(value)}”`).join(t("pl.or")) : row.values.map((value) => names.get(value) ?? String(value)).join(t("pl.or"));
            return `${fieldLabel(row.field)} ${row.mode === "is" ? (row.field === "searchName" ? t("pl.opContains") : t("pl.opIs")) : row.field === "searchName" ? t("pl.opNotContains") : t("pl.opIsNot")} ${list}`;
        });

    // A whole-catalogue list is never what is wanted: at least one filter with a value is required.
    const hasFilters = filterRows.some((row) => row.values.length > 0);

    async function generate() {
        if (!hasFilters) {
            setError(t("pl.errNoFilter"));
            return;
        }
        if (pricelistIds.length === 0) {
            setError(t("pl.errNoPricelist"));
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const numbers = (values: Array<number | string>) => values.map(Number);
            const data = await getPriceListRequest({
                brandIds: numbers(brandIds),
                excludeBrandIds: numbers(excludeBrandIds),
                originIds: numbers(originIds),
                excludeOriginIds: numbers(excludeOriginIds),
                categoryIds: numbers(categoryIds),
                excludeCategoryIds: numbers(excludeCategoryIds),
                oeValues,
                excludeOeValues,
                lotNames: lotNames.map(String),
                excludeLotNames: excludeLotNames.map(String),
                locationIds: numbers(locationIds),
                excludeLocationIds: numbers(excludeLocationIds),
                searchNames,
                excludeSearchNames,
                yearValues,
                excludeYearValues,
                sourceValues,
                excludeSourceValues,
                pricelistIds,
                inStockOnly: hideOutOfStock,
                onlyPriced: hideUnpriced && !onlyUnpriced,
                onlyUnpriced,
            });
            setResult(data);
            setSelected(new Set(data.rows.map((row) => row.key)));
            setPage(1);
            setSearch("");
        } catch (requestError) {
            setError(requestError instanceof Error ? requestError.message : t("pl.errBuild"));
        } finally {
            setLoading(false);
        }
    }

    const baseRows = useMemo(() => {
        if (!result) return [];
        const query = search.trim().toLowerCase();
        const filtered = query ? result.rows.filter((row) => `${row.searchName} ${row.sku} ${row.factoryCode} ${row.name} ${row.category} ${row.brand} ${row.origin} ${row.pattern} ${row.rim} ${row.lotName} ${row.lotYear}`.toLowerCase().includes(query)) : result.rows;
        if (!sort) return filtered;

        const text = (row: PriceListRow): string | number | null => {
            switch (sort.key) {
                case "searchName": return row.searchName;
                case "sku": return row.sku;
                case "factoryCode": return row.factoryCode;
                case "name": return row.name;
                case "category": return row.category;
                case "brand": return row.brand;
                case "origin": return row.origin;
                case "pattern": return row.pattern;
                case "rim": return row.rim;
                case "lot": return row.lotName;
                case "available": return row.available;
                case "cost": return row.cost ?? null;
                default: return sort.key.startsWith("price:") ? row.prices[sort.key.slice(6)] ?? null : "";
            }
        };
        const factor = sort.dir === "asc" ? 1 : -1;
        return [...filtered].sort((a, b) => {
            const left = text(a);
            const right = text(b);
            // Empty values always go last, whichever way it is sorted.
            if (left === null || left === "") return right === null || right === "" ? 0 : 1;
            if (right === null || right === "") return -1;
            if (typeof left === "number" && typeof right === "number") return (left - right) * factor;
            return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" }) * factor;
        });
    }, [result, search, sort]);

    // Optional grouping (user's choice): rows of one product / brand / lot sit together under a header row.
    const [groupBy, setGroupBy] = useState<"none" | "product" | "brand" | "lot">("none");
    const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
    const groupKeyOf = (row: PriceListRow) =>
        groupBy === "product" ? String(row.productId) : groupBy === "brand" ? row.brand || "No brand" : row.lotName || "No lot";
    const shownRows = useMemo(() => {
        if (groupBy === "none") return baseRows;
        const groups = new Map<string, PriceListRow[]>();
        for (const row of baseRows) {
            const key = groupBy === "product" ? String(row.productId) : groupBy === "brand" ? row.brand || "No brand" : row.lotName || "No lot";
            groups.set(key, [...(groups.get(key) ?? []), row]);
        }
        return Array.from(groups.values()).flat();
    }, [baseRows, groupBy]);
    const rowsByGroup = useMemo(() => {
        const groups = new Map<string, PriceListRow[]>();
        for (const row of shownRows) {
            const key = groupBy === "product" ? String(row.productId) : groupBy === "brand" ? row.brand || "No brand" : row.lotName || "No lot";
            groups.set(key, [...(groups.get(key) ?? []), row]);
        }
        return groups;
    }, [shownRows, groupBy]);
    const toggleGroupSelection = (key: string) => {
        const rows = rowsByGroup.get(key) ?? [];
        const allOn = rows.every((row) => selected.has(row.key));
        setSelected((current) => {
            const next = new Set(current);
            for (const row of rows) {
                if (allOn) next.delete(row.key);
                else next.add(row.key);
            }
            return next;
        });
    };
    // What the pages are cut from: every row of every group, except that a collapsed group only keeps one
    // entry (its header), so folded groups don't leave empty pages and all groups are reachable.
    const listRows = useMemo(() => {
        if (groupBy === "none" || collapsedGroups.size === 0) return shownRows;
        const seen = new Set<string>();
        return shownRows.filter((row) => {
            const key = groupKeyOf(row);
            if (!collapsedGroups.has(key)) return true;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    }, [shownRows, groupBy, collapsedGroups]); // eslint-disable-line react-hooks/exhaustive-deps
    const pageCount = pageSize === 0 ? 1 : Math.max(1, Math.ceil(listRows.length / pageSize));
    const currentPage = Math.min(page, pageCount);
    const pageRows = pageSize === 0 ? listRows : listRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
    const firstShown = listRows.length === 0 ? 0 : (currentPage - 1) * (pageSize === 0 ? 0 : pageSize) + 1;
    const lastShown = firstShown === 0 ? 0 : firstShown - 1 + pageRows.length;

    // First, last, and a window of pages around the current one.
    const pageNumbers = (() => {
        const numbers = new Set<number>([1, pageCount, currentPage - 1, currentPage, currentPage + 1]);
        if (currentPage <= 3) [2, 3, 4].forEach((n) => numbers.add(n));
        if (currentPage >= pageCount - 2) [pageCount - 1, pageCount - 2, pageCount - 3].forEach((n) => numbers.add(n));
        const sorted = Array.from(numbers).filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b);
        const out: Array<number | "gap"> = [];
        sorted.forEach((n, index) => {
            if (index > 0 && n - sorted[index - 1] > 1) out.push("gap");
            out.push(n);
        });
        return out;
    })();

    // The tick boxes act on what the table currently lists (after the filter box); the export takes those that are ticked.
    const selectedShown = useMemo(() => shownRows.filter((row) => selected.has(row.key)), [shownRows, selected]);
    const allShownSelected = shownRows.length > 0 && selectedShown.length === shownRows.length;
    useEffect(() => {
        if (headerCheckbox.current) headerCheckbox.current.indeterminate = selectedShown.length > 0 && !allShownSelected;
    }, [selectedShown.length, allShownSelected]);

    function toggleAllShown() {
        setSelected((current) => {
            const next = new Set(current);
            if (allShownSelected) for (const row of shownRows) next.delete(row.key);
            else for (const row of shownRows) next.add(row.key);
            return next;
        });
    }

    function toggleRow(key: string) {
        setSelected((current) => {
            const next = new Set(current);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    }

    function sortBy(key: string) {
        setSort((current) => (current?.key !== key ? { key, dir: "asc" } : current.dir === "asc" ? { key, dir: "desc" } : null));
        setPage(1);
    }

    const sortHeader = (key: string, label: string, align: "left" | "right" = "left") => (
        <th
            key={key}
            aria-sort={sort?.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
            className={`whitespace-nowrap border border-(--line) p-0 font-medium ${align === "right" ? "text-end" : ""}`}
        >
            <label className={`flex cursor-pointer items-center gap-1.5 border-b border-(--line)/70 px-3 py-1 text-[10px] font-normal uppercase tracking-wide text-(--ink-soft) ${align === "right" ? "justify-end" : ""}`} title={t("pl.includeColumnTitle")}>
                <input
                    type="checkbox"
                    checked={!hiddenCols.has(key)}
                    onChange={() =>
                        setHiddenCols((current) => {
                            const next = new Set(current);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            return next;
                        })
                    }
                    className="h-3.5 w-3.5 rounded border-(--line)"
                    aria-label={t("pl.includeColumn", { label })}
                />
                {t("pl.excel")}
            </label>
            <button
                type="button"
                onClick={() => sortBy(key)}
                className={`flex w-full items-center gap-1 px-3 py-2 transition hover:bg-white/70 hover:text-(--ink) ${align === "right" ? "justify-end" : ""} ${sort?.key === key ? "text-(--brand)" : ""}`}
                title={t("pl.sortTitle")}
            >
                {label}
                {sort?.key === key ? (
                    sort.dir === "asc" ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : <ArrowDown className="h-3 w-3" aria-hidden="true" />
                ) : (
                    <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden="true" />
                )}
            </button>
        </th>
    );

    function openOrderPopup() {
        setOrderError(null);
        setOrderCreated(null);
        setOrderPricelistId((current) => (result?.pricelists.some((list) => String(list.id) === current) ? current : String(result?.pricelists[0]?.id ?? "")));
        setOrderOpen(true);
        if (orderCustomers.length > 0) return;
        setOrderCustomersLoading(true);
        getCustomers()
            .then((data) => setOrderCustomers(data.customers.map((customer) => ({ value: String(customer.id), label: customer.name }))))
            .catch((loadError) => setOrderError(loadError instanceof Error ? loadError.message : t("stock.customersFailed")))
            .finally(() => setOrderCustomersLoading(false));
    }

    // Ticked products with a price in the chosen column and stock to sell.
    const orderLines = useMemo(
        () =>
            selectedShown
                .map((row) => ({ row, price: row.prices[orderPricelistId] ?? null }))
                .filter((item): item is { row: PriceListRow; price: number } => item.price !== null && item.price > 0 && item.row.available > 0),
        [selectedShown, orderPricelistId]
    );

    async function createOrder() {
        if (!orderCustomerId) {
            setOrderError(t("pl.errCustomer"));
            return;
        }
        setOrderSubmitting(true);
        setOrderError(null);
        try {
            const data = await createSalesQuotation({
                customerId: Number(orderCustomerId),
                lines: orderLines.map(({ row, price }) => ({
                    productId: row.productId,
                    quantity: row.available,
                    priceUnit: price,
                    companyId: null,
                    description: row.lotName ? `${row.name}\nLot: ${lotLabel(row)}` : undefined,
                })),
            });
            setOrderCreated(data.quotations);
        } catch (createError) {
            setOrderError(createError instanceof Error ? createError.message : t("stock.createFailed"));
        } finally {
            setOrderSubmitting(false);
        }
    }

    const priceHeader = (list: PricelistOption) => (list.currency ? `${list.name} (${list.currency})` : list.name);

    async function download() {
        if (!result || selectedShown.length === 0) return;
        setExporting(true);
        try {
            const XLSX = await import("xlsx");
            type ExportColumn = { key: string; header: string; width: number; value: (row: PriceListRow) => string | number };
            const allColumns: ExportColumn[] = [
                { key: "searchName", header: t("pl.xlSearchName"), width: 24, value: (row) => row.searchName },
                { key: "sku", header: t("pl.xlSku"), width: 18, value: (row) => row.sku },
                { key: "factoryCode", header: t("pl.xlFactoryCode"), width: 18, value: (row) => row.factoryCode },
                { key: "name", header: t("pl.xlProduct"), width: 46, value: (row) => row.name },
                { key: "category", header: t("pl.xlCategory"), width: 18, value: (row) => row.category },
                { key: "brand", header: t("pl.xlBrand"), width: 16, value: (row) => row.brand },
                { key: "origin", header: t("pl.xlOrigin"), width: 14, value: (row) => row.origin },
                { key: "pattern", header: t("pl.xlPattern"), width: 18, value: (row) => row.pattern },
                { key: "rim", header: t("pl.xlRim"), width: 8, value: (row) => row.rim },
                { key: "lot", header: t("pl.xlYear"), width: 8, value: (row) => row.lotYear },
                { key: "available", header: t("pl.xlAvailable"), width: 12, value: (row) => row.available },
                ...(showCost ? [{ key: "cost", header: t("pl.xlCost"), width: 12, value: (row: PriceListRow): string | number => row.cost ?? "" }] : []),
                ...result.pricelists.map((list) => ({
                    key: `price:${list.id}`,
                    header: priceHeader(list),
                    width: 18,
                    value: (row: PriceListRow): string | number => row.prices[String(list.id)] ?? "",
                })),
            ];
            const columns = allColumns.filter((column) => !hiddenCols.has(column.key));
            if (columns.length === 0) {
                setError(t("pl.errTickColumn"));
                return;
            }
            const sheetRows = selectedShown.map((row: PriceListRow) => Object.fromEntries(columns.map((column) => [column.header, column.value(row)])));
            const worksheet = XLSX.utils.json_to_sheet(sheetRows);
            worksheet["!cols"] = columns.map((column) => ({ wch: column.width }));
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, t("pl.xlSheet"));
            writeWorkbook(XLSX, workbook, `price-list-${new Date().toISOString().slice(0, 10)}.xlsx`);
        } catch (exportError) {
            setError(exportError instanceof Error ? exportError.message : t("pl.errExcel"));
        } finally {
            setExporting(false);
        }
    }

    return (
        <div className="space-y-4">
            <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                <div className="flex items-start gap-3">
                    <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-(--brand)" aria-hidden="true" />
                    <div>
                        <h2 className="font-display text-xl">{t("pl.title")}</h2>
                        <p className="mt-1 text-sm text-(--ink-soft)">
                            {t("pl.intro")}
                        </p>
                    </div>
                </div>

                {optionsError ? <p className="mt-3 text-sm text-red-600">{optionsError}</p> : null}

                <div className="mt-5">
                    <p className="text-sm font-medium">
                        {t("pl.filters")}
                        <span className="ms-1.5 text-xs font-normal text-(--ink-soft)">{t("pl.everyRow")}</span>
                    </p>

                    {filterRows.length === 0 ? (
                        <p className="mt-2 rounded-xl border border-dashed border-(--line) px-3 py-4 text-center text-sm text-(--ink-soft)">
                            {t("pl.addAtLeast")}
                        </p>
                    ) : (
                        <div className="mt-2 space-y-2">
                            {filterRows.map((row) => {
                                const limitedBy =
                                    row.mode === "isnot" && row.field !== "category" && row.field !== "searchName" && row.field !== "year" && row.field !== "source" && filterRows.some((other) => other.field === row.field && other.mode === "is" && other.values.length > 0);
                                return (
                                    <div key={row.id} className="rounded-xl border border-(--line) bg-white p-2.5">
                                        <div className="flex flex-wrap items-start gap-2">
                                            <select
                                                value={row.field}
                                                onChange={(event) => updateFilterRow(row.id, { field: event.target.value as FilterField, values: [] })}
                                                className="rounded-lg border border-(--line) bg-white px-2.5 py-2 text-sm font-medium"
                                                aria-label={t("pl.filterField")}
                                            >
                                                {fieldChoices.map((choice) => (
                                                    <option key={choice.value} value={choice.value}>
                                                        {choice.label}
                                                    </option>
                                                ))}
                                            </select>
                                            <select
                                                value={row.mode}
                                                onChange={(event) => updateFilterRow(row.id, { mode: event.target.value as "is" | "isnot", values: [] })}
                                                className={`rounded-lg border px-2.5 py-2 text-sm font-semibold ${row.mode === "is" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-(--brand)"}`}
                                                aria-label={t("pl.isOrIsNot")}
                                            >
                                                <option value="is">{row.field === "searchName" ? t("pl.opContains") : t("pl.opIs")}</option>
                                                <option value="isnot">{row.field === "searchName" ? t("pl.opNotContains") : t("pl.opIsNot")}</option>
                                            </select>
                                            <div className="min-w-56 flex-1">
                                                {row.field === "searchName" ? (
                                                    <TextChips
                                                        value={row.values.map(String)}
                                                        onChange={(values) => updateFilterRow(row.id, { values })}
                                                        placeholder={t("pl.typeOrPaste")}
                                                    />
                                                ) : (
                                                <MultiPick
                                                    label={fieldLabel(row.field)}
                                                    hideLabel
                                                    hint={row.mode === "is" ? t("pl.choose") : t("pl.chooseLeaveOut")}
                                                    tone={row.mode === "is" ? "include" : "exclude"}
                                                    options={rowOptions(row)}
                                                    lookup={baseOptions(row.field)}
                                                    value={row.values}
                                                    onChange={(values) => updateFilterRow(row.id, { values })}
                                                />
                                                )}
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => setFilterRows((current) => current.filter((item) => item.id !== row.id))}
                                                className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-(--ink-soft) hover:bg-(--chip) hover:text-(--brand)"
                                                aria-label={t("pl.removeFilter")}
                                                title={t("pl.removeFilter")}
                                            >
                                                <X className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                        </div>
                                        {limitedBy ? (
                                            <p className="mt-1.5 text-xs text-amber-700">
                                                {t("pl.limitedBy", { field: fieldLabel(row.field) })}
                                            </p>
                                        ) : null}
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    <div className="mt-3 flex justify-center">
                        <button
                            type="button"
                            onClick={addFilterRow}
                            className="inline-flex items-center gap-2 rounded-full border border-[rgba(229,26,39,0.3)] bg-[rgba(229,26,39,0.06)] px-5 py-2 text-sm font-semibold text-(--brand) shadow-sm transition hover:bg-(--brand) hover:text-white"
                        >
                            <Plus className="h-4 w-4" aria-hidden="true" />
                            {t("pl.addFilter")}
                        </button>
                    </div>

                    {filterSummary.length > 0 ? (
                        <p className="mt-2 text-xs text-(--ink-soft)">
                            <span className="font-medium text-(--ink)">{t("pl.result")}</span>
                            {filterSummary.join("  ·  ")}
                        </p>
                    ) : null}
                </div>

                <div className="mt-5">
                    <p className="mb-1.5 text-sm font-medium">
                        {t("pl.pricelists")} <span className="text-(--brand)" aria-hidden="true">*</span>
                        <span className="ms-1.5 text-xs font-normal text-(--ink-soft)">{t("pl.eachColumn")}</span>
                    </p>
                    {!listsLoaded ? <p className="text-sm text-(--ink-soft)">{t("pl.loadingPricelists")}</p> : null}
                    {listsLoaded && pricelists.length === 0 ? (
                        <p className="text-sm text-(--ink-soft)">{optionsError?.includes("Pricelists:") ? t("pl.pricelistsFailed") : listsRestricted ? t("pl.pricelistsRestricted") : t("pl.noPricelists")}</p>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                        {pricelists.map((list) => {
                            const checked = pricelistIds.includes(list.id);
                            return (
                                <button
                                    key={list.id}
                                    type="button"
                                    onClick={() => setPricelistIds(checked ? pricelistIds.filter((id) => id !== list.id) : [...pricelistIds, list.id])}
                                    aria-pressed={checked}
                                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition ${
                                        checked ? "border-(--brand) bg-[rgba(229,26,39,0.08)] font-medium text-(--brand)" : "border-(--line) bg-white hover:bg-(--chip)"
                                    }`}
                                >
                                    {checked ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                                    {list.name}
                                    {list.currency ? <span className="text-xs opacity-70">{list.currency}</span> : null}
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-(--line) pt-4">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                        <label className="inline-flex cursor-pointer items-center gap-2">
                            <input type="checkbox" checked={hideOutOfStock} onChange={(event) => setHideOutOfStock(event.target.checked)} className="h-4 w-4 rounded border-(--line)" />
                            {t("pl.hideOut")}
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-2">
                            <input type="checkbox" checked={hideUnpriced} onChange={(event) => {
                                setHideUnpriced(event.target.checked);
                                if (event.target.checked) setOnlyUnpriced(false);
                            }} className="h-4 w-4 rounded border-(--line)" />
                            {t("pl.hideUnpriced")}
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-2">
                            <input type="checkbox" checked={onlyUnpriced} onChange={(event) => {
                                setOnlyUnpriced(event.target.checked);
                                if (event.target.checked) setHideUnpriced(false);
                            }} className="h-4 w-4 rounded border-(--line)" />
                            {t("pl.onlyUnpriced")}
                        </label>
                    </div>
                    <button
                        type="button"
                        onClick={() => void generate()}
                        disabled={loading || !hasFilters || pricelistIds.length === 0}
                        title={!hasFilters ? t("pl.addFilterFirst") : pricelistIds.length === 0 ? t("pl.choosePricelist") : undefined}
                        className="rounded-xl bg-(--brand) px-5 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                    >
                        {loading ? t("pl.building") : t("pl.showList")}
                    </button>
                </div>
                {error ? (
                    <p className="mt-3 flex items-start gap-2 text-sm text-red-600">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
                    </p>
                ) : null}
            </div>

            {result ? (
                <div className={`rounded-2xl border border-(--line) bg-(--card) p-5 transition-opacity ${loading ? "opacity-60" : ""}`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-sm text-(--ink-soft)">
                            <span className="font-semibold text-(--ink)">{tn("pl.products", shownRows.length)}</span>
                            {search.trim() ? t("pl.matchSearch") : ""}.
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                            <label className="flex items-center gap-2 text-sm font-medium">
                                {t("pl.groupBy")}
                                <select
                                    value={groupBy}
                                    onChange={(event) => {
                                        setGroupBy(event.target.value as typeof groupBy);
                                        setCollapsedGroups(new Set());
                                        setPage(1);
                                    }}
                                    className="rounded-lg border border-(--line) bg-white px-2.5 py-1.5 text-sm font-normal"
                                >
                                    <option value="none">{t("pl.groupNone")}</option>
                                    <option value="product">{t("pl.groupProduct")}</option>
                                    <option value="brand">{t("pl.groupBrand")}</option>
                                    <option value="lot">{t("pl.groupLot")}</option>
                                </select>
                            </label>
                            {groupBy !== "none" ? (
                                <>
                                    <button type="button" onClick={() => setCollapsedGroups(new Set())} className="rounded-lg border border-(--line) bg-white px-3 py-1.5 text-xs font-medium hover:bg-(--chip)">
                                        {t("stock.expandAll")}
                                    </button>
                                    <button type="button" onClick={() => setCollapsedGroups(new Set(shownRows.map(groupKeyOf)))} className="rounded-lg border border-(--line) bg-white px-3 py-1.5 text-xs font-medium hover:bg-(--chip)">
                                        {t("stock.collapseAll")}
                                    </button>
                                </>
                            ) : null}
                            <div className="relative">
                                <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                                <input
                                    value={search}
                                    onChange={(event) => {
                                        setSearch(event.target.value);
                                        setPage(1);
                                    }}
                                    placeholder={t("pl.filterThisList")}
                                    className="w-48 rounded-xl border border-(--line) bg-white py-2 ps-8 pe-3 text-sm"
                                />
                            </div>
                            <button
                                type="button"
                                onClick={() => void download()}
                                disabled={exporting || selectedShown.length === 0}
                                title={selectedShown.length === 0 ? t("pl.tickToExport") : undefined}
                                className="inline-flex items-center gap-2 rounded-xl bg-(--accent) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                <Download className="h-4 w-4" aria-hidden="true" />
                                {exporting ? t("pl.preparing") : t("pl.downloadExcel", { count: fmtNumber(selectedShown.length) })}
                            </button>
                            <button
                                type="button"
                                onClick={openOrderPopup}
                                disabled={selectedShown.length === 0 || result.pricelists.length === 0}
                                title={selectedShown.length === 0 ? t("pl.tickToOrder") : undefined}
                                className="inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                                {t("pl.createOrderBtn")}
                            </button>
                        </div>
                    </div>
                    {result.rows.length > 0 && result.diagnostics.rowsWithPrice < result.rows.length ? (
                        <details className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900" open={result.diagnostics.rowsWithPrice === 0}>
                            <summary className="cursor-pointer font-medium">
                                {result.diagnostics.rowsWithPrice === 0
                                    ? t("pl.noPrices")
                                    : t("pl.rowsNoPrice", { count: fmtNumber(result.rows.length - result.diagnostics.rowsWithPrice) })}
                            </summary>
                            <ul className="mt-2 list-disc space-y-0.5 ps-5">
                                {result.diagnostics.ruleTypes.length === 0 ? <li>{t("pl.noRules")}</li> : null}
                                {result.diagnostics.ruleTypes.map((rule) => (
                                    <li key={`${rule.computePrice}-${rule.appliedOn}`}>
                                        {t("pl.ruleLine", { rules: tn("pl.rules", rule.count), compute: RULE_COMPUTE[rule.computePrice] ? t(RULE_COMPUTE[rule.computePrice]) : rule.computePrice, applied: RULE_APPLIED[rule.appliedOn] ? t(RULE_APPLIED[rule.appliedOn]) : rule.appliedOn })}
                                    </li>
                                ))}
                                <li>
                                    {t("pl.usedFor", { matched: fmtNumber(result.diagnostics.matchedRules), lot: fmtNumber(result.diagnostics.lotRules) })}
                                </li>
                                {result.diagnostics.skippedQuantityBreaks > 0 ? <li>{t("pl.skippedQty", { count: fmtNumber(result.diagnostics.skippedQuantityBreaks) })}</li> : null}
                                {result.diagnostics.skippedDates > 0 ? <li>{t("pl.skippedDates", { count: fmtNumber(result.diagnostics.skippedDates) })}</li> : null}
                            </ul>
                            <p className="mt-2">{t("pl.onlyFixed")}</p>
                        </details>
                    ) : null}
                    {result.truncated ? (
                        <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
                            {t("pl.truncated")}
                        </p>
                    ) : null}

                    {shownRows.length > 0 ? (
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                            <p className="text-xs text-(--ink-soft)">
                                {t("pl.showingRange", { from: fmtNumber(firstShown), to: fmtNumber(lastShown), total: fmtNumber(listRows.length), extra: listRows.length !== shownRows.length ? t("pl.foldedExtra", { count: fmtNumber(shownRows.length) }) : "" })}
                            </p>
                            <div className="flex flex-wrap items-center justify-end gap-3 text-xs">
                                <label className="inline-flex items-center gap-2 text-(--ink-soft)">
                                    {t("pl.show")}
                                    <select
                                        value={pageSize}
                                        onChange={(event) => {
                                            setPageSize(Number(event.target.value));
                                            setPage(1);
                                        }}
                                        className="rounded-lg border border-(--line) bg-white px-2 py-1.5 text-(--ink)"
                                    >
                                        {PAGE_SIZES.map((size) => (
                                            <option key={size} value={size}>
                                                {size === 0 ? t("common.all") : size}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                {pageCount > 1 ? (
                                    <nav className="inline-flex items-center gap-1" aria-label={t("stock.pagination")}>
                                        <button
                                            type="button"
                                            onClick={() => setPage(currentPage - 1)}
                                            disabled={currentPage <= 1}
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
                                                    onClick={() => setPage(entry)}
                                                    aria-current={entry === currentPage ? "page" : undefined}
                                                    className={`min-w-8 rounded-lg border px-2 py-1.5 font-medium transition ${entry === currentPage ? "border-(--brand) bg-(--brand) text-white shadow-sm" : "border-(--line) bg-white hover:bg-(--chip)"}`}
                                                >
                                                    {entry}
                                                </button>
                                            )
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => setPage(currentPage + 1)}
                                            disabled={currentPage >= pageCount}
                                            className="rounded-lg border border-(--line) bg-white px-2.5 py-1.5 font-medium disabled:cursor-not-allowed disabled:opacity-40"
                                        >
                                            {t("common.next")}
                                        </button>
                                    </nav>
                                ) : null}
                            </div>
                        </div>
                    ) : null}

                    {shownRows.length === 0 ? (
                        <p className="mt-4 rounded-xl border border-dashed border-(--line) p-8 text-center text-sm text-(--ink-soft)">
                            {t("pl.noneMatched")}
                        </p>
                    ) : (
                        <div className="mt-4 overflow-x-auto rounded-xl border border-(--line)">
                            <table className="min-w-full border-collapse text-start text-sm">
                                <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                                    <tr>
                                        <th className="w-10 border border-(--line) px-3 py-2">
                                            <input
                                                ref={headerCheckbox}
                                                type="checkbox"
                                                checked={allShownSelected}
                                                onChange={toggleAllShown}
                                                className="h-4 w-4 rounded border-(--line)"
                                                aria-label={allShownSelected ? t("pl.deselectAllAria") : t("pl.selectAllAria")}
                                                title={allShownSelected ? t("pl.deselectAll") : t("pl.selectAll")}
                                            />
                                        </th>
                                        {sortHeader("searchName", t("pl.colSearchName"))}
                                        {sortHeader("sku", t("pl.colSku"))}
                                        {sortHeader("factoryCode", t("pl.colFactory"))}
                                        {sortHeader("name", t("pl.colProduct"))}
                                        {sortHeader("category", t("pl.colCategory"))}
                                        {sortHeader("brand", t("pl.colBrand"))}
                                        {sortHeader("origin", t("pl.colOrigin"))}
                                        {sortHeader("pattern", t("pl.colPattern"))}
                                        {sortHeader("rim", t("pl.colRim"))}
                                        {sortHeader("lot", t("pl.colLot"))}
                                        {sortHeader("available", t("pl.colAvailable"), "right")}
                                        {showCost ? sortHeader("cost", t("pl.colCost"), "right") : null}
                                        {result.pricelists.map((list) => sortHeader(`price:${list.id}`, priceHeader(list), "right"))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {pageRows.map((row, index) => {
                                        const groupKey = groupKeyOf(row);
                                        const groupRows = rowsByGroup.get(groupKey) ?? [];
                                        const startsGroup = groupBy !== "none" && (index === 0 || groupKeyOf(pageRows[index - 1]) !== groupKey);
                                        const collapsed = groupBy !== "none" && collapsedGroups.has(groupKey);
                                        const productCount = new Set(groupRows.map((item) => item.productId)).size;
                                        const groupTitle = groupBy === "product" ? row.name : groupBy === "brand" ? row.brand || t("pl.noBrand") : row.lotName ? lotLabel(row) : t("pl.noLot");
                                        const groupNote =
                                            groupBy === "product"
                                                ? `${row.brand ? `${row.brand} · ` : ""}${tn("pl.lots", groupRows.length)}`
                                                : `${tn("pl.products", productCount)} · ${tn("pl.lines", groupRows.length)}`;
                                        const groupSelected = groupRows.filter((item) => selected.has(item.key)).length;
                                        return (
                                        <Fragment key={row.key}>
                                        {startsGroup ? (
                                            <tr
                                                onClick={() =>
                                                    setCollapsedGroups((current) => {
                                                        const next = new Set(current);
                                                        if (next.has(groupKey)) next.delete(groupKey);
                                                        else next.add(groupKey);
                                                        return next;
                                                    })
                                                }
                                                className="cursor-pointer bg-(--chip) font-semibold hover:bg-(--chip)/70"
                                            >
                                                <td className="border border-(--line) px-3 py-2" onClick={(event) => event.stopPropagation()}>
                                                    <input
                                                        type="checkbox"
                                                        checked={groupSelected === groupRows.length}
                                                        ref={(element) => {
                                                            if (element) element.indeterminate = groupSelected > 0 && groupSelected < groupRows.length;
                                                        }}
                                                        onChange={() => toggleGroupSelection(groupKey)}
                                                        className="h-4 w-4 rounded border-(--line)"
                                                        aria-label={t("pl.selectGroup")}
                                                    />
                                                </td>
                                                <td colSpan={10} className="border border-(--line) px-3 py-2">
                                                    {collapsed ? <ChevronRight className="me-1 inline h-4 w-4 rtl:rotate-180" aria-hidden="true" /> : <ChevronDown className="me-1 inline h-4 w-4" aria-hidden="true" />}
                                                    {groupTitle}
                                                    <span className="ms-2 text-xs font-normal text-(--ink-soft)">{groupNote}</span>
                                                </td>
                                                <td className="whitespace-nowrap border border-(--line) px-3 py-2 text-end tabular-nums text-(--accent)">
                                                    {fmtNumber(groupRows.reduce((total, item) => total + item.available, 0), { maximumFractionDigits: 2 })}
                                                </td>
                                                <td colSpan={(showCost ? 1 : 0) + result.pricelists.length} className="border border-(--line) px-3 py-2" />
                                            </tr>
                                        ) : null}
                                        {collapsed ? null : (
                                        <tr className={`hover:bg-(--chip)/40 ${selected.has(row.key) ? "" : "opacity-60"}`}>
                                            <td className="border border-(--line)/70 px-3 py-2">
                                                <input
                                                    type="checkbox"
                                                    checked={selected.has(row.key)}
                                                    onChange={() => toggleRow(row.key)}
                                                    className="h-4 w-4 rounded border-(--line)"
                                                    aria-label={t("pl.includeRow")}
                                                />
                                            </td>
                                            <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2 text-(--ink-soft)">{row.searchName || "-"}</td>
                                            <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2">{row.sku || "-"}</td>
                                            <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2">{row.factoryCode || "-"}</td>
                                            <td className="border border-(--line)/70 px-3 py-2 font-medium">{row.name}</td>
                                            <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2">{row.category || "-"}</td>
                                            <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2">{row.brand || "-"}</td>
                                            <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2">{row.origin || "-"}</td>
                                            <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2">{row.pattern || "-"}</td>
                                            <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2">{row.rim || "-"}</td>
                                            <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2">
                                                {row.lotName ? (
                                                    <span className="inline-flex items-center gap-1 rounded-full border border-[rgba(229,26,39,0.25)] bg-[rgba(229,26,39,0.08)] px-2.5 py-0.5 text-xs font-semibold text-(--brand)">
                                                        {lotLabel(row)}
                                                    </span>
                                                ) : (
                                                    "-"
                                                )}
                                            </td>
                                            <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2 text-end font-semibold tabular-nums text-(--accent)">
                                                {fmtNumber(row.available, { maximumFractionDigits: 2 })}
                                            </td>
                                            {showCost ? (
                                                <td className="whitespace-nowrap border border-(--line)/70 px-3 py-2 text-end tabular-nums">{formatPrice(row.cost ?? null)}</td>
                                            ) : null}
                                            {result.pricelists.map((list) => (
                                                <td key={list.id} className="whitespace-nowrap border border-(--line)/70 px-3 py-2 text-end tabular-nums">
                                                    {formatPrice(row.prices[String(list.id)])}
                                                </td>
                                            ))}
                                        </tr>
                                        )}
                                        </Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}

                </div>
            ) : null}

            {orderOpen && result ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={() => !orderSubmitting && setOrderOpen(false)}>
                    <div onMouseDown={(event) => event.stopPropagation()} className="w-full max-w-md rounded-2xl border border-(--line) bg-white p-5 shadow-xl">
                        <h2 className="font-display text-lg">{t("pl.orderTitle")}</h2>
                        {orderCreated ? (
                            <>
                                <p className="mt-3 text-sm">
                                    {t("pl.orderCreated", { names: orderCreated.map((order) => order.name + (order.companyName ? ` (${order.companyName})` : "")).join(", ") })}
                                </p>
                                <div className="mt-4 flex justify-end">
                                    <button type="button" onClick={() => setOrderOpen(false)} className="rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white">
                                        {t("pl.done")}
                                    </button>
                                </div>
                            </>
                        ) : (
                            <>
                                <p className="mt-1 text-sm text-(--ink-soft)">
                                    {t("pl.orderIntro", { products: tn("pl.products", orderLines.length) })}
                                </p>
                                <label className="mt-4 block text-sm font-medium">
                                    {t("common.customer")} <span className="text-(--brand)">*</span>
                                    <div className="mt-1 font-normal">
                                        <Select2
                                            value={orderCustomerId}
                                            onChange={setOrderCustomerId}
                                            options={orderCustomers}
                                            loading={orderCustomersLoading}
                                            placeholder={t("stock.selectCustomer")}
                                        />
                                    </div>
                                </label>
                                {result.pricelists.length > 1 ? (
                                    <label className="mt-3 block text-sm font-medium">
                                        {t("pl.priceToUse")}
                                        <select
                                            value={orderPricelistId}
                                            onChange={(event) => setOrderPricelistId(event.target.value)}
                                            className="mt-1 w-full rounded-xl border border-(--line) bg-white px-3 py-2.5 text-sm font-normal"
                                        >
                                            {result.pricelists.map((list) => (
                                                <option key={list.id} value={list.id}>
                                                    {priceHeader(list)}
                                                </option>
                                            ))}
                                        </select>
                                    </label>
                                ) : null}
                                {orderLines.length < selectedShown.length ? (
                                    <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
                                        {tn("pl.leftOut", selectedShown.length - orderLines.length)}
                                    </p>
                                ) : null}
                                {orderError ? <p className="mt-3 text-sm text-red-600">{orderError}</p> : null}
                                <div className="mt-5 flex justify-end gap-2">
                                    <button type="button" onClick={() => setOrderOpen(false)} disabled={orderSubmitting} className="rounded-xl px-3 py-2 text-sm">
                                        {t("common.cancel")}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void createOrder()}
                                        disabled={orderSubmitting || orderLines.length === 0}
                                        className="rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                                    >
                                        {orderSubmitting ? t("pl.creating") : t("pl.create")}
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            ) : null}
        </div>
    );
}
