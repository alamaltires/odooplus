import type { ToolSpec } from "@/lib/server/assistant/deepseek";
import type { AssistantCard, LotPrice, ProductLot } from "@/lib/assistant-types";
import { createPriceChangeRequest } from "@/lib/server/assistant/price-changes-store";
import {
    getPriceListRequest,
    getPricelistOptions,
    getProductsPerformanceReport,
    type PriceListResult,
} from "@/lib/server/odoo-client";
import type { OdooCredentials } from "@/types/odoo";

export type ToolContext = { credentials: OdooCredentials; userId: string; email: string; companyIds: number[] };

/** Answers are limited to the companies ticked in the sidebar selector; without any selection there is nothing to limit them to. */
function requireCompanies(ctx: ToolContext) {
    if (ctx.companyIds.length === 0) {
        throw new Error("No company is selected. Tick at least one company in the company selector in the sidebar, then ask again.");
    }
}
export type ToolResult = { data: unknown; card?: AssistantCard };

type Tool = {
    spec: ToolSpec;
    /** The sidebar app this tool belongs to; documents which screen's data it exposes. */
    app: string;
    run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>;
};

const MAX_SIZES = 8;
// Rows are (product, lot) pairs: a product with several lots has several rows.
const ROWS_PER_SIZE = 40;
const MAX_PRODUCTS_PER_SEARCH = 12;

function str(value: unknown, max = 200): string {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function fmt(value: number) {
    return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function num(value: unknown): number | null {
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function isoDate(value: unknown, fallback: Date): string {
    const text = str(value, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : fallback.toISOString().slice(0, 10);
}

const MAX_PRICELISTS = 60;

/**
 * Prices for one or more search texts, using the same engine as the Price List Request screen
 * (fixed, percentage and formula rules, per lot). Pricelists no row has a price on are left out.
 */
async function priceLookup(searches: string[], pricelistFilter: string[], lot: string, ctx: ToolContext, rowsPerSearch: number): Promise<ToolResult> {
    requireCompanies(ctx);
    const all = await getPricelistOptions(ctx.credentials, null, { strictCompanies: true });
    // Spaces, case and punctuation are ignored, so "wholesale" finds "Whole Sales".
    const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    const wanted = pricelistFilter.map(squash).filter(Boolean);
    const chosen = (wanted.length > 0 ? all.filter((list) => wanted.some((name) => squash(list.name).includes(name))) : all).slice(0, MAX_PRICELISTS);
    if (chosen.length === 0) {
        return { data: { error: "No pricelist matched.", available_pricelists: all.map((list) => list.name) } };
    }

    const found: Array<{ search: string; total_matched: number; rows: PriceListResult["rows"] }> = [];
    // One search at a time: each lookup is a heavy Odoo query.
    for (const search of searches) {
        const result = await getPriceListRequest(ctx.credentials, {
            brandIds: [], excludeBrandIds: [], originIds: [], excludeOriginIds: [],
            categoryIds: [], excludeCategoryIds: [], oeValues: [], excludeOeValues: [],
            lotNames: lot ? [lot] : [], excludeLotNames: [], locationIds: [], excludeLocationIds: [],
            searchNames: [search], excludeSearchNames: [],
            pricelistIds: chosen.map((list) => list.id), includeCost: false, inStockOnly: false, onlyPriced: false,
        });
        found.push({ search, total_matched: result.totalMatched, rows: result.rows.slice(0, rowsPerSearch) });
    }

    const used = chosen.filter((list) => found.some((entry) => entry.rows.some((row) => row.prices[String(list.id)] != null)));
    // Pricelists can share a name (for example one per company). Those get the company added so they can be told apart.
    const nameCount = new Map<string, number>();
    for (const list of used) nameCount.set(list.name, (nameCount.get(list.name) ?? 0) + 1);
    const labelOf = (list: (typeof used)[number]) => ((nameCount.get(list.name) ?? 0) > 1 ? `${list.name} - ${list.companyName || "all companies"}` : list.name);
    const duplicateNames = Array.from(nameCount.entries()).filter(([, count]) => count > 1).map(([name]) => name);
    const pricesOf = (row: PriceListResult["rows"][number]) =>
        used
            .flatMap((list) => {
                const price = row.prices[String(list.id)] ?? null;
                return price === null ? [] : [{ pricelist: labelOf(list), currency: list.currency, price }];
            })
            // Two pricelists can share a name; identical name, currency and price add nothing, so show it once.
            .filter((entry, index, all) => all.findIndex((other) => other.pricelist === entry.pricelist && other.currency === entry.currency && other.price === entry.price) === index);
    const yearNumber = (year: string) => Number.parseInt(year, 10) || 0;

    // One product can have several lots (often different years, with different prices): group them.
    const grouped = found.map((entry) => {
        const byProduct = new Map<number, { row: PriceListResult["rows"][number]; lots: ProductLot[] }>();
        for (const row of entry.rows) {
            const existing = byProduct.get(row.productId) ?? { row, lots: [] as ProductLot[] };
            // The lot year field can be empty; lot names like "M-2026" carry the year too.
            const year = row.lotYear || row.lotName.match(/(?:19|20)\d{2}/)?.[0] || "";
            existing.lots.push({ lot: row.lotName, year, stock: row.available, prices: pricesOf(row) });
            byProduct.set(row.productId, existing);
        }
        const products = Array.from(byProduct.values())
            .slice(0, MAX_PRODUCTS_PER_SEARCH)
            .map(({ row, lots }) => ({
                productId: row.productId,
                sku: row.sku,
                name: row.name,
                brand: row.brand,
                // Newest lot year first.
                lots: lots.sort((a, b) => yearNumber(b.year) - yearNumber(a.year) || b.stock - a.stock),
            }));
        return { entry, products };
    });

    const lowestOf = (prices: LotPrice[]) => [...prices].sort((a, b) => a.price - b.price)[0] ?? null;

    return {
        data: {
            searches: grouped.map(({ entry, products }) => ({
                search: entry.search,
                total_matched: entry.total_matched,
                in_stock_count: products.filter((product) => product.lots.some((lot) => lot.stock > 0)).length,
                products: products.map((product) => {
                    const lotsData = product.lots.map((lot) => ({ lot: lot.lot || null, lot_year: lot.year || null, stock: lot.stock, lowest_price: lowestOf(lot.prices) }));
                    const priceValues = lotsData.flatMap((lot) => (lot.lowest_price ? [lot.lowest_price.price] : []));
                    return {
                        product_id: product.productId,
                        name: product.name,
                        sku: product.sku,
                        brand: product.brand,
                        lot_count: product.lots.length,
                        // True when the lots of this product are priced differently: say so and give the price per lot year.
                        prices_differ_by_lot: new Set(priceValues).size > 1,
                        total_stock: product.lots.reduce((sum, lot) => sum + lot.stock, 0),
                        lots: lotsData,
                    };
                }),
            })),
            pricelists_with_prices: used.map((list) => `${labelOf(list)} (${list.currency})`),
            // Non-empty when two pricelists share a name (different companies): mention it in one short sentence.
            duplicate_pricelist_names: duplicateNames,
            pricelists_without_prices: chosen.filter((list) => !used.includes(list)).map((list) => list.name),
        },
        card: {
            type: "products",
            title: "Prices",
            groups: grouped.map(({ entry, products }) => ({
                search: entry.search,
                total: entry.total_matched,
                items: products.map((product) => ({ productId: product.productId, name: product.name, brand: product.brand, lots: product.lots })),
            })),
        },
    };
}

const lotArg = {
    type: "string",
    description: "Optional lot name, e.g. 'M-2026'. Use this (not the search text) when the user asks about a specific lot.",
};

const pricelistsArg = {
    type: "array",
    items: { type: "string" },
    description: "Optional pricelist names (or parts of names) to show. Omit to show every pricelist that has a price.",
};

const findProducts: Tool = {
    app: "/product-requests",
    spec: {
        type: "function",
        function: {
            name: "find_products",
            description:
                "Search products by name, size (e.g. 205/55R16), brand or SKU. Returns up to 10 matches with lot, stock and the price on every pricelist that has one.",
            parameters: {
                type: "object",
                properties: { query: { type: "string", description: "Search text, e.g. '205/55R16 michelin' or '2155517f'" }, lot: lotArg, pricelists: pricelistsArg },
                required: ["query"],
            },
        },
    },
    async run(args, ctx) {
        const query = str(args.query);
        if (!query) throw new Error("A search text is required.");
        const names = (Array.isArray(args.pricelists) ? args.pricelists : []).map((name) => str(name, 80)).filter(Boolean);
        return priceLookup([query], names, str(args.lot, 60), ctx, 10);
    },
};

const pricesForSizes: Tool = {
    app: "/product-requests",
    spec: {
        type: "function",
        function: {
            name: "prices_for_sizes",
            description:
                "Look up prices for several sizes at once (e.g. ['205/55R16','215/60R16']). For each size returns matching products with lot, stock and the price on every pricelist that has one.",
            parameters: {
                type: "object",
                properties: {
                    sizes: { type: "array", items: { type: "string" }, description: `Up to ${MAX_SIZES} sizes` },
                    brand: { type: "string", description: "Optional brand or pattern the user named, in Latin letters, e.g. 'Goodyear'. Added to every size search." },
                    lot: lotArg,
                    pricelists: pricelistsArg,
                },
                required: ["sizes"],
            },
        },
    },
    async run(args, ctx) {
        const sizes = (Array.isArray(args.sizes) ? args.sizes : []).map((size) => str(size, 40)).filter(Boolean).slice(0, MAX_SIZES);
        if (sizes.length === 0) throw new Error("At least one size is required.");
        const names = (Array.isArray(args.pricelists) ? args.pricelists : []).map((name) => str(name, 80)).filter(Boolean);
        const brand = str(args.brand, 60);
        return priceLookup(brand ? sizes.map((size) => `${size} ${brand}`) : sizes, names, str(args.lot, 60), ctx, ROWS_PER_SIZE);
    },
};

const listPricelists: Tool = {
    app: "/product-requests",
    spec: {
        type: "function",
        function: {
            name: "list_pricelists",
            description: "List the pricelists available, with their currency.",
            parameters: { type: "object", properties: {} },
        },
    },
    async run(_args, ctx) {
        requireCompanies(ctx);
        const lists = await getPricelistOptions(ctx.credentials, null, { strictCompanies: true });
        return { data: { pricelists: lists.map((list) => ({ name: list.name, currency: list.currency })) } };
    },
};

const productPerformance: Tool = {
    app: "/products-performance",
    spec: {
        type: "function",
        function: {
            name: "product_performance",
            description:
                "Sales and purchase performance of one product (sold quantity, sales value, average selling price, purchased quantity, stock) for a date range. Needs a product_id from find_products or prices_for_sizes.",
            parameters: {
                type: "object",
                properties: {
                    product_id: { type: "integer" },
                    start_date: { type: "string", description: "YYYY-MM-DD, defaults to 90 days ago" },
                    end_date: { type: "string", description: "YYYY-MM-DD, defaults to today" },
                },
                required: ["product_id"],
            },
        },
    },
    async run(args, ctx) {
        requireCompanies(ctx);
        const productId = num(args.product_id);
        if (!productId || productId <= 0) throw new Error("A valid product_id is required.");
        const today = new Date();
        const startDate = isoDate(args.start_date, new Date(today.getTime() - 90 * 86_400_000));
        const endDate = isoDate(args.end_date, today);
        const report = await getProductsPerformanceReport(ctx.credentials, { productId, startDate, endDate });
        const rows = report.rows.slice(0, 10);
        return {
            data: {
                start_date: report.startDate,
                end_date: report.endDate,
                currency: report.currencyCode,
                products: rows.map((row) => ({
                    product_id: row.productId,
                    name: row.productName,
                    sold_qty: row.soldQty,
                    sales_value: row.salesValue,
                    average_selling_price: row.averageSellingPrice,
                    purchased_qty: row.purchasedQty,
                    total_stock: row.totalStock,
                })),
                totals: report.totals,
            },
            card: {
                type: "stats",
                title: "Performance",
                subtitle: `${report.startDate} to ${report.endDate} (${report.currencyCode})`,
                name: rows[0]?.productName ?? "No sales or purchases in this period",
                stats: rows[0]
                    ? [
                          { label: "Sold qty", value: fmt(rows[0].soldQty) },
                          { label: "Sales value", value: fmt(rows[0].salesValue) },
                          { label: "Avg selling price", value: fmt(rows[0].averageSellingPrice) },
                          { label: "Purchased qty", value: fmt(rows[0].purchasedQty) },
                          { label: "Avg purchase price", value: fmt(rows[0].averagePurchasePrice) },
                          { label: "In stock", value: fmt(rows[0].totalStock) },
                      ]
                    : [],
            },
        };
    },
};

const proposePriceChange: Tool = {
    app: "/assistant",
    spec: {
        type: "function",
        function: {
            name: "propose_price_change",
            description:
                "Record a price change request. It is only HELD for approval inside the app: it does not change Odoo. Call it only after the user has confirmed the exact product and the new price in this conversation.",
            parameters: {
                type: "object",
                properties: {
                    product_id: { type: "integer" },
                    product_name: { type: "string" },
                    sku: { type: "string" },
                    pricelist_name: { type: "string", description: "Which pricelist the price applies to, if the user said" },
                    currency: { type: "string" },
                    current_price: { type: "number", description: "The current price, only if it came from a tool result" },
                    new_price: { type: "number" },
                    reason: { type: "string" },
                },
                required: ["product_id", "product_name", "new_price"],
            },
        },
    },
    async run(args, ctx) {
        const productId = num(args.product_id);
        const newPrice = num(args.new_price);
        if (!productId || !newPrice) throw new Error("A product and a new price are required.");
        const currentPrice = num(args.current_price);
        // A change this large is far more likely a misheard number than an intended price.
        if (currentPrice && currentPrice > 0 && (newPrice > currentPrice * 2 || newPrice < currentPrice / 2)) {
            return {
                data: {
                    saved: false,
                    warning: `The new price ${newPrice} is more than 50% away from the current price ${currentPrice}. Ask the user to confirm the number before saving.`,
                },
            };
        }
        const request = await createPriceChangeRequest({
            requestedByUserId: ctx.userId,
            requestedByEmail: ctx.email,
            productId,
            productName: str(args.product_name),
            sku: str(args.sku, 80),
            pricelistName: str(args.pricelist_name, 120),
            currency: str(args.currency, 8),
            currentPrice,
            newPrice,
            reason: str(args.reason, 300),
        });
        return {
            data: { saved: true, request_id: request.id, status: "pending", note: "Held for approval in the Approvals tab. Odoo was not changed." },
            card: { type: "price_change", request },
        };
    },
};

export const ASSISTANT_TOOLS: Tool[] = [findProducts, pricesForSizes, listPricelists, productPerformance, proposePriceChange];
export const ASSISTANT_TOOL_SPECS: ToolSpec[] = ASSISTANT_TOOLS.map((tool) => tool.spec);
