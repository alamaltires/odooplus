import type { MarketProduct, MarketQuote, MarketRetailerError } from "@/lib/market-price";

// ---------------------------------------------------------------------------
// Shared by the bulk-search page, the background crawler and the API route.
// ---------------------------------------------------------------------------

/** What a spreadsheet column means. Only "name" ... "sku" can be used for searching; "price"/"qty" are for comparing. */
export type ColumnRole = "name" | "brand" | "size" | "pattern" | "load" | "origin" | "dot" | "sku" | "price" | "qty" | "ignore";

export const ROLE_LABELS: Record<ColumnRole, string> = {
    name: "Full product name",
    size: "Tyre size",
    brand: "Brand",
    pattern: "Pattern / model",
    load: "Load & speed",
    origin: "Origin (country)",
    dot: "DOT / year",
    sku: "SKU / part no.",
    price: "Our price",
    qty: "Quantity",
    ignore: "Not needed",
};

export const SEARCH_ROLES: ColumnRole[] = ["name", "size", "brand", "pattern", "load", "origin", "dot", "sku"];

export type ColumnSetup = { role: ColumnRole; use: boolean };

/** The fields the crawler really searches with (anything the user switched off is empty here). */
export type SearchSpec = { name: string; brand: string; size: string; pattern: string; load: string; origin: string; dot: string; sku: string };

export type BulkItem = {
    index: number;
    /** Shown in the results (always filled from the row, even when not used for searching). */
    display: { name: string; brand: string; size: string; origin: string; dot: string };
    search: SearchSpec;
    ourPrice: number | null;
    qty: number | null;
    /** The original spreadsheet row, so the export can hand it back with the market columns beside it. */
    extra: Record<string, string>;
    /** Rows that would be searched identically share one crawl. */
    groupKey: string;
    status: "pending" | "done";
    quotes: MarketQuote[];
    errors: MarketRetailerError[];
    checkedAt?: string;
};

export type BulkJobStatus = "ready" | "running" | "paused" | "done" | "cancelled";
export type BulkSpeed = "gentle" | "normal" | "fast";

export type BulkJob = {
    id: string;
    name: string;
    status: BulkJobStatus;
    createdAt: string;
    updatedAt: string;
    createdBy: string;
    total: number;
    done: number;
    groups: number;
    groupsDone: number;
    retailers: string[];
    speed: BulkSpeed;
    source: "excel" | "filter";
    sourceLabel: string;
    pricelistName: string;
    /** Which spreadsheet columns were used for searching (kept for reference / re-running). */
    searchColumns: string[];
    startedAt?: string;
    finishedAt?: string;
};

export const MAX_BULK_ITEMS = 20000;

// ---------------------------------------------------------------------------
// Reading a spreadsheet
// ---------------------------------------------------------------------------

const SIZE_PATTERN = /(?<!\d)(\d{3})\s*[/\-x ]\s*(\d{2})\s*(?:z?r|-|\/|\s)?\s*(\d{2})(?!\d)/i;

const HEADER_HINTS: Array<[ColumnRole, RegExp]> = [
    ["qty", /\b(qty|quantity|stock|available|on ?hand|units|pcs)\b/i],
    ["price", /(price|msrp|rate|selling|aed|rrp|retail)/i],
    ["size", /(^|\b)(tyre|tire)?\s*(size|dimension)\b/i],
    ["load", /(load|speed|\bli\b|\bss\b|service|index)/i],
    ["origin", /(origin|country|made in|\bcoo\b)/i],
    ["dot", /(\bdot\b|year|week|mfg|manufactur|production|date code)/i],
    ["brand", /(brand|make|manufacturer)/i],
    ["pattern", /(pattern|model|tread|design|series|line\b)/i],
    ["sku", /(sku|part|barcode|\bean\b|\bupc\b|article|item ?(no|code)|^code$|^ref)/i],
    ["name", /(product|item|description|name|tyre|tire|title)/i],
];

function sampleValues(rows: string[][], column: number, count = 25) {
    const values: string[] = [];
    for (const row of rows) {
        const value = (row[column] ?? "").trim();
        if (value) values.push(value);
        if (values.length >= count) break;
    }
    return values;
}

/** A first guess for every column from its header and a few of its values; the user can change any of them. */
export function detectColumns(headers: string[], rows: string[][]): ColumnSetup[] {
    const guesses = headers.map((header, column): ColumnRole => {
        const values = sampleValues(rows, column);
        const sizeShare = values.length > 0 ? values.filter((value) => SIZE_PATTERN.test(value) || /^\d{7}$/.test(value)).length / values.length : 0;
        const numeric = values.length > 0 && values.filter((value) => /^-?[\d,]+(\.\d+)?$/.test(value.replace(/\s/g, ""))).length / values.length > 0.8;
        const hinted = HEADER_HINTS.find(([, pattern]) => pattern.test(header))?.[0];

        // A column full of tyre sizes is the size, whatever it is called.
        if (sizeShare > 0.6 && !/\b(name|product|description)\b/i.test(header)) return "size";
        // "Description" cells that mostly contain a size are the full product name.
        if (hinted === "name" || (sizeShare > 0.6 && /\b(name|product|description)\b/i.test(header))) return "name";
        if (hinted === "qty" || hinted === "price") return numeric ? hinted : "ignore";
        return hinted ?? "ignore";
    });

    // Only the first column for each role is picked automatically (a second "Price" column is left for the user).
    const taken = new Set<ColumnRole>();
    const roles = guesses.map((role): ColumnRole => {
        if (role === "ignore") return role;
        if (taken.has(role) && role !== "name") return "ignore";
        taken.add(role);
        return role;
    });
    // Size + brand find a tyre far more reliably than a long name, so the name is only searched without a size column.
    const hasSize = roles.includes("size");
    return roles.map((role): ColumnSetup => ({
        role,
        use: role === "name" ? !hasSize : role === "size" || role === "brand" || role === "pattern" || role === "load" || role === "sku",
    }));
}

function toNumber(value: string): number | null {
    const cleaned = value.replace(/[^0-9.\-]/g, "");
    if (!cleaned || cleaned === "-" || cleaned === ".") return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
}

/** "2055516" -> "205/55R16"; anything else is kept as typed. */
function tidySize(value: string): string {
    const compact = value.trim();
    const run = compact.match(/^(\d{3})(\d{2})(\d{2})$/);
    return run ? `${run[1]}/${run[2]}R${run[3]}` : compact;
}

const compactKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

export function emptySpec(): SearchSpec {
    return { name: "", brand: "", size: "", pattern: "", load: "", origin: "", dot: "", sku: "" };
}

/** Builds one bulk row from a spreadsheet row and the column setup. */
export function buildItemFromRow(index: number, headers: string[], row: string[], setup: ColumnSetup[]): BulkItem {
    const values: Record<ColumnRole, string[]> = { name: [], brand: [], size: [], pattern: [], load: [], origin: [], dot: [], sku: [], price: [], qty: [], ignore: [] };
    const used: Record<ColumnRole, string[]> = { name: [], brand: [], size: [], pattern: [], load: [], origin: [], dot: [], sku: [], price: [], qty: [], ignore: [] };
    setup.forEach((entry, column) => {
        const value = (row[column] ?? "").toString().trim();
        if (!value) return;
        values[entry.role].push(value);
        if (entry.use) used[entry.role].push(value);
    });

    const display = {
        name: values.name.join(" "),
        brand: values.brand.join(" "),
        size: tidySize(values.size[0] ?? ""),
        origin: values.origin.join(" "),
        dot: values.dot.join(" "),
    };
    const search: SearchSpec = {
        name: used.name.join(" "),
        brand: used.brand.join(" "),
        size: tidySize(used.size[0] ?? ""),
        pattern: used.pattern.join(" "),
        load: used.load.join(" "),
        origin: used.origin.join(" "),
        dot: used.dot.join(" "),
        sku: used.sku[0] ?? "",
    };

    const extra: Record<string, string> = {};
    headers.slice(0, 40).forEach((header, column) => {
        const value = (row[column] ?? "").toString().trim();
        if (value) extra[header || `Column ${column + 1}`] = value.slice(0, 200);
    });

    return {
        index,
        display: { ...display, name: display.name || [display.brand, display.size, values.pattern.join(" ")].filter(Boolean).join(" ") || values.sku[0] || "" },
        search,
        ourPrice: values.price[0] ? toNumber(values.price[0]) : null,
        qty: values.qty[0] ? toNumber(values.qty[0]) : null,
        extra,
        groupKey: groupKeyOf(search),
        status: "pending",
        quotes: [],
        errors: [],
    };
}

export function groupKeyOf(search: SearchSpec): string {
    return [search.name, search.brand, search.size, search.pattern, search.load, search.origin, search.dot, search.sku].map(compactKey).join("|");
}

/** True when there is anything at all to search with. */
export function isSearchable(search: SearchSpec): boolean {
    return Boolean(search.name || search.size || search.sku || (search.brand && search.pattern));
}

export function toMarketProduct(item: BulkItem): MarketProduct {
    const search = item.search;
    return {
        id: item.index,
        name: search.name,
        sku: search.sku,
        brand: search.brand || undefined,
        size: search.size || undefined,
        pattern: search.pattern || undefined,
        load: search.load || undefined,
        origin: search.origin || undefined,
        dot: search.dot || undefined,
    };
}

/** A readable one-line version of what will be searched, for the preview. */
export function describeSearch(search: SearchSpec): string {
    return [search.brand, search.size, search.pattern, search.load, search.name, search.sku && `SKU ${search.sku}`, search.origin && `origin ${search.origin}`, search.dot && `DOT ${search.dot}`]
        .filter(Boolean)
        .join(" · ");
}

// ---------------------------------------------------------------------------
// Reading the results
// ---------------------------------------------------------------------------

export type RowState = "pending" | "matched" | "partial" | "none" | "error";

export type RowSummary = {
    state: RowState;
    lowest: MarketQuote | null;
    average: number | null;
    median: number | null;
    count: number;
    /** Our price minus the lowest market price, and as a share of the market price. */
    gap: number | null;
    gapPct: number | null;
    confidence: number;
};

/** `retailerCount`: how many shops were searched, so "error" means none of them could be read (not just one). */
export function summarizeItem(item: BulkItem, retailerCount = 1): RowSummary {
    if (item.status === "pending") return { state: "pending", lowest: null, average: null, median: null, count: 0, gap: null, gapPct: null, confidence: 0 };
    const comparable = item.quotes.filter((quote) => quote.currency === "AED");
    const sorted = [...comparable].sort((a, b) => a.price - b.price);
    const lowest = sorted[0] ?? null;
    const prices = sorted.map((quote) => quote.price);
    const average = prices.length > 0 ? prices.reduce((sum, value) => sum + value, 0) / prices.length : null;
    const median = prices.length > 0 ? (prices.length % 2 ? prices[(prices.length - 1) / 2] : (prices[prices.length / 2 - 1] + prices[prices.length / 2]) / 2) : null;
    const confidence = item.quotes.length > 0 ? Math.max(...item.quotes.map((quote) => quote.matchScore)) : 0;
    const gap = item.ourPrice !== null && lowest ? item.ourPrice - lowest.price : null;
    const gapPct = gap !== null && lowest ? (gap / lowest.price) * 100 : null;

    let state: RowState;
    if (item.quotes.length > 0) state = confidence >= 0.9 ? "matched" : "partial";
    else if (item.errors.length > 0 && item.errors.length >= retailerCount) state = "error";
    else state = "none";
    return { state, lowest, average, median, count: comparable.length, gap, gapPct, confidence };
}
