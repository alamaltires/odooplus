"use client";

import { FormEvent, memo, useEffect, useMemo, useRef, useState } from "react";
import { Download, ExternalLink, Plus, Search, Tag, Trash2, X } from "lucide-react";
import { addMsrpRetailer, getMsrpRetailers, removeMsrpRetailer, searchProductCatalog } from "@/lib/client-odoo";
import { checkMarketPrices, type MarketProductResult } from "@/lib/market-price";
import { ExtensionState, fetchViaExtension, getExtensionState } from "@/lib/msrp-extension";
import { MsrpBulk, useBulkRunning } from "@/components/msrp-bulk";
import { useI18n } from "@/lib/i18n/provider";

type CatalogProduct = Awaited<ReturnType<typeof searchProductCatalog>>["products"][number];

const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").trim().replace(/\/$/, "");
const EXTENSION_ZIP_URL = `${BASE_PATH && !BASE_PATH.startsWith("/") ? "/" : ""}${BASE_PATH}/msrp-finder-helper.zip`;

const DISABLED_RETAILERS_KEY = "msrp-disabled-retailers";

const aed = new Intl.NumberFormat("en-AE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function hostLabel(url: string) {
    try {
        return new URL(url.replace("{query}", "x")).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}

// A pricelist can hold one price per lot. Compare against the lot with the most stock
// (falling back to the first), so the number matches what is actually being sold.
function odooPrice(product: CatalogProduct, pricelistName: string): number | null {
    const entries = product.pricelists.filter((entry) => entry.pricelistName === pricelistName);
    if (entries.length === 0) return null;
    const stockOf = (lotName?: string) => product.stockByLot.find((lot) => lot.lotName === lotName)?.quantity ?? 0;
    return [...entries].sort((a, b) => stockOf(b.lotName) - stockOf(a.lotName))[0].price;
}

/** Two tabs: the original single/small price check (unchanged) and the new bulk search. Both stay mounted so nothing is lost when switching. */
export default function MsrpFinderTabs() {
    const { t } = useI18n();
    const [tab, setTab] = useState<"check" | "bulk">("check");
    // The bulk tab loads its own data (jobs, retailers, extension check), so it is only created the first time it is opened.
    const [bulkOpened, setBulkOpened] = useState(false);
    return (
        <div>
            <div role="tablist" className="mb-5 inline-flex rounded-xl border border-(--line) bg-white p-1 text-sm">
                <button type="button" role="tab" aria-selected={tab === "check"} onClick={() => setTab("check")} className={`rounded-lg px-4 py-1.5 font-medium ${tab === "check" ? "bg-(--brand) text-white" : "text-(--ink-soft)"}`}>
                    {t("msrpf.priceCheck")}
                </button>
                <button type="button" role="tab" aria-selected={tab === "bulk"} onClick={() => {
                        setBulkOpened(true);
                        setTab("bulk");
                    }} className={`inline-flex items-center gap-2 rounded-lg px-4 py-1.5 font-medium ${tab === "bulk" ? "bg-(--brand) text-white" : "text-(--ink-soft)"}`}>
                    {t("msrpf.bulkSearch")}
                    <BulkProgressBadge />
                </button>
            </div>
            <div hidden={tab !== "check"}>
                <MsrpFinderPage />
            </div>
            <div hidden={tab !== "bulk"}>
                <section>
                    <div className="mb-5">
                        <h1 className="font-display text-3xl">{t("msrpf.bulkSearch")}</h1>
                        <p className="mt-1 text-sm text-(--ink-soft)">{t("msrpf.compareAWholeList")}</p>
                    </div>
                    {bulkOpened ? <MsrpBulk /> : null}
                </section>
            </div>
        </div>
    );
}

/** Its own component, so the live percentage repaints only this label and not the whole page. */
function BulkProgressBadge() {
    const percent = useBulkRunning();
    if (percent === null) return null;
    return (
        <span className="inline-flex items-center gap-1 text-xs">
            <span className="h-2 w-2 animate-pulse rounded-full bg-green-400" aria-hidden="true" />
            {percent}%
        </span>
    );
}

const MsrpFinderPage = memo(function MsrpFinderPage() {
    const { t } = useI18n();
    const [query, setQuery] = useState("");
    const [searchResults, setSearchResults] = useState<CatalogProduct[]>([]);
    const [searching, setSearching] = useState(false);
    const [selected, setSelected] = useState<Map<number, CatalogProduct>>(new Map());
    const [pricelistName, setPricelistName] = useState("");

    const [retailers, setRetailers] = useState<string[]>([]);
    const [retailerInput, setRetailerInput] = useState("");
    const [retailerError, setRetailerError] = useState<string | null>(null);
    const [retailersLoaded, setRetailersLoaded] = useState(false);
    // Which retailers are switched off. Kept per browser, so each person chooses what they fetch
    // without changing the shared list for everyone else.
    const [disabledRetailers, setDisabledRetailers] = useState<string[]>([]);

    useEffect(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(DISABLED_RETAILERS_KEY) ?? "[]") as unknown;
            if (Array.isArray(saved)) setDisabledRetailers(saved.map(String));
        } catch {
            // Storage unavailable — everything just stays switched on.
        }
    }, []);

    function saveDisabled(next: string[]) {
        try {
            localStorage.setItem(DISABLED_RETAILERS_KEY, JSON.stringify(next));
        } catch {
            // Not persisted, but the toggle still applies for this visit.
        }
        return next;
    }

    function toggleRetailer(url: string) {
        setDisabledRetailers((current) =>
            saveDisabled(current.includes(url) ? current.filter((entry) => entry !== url) : [...current, url])
        );
    }

    function setAllRetailers(enabled: boolean) {
        setDisabledRetailers(saveDisabled(enabled ? [] : [...retailers]));
    }

    const [checking, setChecking] = useState(false);
    const [results, setResults] = useState<MarketProductResult[] | null>(null);
    const [checkedAt, setCheckedAt] = useState<string | null>(null);
    const [activeHosts, setActiveHosts] = useState<string[]>([]);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [extensionState, setExtensionState] = useState<ExtensionState | "checking">("checking");
    const [error, setError] = useState<string | null>(null);
    const searchSeq = useRef(0);
    const [listOpen, setListOpen] = useState(false);
    const searchBoxRef = useRef<HTMLDivElement>(null);

    // The results list closes when you click anywhere outside the search box, or press Escape.
    useEffect(() => {
        function onPointerDown(event: MouseEvent) {
            if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) setListOpen(false);
        }
        function onKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") setListOpen(false);
        }
        document.addEventListener("mousedown", onPointerDown);
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("mousedown", onPointerDown);
            document.removeEventListener("keydown", onKeyDown);
        };
    }, []);

    useEffect(() => {
        void getExtensionState().then(setExtensionState);
    }, []);

    useEffect(() => {
        getMsrpRetailers()
            .then((response) => setRetailers(response.urls))
            .catch((loadError) => setRetailerError(loadError instanceof Error ? loadError.message : t("msrpf.failedToLoadRetailers")))
            .finally(() => setRetailersLoaded(true));
    }, [t]);

    // Debounced catalogue search; stale responses are dropped via searchSeq.
    useEffect(() => {
        const trimmed = query.trim();
        if (trimmed.length < 2) {
            setSearchResults([]);
            return;
        }
        const seq = ++searchSeq.current;
        const timer = setTimeout(async () => {
            setSearching(true);
            try {
                const response = await searchProductCatalog({ query: trimmed, limit: 24, evaluatePricelists: true });
                if (seq === searchSeq.current) setSearchResults(response.products);
            } catch (searchError) {
                if (seq === searchSeq.current) {
                    setError(searchError instanceof Error ? searchError.message : t("msrpf.productSearchFailed"));
                }
            } finally {
                if (seq === searchSeq.current) setSearching(false);
            }
        }, 350);
        return () => clearTimeout(timer);
    }, [query, t]);

    const selectedProducts = useMemo(() => [...selected.values()], [selected]);

    const pricelistOptions = useMemo(() => {
        const names = new Set<string>();
        for (const product of selectedProducts) {
            for (const entry of product.pricelists) names.add(entry.pricelistName);
        }
        return [...names].sort((a, b) => a.localeCompare(b));
    }, [selectedProducts]);

    const activePricelist = pricelistOptions.includes(pricelistName) ? pricelistName : (pricelistOptions[0] ?? "");

    function toggleProduct(product: CatalogProduct) {
        setSelected((current) => {
            const next = new Map(current);
            if (next.has(product.id)) next.delete(product.id);
            else next.set(product.id, product);
            return next;
        });
    }

    async function updateRetailers(change: () => Promise<{ urls: string[] }>) {
        setRetailerError(null);
        try {
            const saved = await change();
            setRetailers(saved.urls);
        } catch (saveError) {
            setRetailerError(saveError instanceof Error ? saveError.message : t("msrpf.failedToSaveRetailers"));
        }
    }

    function handleAddRetailer(event: FormEvent) {
        event.preventDefault();
        const value = retailerInput.trim();
        if (!value) return;
        setRetailerInput("");
        void updateRetailers(() => addMsrpRetailer(value));
    }

    async function handleCheck() {
        const state = await getExtensionState();
        setExtensionState(state);
        if (state !== "ready") {
            setError(
                state === "missing"
                    ? t("msrpf.theMsrpFinderHelper")
                    : t("msrpf.theExtensionIsInstalled")
            );
            return;
        }

        setChecking(true);
        setError(null);
        setProgress({ done: 0, total: selectedProducts.length * enabledRetailers.length });
        try {
            const response = await checkMarketPrices(
                selectedProducts.map((product) => ({ id: product.id, name: product.name, sku: product.sku, brand: product.brandName })),
                enabledRetailers,
                async (url, accept) => {
                    const host = hostLabel(url);
                    setActiveHosts((current) => [...current, host]);
                    try {
                        return await fetchViaExtension(url, accept);
                    } finally {
                        setActiveHosts((current) => {
                            const index = current.indexOf(host);
                            return index === -1 ? current : current.filter((_, i) => i !== index);
                        });
                    }
                },
                (done, total) => setProgress({ done, total })
            );
            setResults(response);
            setCheckedAt(new Date().toISOString());
        } catch (checkError) {
            setError(checkError instanceof Error ? checkError.message : t("msrpf.failedToCheckMarket"));
        } finally {
            setChecking(false);
            setProgress(null);
            setActiveHosts([]);
        }
    }

    const enabledRetailers = retailers.filter((url) => !disabledRetailers.includes(url));
    const canCheck = selectedProducts.length > 0 && enabledRetailers.length > 0 && !checking;

    return (
        <section>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("msrpf.msrpFinder")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("msrpf.compareYourOdooPrices")}
                    </p>
                </div>
                <Tag className="h-8 w-8 text-(--brand)" aria-hidden="true" />
            </div>

            {extensionState === "ready" ? (
                <p className="mt-3 text-xs text-(--ink-soft)">
                    {t("msrpf.helperActive")}{" "}
                    <a href={EXTENSION_ZIP_URL} download className="underline">
                        {t("msrpf.downloadItForAnother")}
                    </a>
                </p>
            ) : null}

            {extensionState === "missing" || extensionState === "not-allowed" ? (
                <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                    {extensionState === "missing" ? (
                        <>
                            <p className="font-medium">{t("msrpf.installTheMsrpFinder")}</p>
                            <p className="mt-1">
                                {t("msrpf.itReadsRetailerPrices")}
                            </p>
                            <a
                                href={EXTENSION_ZIP_URL}
                                download
                                className="mt-3 inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 font-medium text-white"
                            >
                                <Download className="h-4 w-4" aria-hidden="true" />
                                {t("msrpf.downloadExtensionZip")}
                            </a>
                            <ol className="mt-3 list-decimal space-y-1 ps-5">
                                <li>{t("msrpf.unzipTheDownloadedFile")}</li>
                                <li>
                                    {t("msrpf.open")} <code>chrome://extensions</code> {t("msrpf.andSwitchOn")} <strong>{t("msrpf.developerMode")}</strong> {t("msrpf.topRight")}
                                </li>
                                <li>
                                    {t("msrpf.click")} <strong>{t("msrpf.loadUnpacked")}</strong> {t("msrpf.andSelectTheUnzipped")}
                                </li>
                                <li>
                                    {t("msrpf.comeBackToThis")} <strong>{t("msrpf.allowThisSite")}</strong>{t("msrpf.thenReload")}
                                </li>
                            </ol>
                        </>
                    ) : (
                        <p>{t("rx.msrpfinderpagetsx328")}</p>
                    )}
                </div>
            ) : null}

            <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <div className="min-w-0 space-y-6">
                    <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                        <h2 className="font-display text-xl">{t("msrpf.1SelectProducts")}</h2>
                        <div ref={searchBoxRef} className="mt-3">
                            <div className="relative">
                                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                                <input
                                    value={query}
                                    onChange={(event) => {
                                        setQuery(event.target.value);
                                        setListOpen(true);
                                    }}
                                    onFocus={() => setListOpen(true)}
                                    placeholder={t("msrpf.searchByNameSize")}
                                    className="w-full rounded-xl border border-(--line) bg-white py-2 ps-9 pe-3"
                                />
                            </div>

                            {listOpen && searching ? <p className="mt-3 text-sm text-(--ink-soft)">{t("msrpf.searching")}</p> : null}
                            {listOpen && !searching && query.trim().length >= 2 && searchResults.length === 0 ? (
                                <p className="mt-3 text-sm text-(--ink-soft)">{t("msrpf.noProductsFound")}</p>
                            ) : null}

                            {listOpen && searchResults.length > 0 ? (
                                <div className="mt-3 overflow-hidden rounded-xl border border-(--line) bg-white">
                                    <ul className="max-h-72 divide-y divide-(--line) overflow-y-auto">
                                        {searchResults.map((product) => (
                                            <li key={product.id}>
                                                <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-(--brand-soft)/30">
                                                    <input
                                                        type="checkbox"
                                                        checked={selected.has(product.id)}
                                                        onChange={() => toggleProduct(product)}
                                                    />
                                                    <span className="min-w-0 flex-1">
                                                        <span className="block truncate font-medium">{product.name}</span>
                                                        <span className="block truncate text-xs text-(--ink-soft)">
                                                            {[product.brandName, product.sku].filter(Boolean).join(" · ")}
                                                        </span>
                                                    </span>
                                                </label>
                                            </li>
                                        ))}
                                    </ul>
                                    <div className="flex items-center justify-between border-t border-(--line) bg-(--chip) px-3 py-2 text-xs text-(--ink-soft)">
                                        <span>{t("msrpf.nSelected", { count: selectedProducts.length })}</span>
                                        <button
                                            type="button"
                                            onClick={() => setListOpen(false)}
                                            className="rounded-lg bg-(--brand) px-3 py-1 font-medium text-white"
                                        >
                                            {t("msrpf.done")}
                                        </button>
                                    </div>
                                </div>
                            ) : null}
                        </div>

                        {selectedProducts.length > 0 ? (
                            <div className="mt-4">
                                <p className="mb-2 text-sm font-medium">{t("msrpf.selectedN", { count: selectedProducts.length })}</p>
                                <div className="flex flex-wrap gap-2">
                                    {selectedProducts.map((product) => (
                                        <span
                                            key={product.id}
                                            className="inline-flex max-w-full items-center gap-1 rounded-full border border-(--line) bg-white px-3 py-1 text-xs"
                                        >
                                            <span className="truncate">{product.name}</span>
                                            <button
                                                type="button"
                                                onClick={() => toggleProduct(product)}
                                                aria-label={t("common.removeItem", { name: product.name })}
                                            >
                                                <X className="h-3 w-3" aria-hidden="true" />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            </div>
                        ) : null}

                        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
                            <button
                                type="button"
                                onClick={() => void handleCheck()}
                                disabled={!canCheck}
                                className="rounded-xl bg-(--brand) px-5 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {checking ? t("msrpf.checkingPrices") : t("msrpf.checkMarketPrice")}
                            </button>
                            {pricelistOptions.length > 0 ? (
                                <label className="block text-sm">
                                    <span className="mb-1 block text-xs text-(--ink-soft)">{t("msrpf.compareAgainstOdooPricelist")}</span>
                                    <select
                                        value={activePricelist}
                                        onChange={(event) => setPricelistName(event.target.value)}
                                        className="rounded-xl border border-(--line) bg-white px-3 py-2"
                                    >
                                        {pricelistOptions.map((name) => (
                                            <option key={name} value={name}>
                                                {name}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                            ) : null}
                            {retailersLoaded && enabledRetailers.length === 0 ? (
                                <p className="text-sm text-(--ink-soft)">
                                    {retailers.length === 0 ? t("msrpf.addAtLeastOne") : t("msrpf.switchOnAtLeast")}
                                </p>
                            ) : null}
                        </div>
                        {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
                    </div>

                    {checking ? (
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-4 text-sm">
                            <div className="flex items-center justify-between gap-3">
                                <p className="font-medium">
                                    {t("msrpf.fetchingPrices")}{progress ? t("msrpf.fetchingProgress", { done: progress.done, total: progress.total }) : ""}
                                </p>
                            </div>
                            {progress && progress.total > 0 ? (
                                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-(--brand-soft)">
                                    <div
                                        className="h-full bg-(--brand) transition-all"
                                        style={{ width: `${(progress.done / progress.total) * 100}%` }}
                                    />
                                </div>
                            ) : null}
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                <span className="text-xs text-(--ink-soft)">{t("msrpf.nowFetchingFrom")}</span>
                                {activeHosts.length === 0 ? (
                                    <span className="text-xs text-(--ink-soft)">...</span>
                                ) : (
                                    Array.from(new Set(activeHosts)).map((host) => (
                                        <span
                                            key={host}
                                            className="inline-flex items-center gap-2 rounded-full border border-(--line) bg-white px-3 py-1 text-xs font-medium"
                                        >
                                            <span className="h-2 w-2 animate-pulse rounded-full bg-(--brand)" aria-hidden="true" />
                                            {host}
                                        </span>
                                    ))
                                )}
                            </div>
                        </div>
                    ) : null}

                    {results ? (
                        <div className="space-y-4">
                            <div className="flex items-baseline justify-between gap-3">
                                <h2 className="font-display text-xl">{t("msrpf.priceComparison")}</h2>
                                {checkedAt ? (
                                    <p className="text-xs text-(--ink-soft)">{t("msrpf.checkedAt", { time: checkedAt.replace("T", " ").slice(0, 16) })}</p>
                                ) : null}
                            </div>
                            {results.map((result) => {
                                const product = selected.get(result.productId);
                                if (!product) return null;
                                const ours = odooPrice(product, activePricelist);
                                const comparable = result.quotes.filter((quote) => quote.currency === "AED");
                                const prices = comparable.map((quote) => quote.price);
                                const lowest = prices.length > 0 ? Math.min(...prices) : null;
                                const average = prices.length > 0 ? prices.reduce((sum, value) => sum + value, 0) / prices.length : null;

                                return (
                                    <article key={result.productId} className="rounded-2xl border border-(--line) bg-(--card) p-5">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <h3 className="font-medium">{product.name}</h3>
                                            {ours !== null && lowest !== null ? (
                                                <span
                                                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                                                        ours > lowest ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"
                                                    }`}
                                                >
                                                    {ours > lowest
                                                        ? t("msrpf.odooAbove", { amount: aed.format(ours - lowest) })
                                                        : t("msrpf.odooIsAtOr")}
                                                </span>
                                            ) : null}
                                        </div>
                                        <dl className="mt-3 grid grid-cols-3 gap-3 text-sm">
                                            <div>
                                                <dt className="text-xs text-(--ink-soft)">{t("msrpf.odooPricelist", { name: activePricelist || t("msrpf.na") })}</dt>
                                                <dd className="font-medium">{ours !== null ? `AED ${aed.format(ours)}` : "-"}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-xs text-(--ink-soft)">{t("msrpf.lowestMarket")}</dt>
                                                <dd className="font-medium">{lowest !== null ? `AED ${aed.format(lowest)}` : "-"}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-xs text-(--ink-soft)">{t("msrpf.averageMarket")}</dt>
                                                <dd className="font-medium">{average !== null ? `AED ${aed.format(average)}` : "-"}</dd>
                                            </div>
                                        </dl>
                                        {product.pricelists.length > 0 ? (
                                            <div className="mt-3 flex flex-wrap gap-2">
                                                {product.pricelists.map((entry) => (
                                                    <span
                                                        key={`${entry.pricelistName}|${entry.lotName ?? ""}`}
                                                        className={`rounded-full border px-3 py-1 text-xs ${
                                                            entry.pricelistName === activePricelist
                                                                ? "border-(--brand) bg-(--brand-soft)"
                                                                : "border-(--line) bg-white"
                                                        }`}
                                                    >
                                                        {entry.pricelistName}{entry.lotName ? ` · ${entry.lotName}` : ""}: AED {aed.format(entry.price)}
                                                    </span>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="mt-3 text-xs text-red-600">
                                                {t("msrpf.noOdooPricelistPrice")}
                                            </p>
                                        )}

                                        {result.quotes.length > 0 ? (
                                            <div className="mt-4 overflow-x-auto">
                                                <table className="w-full text-start text-sm">
                                                    <thead className="text-xs text-(--ink-soft)">
                                                        <tr>
                                                            <th className="py-2 pe-3 font-medium">{t("msrpf.retailer")}</th>
                                                            <th className="py-2 pe-3 font-medium">{t("msrpf.listing")}</th>
                                                            <th className="py-2 pe-3 text-end font-medium">{t("msrpf.price")}</th>
                                                            <th className="py-2 pe-3 text-end font-medium">{t("msrpf.odooVsMarket")}</th>
                                                            <th className="py-2 font-medium">{t("msrpf.stock")}</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {[...result.quotes]
                                                            .sort((a, b) => a.price - b.price)
                                                            .map((quote) => {
                                                                const diff =
                                                                    ours !== null && quote.currency === "AED" ? ours - quote.price : null;
                                                                return (
                                                                    <tr key={quote.retailerUrl} className="border-t border-(--line)">
                                                                        <td className="py-2 pe-3 font-medium">{quote.retailer}</td>
                                                                        <td className="max-w-xs py-2 pe-3">
                                                                            <a
                                                                                href={quote.productUrl}
                                                                                target="_blank"
                                                                                rel="noopener noreferrer"
                                                                                className="inline-flex items-center gap-1 hover:underline"
                                                                            >
                                                                                <span className="truncate">{quote.title}</span>
                                                                                <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                                                            </a>
                                                                            {quote.matchScore < 0.9 ? (
                                                                                <span className="mt-0.5 block text-xs text-amber-700">
                                                                                    {t("msrpf.partialMatchPatternDetails")}
                                                                                </span>
                                                                            ) : null}
                                                                        </td>
                                                                        <td className="whitespace-nowrap py-2 pe-3 text-end">
                                                                            {quote.currency} {aed.format(quote.price)}
                                                                        </td>
                                                                        <td className="whitespace-nowrap py-2 pe-3 text-end">
                                                                            {diff === null ? (
                                                                                "-"
                                                                            ) : (
                                                                                <span
                                                                                    className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                                                                        diff > 0
                                                                                            ? "bg-red-100 text-red-700"
                                                                                            : "bg-green-100 text-green-700"
                                                                                    }`}
                                                                                >
                                                                                    {diff > 0 ? "▲ +" : diff < 0 ? "▼ " : "= "}
                                                                                    {aed.format(diff)} ({diff > 0 ? "+" : ""}
                                                                                    {((diff / quote.price) * 100).toFixed(1)}%)
                                                                                </span>
                                                                            )}
                                                                        </td>
                                                                        <td className="py-2">
                                                                            {quote.inStock === null ? "-" : quote.inStock ? t("msrpf.inStock") : t("msrpf.outOfStock")}
                                                                        </td>
                                                                    </tr>
                                                                );
                                                            })}
                                                    </tbody>
                                                </table>
                                            </div>
                                        ) : (
                                            <p className="mt-4 text-sm text-(--ink-soft)">{t("msrpf.noMatchingListingFound")}</p>
                                        )}

                                        {result.errors.length > 0 ? (
                                            <p className="mt-3 text-xs text-(--ink-soft)">
                                                {t("msrpf.couldNotRead", { list: result.errors.map((entry) => `${entry.retailer} (${entry.message})`).join(", ") })}
                                            </p>
                                        ) : null}
                                    </article>
                                );
                            })}
                            <p className="text-xs text-(--ink-soft)">
                                {t("msrpf.legendA")}<span className="text-red-600">{t("msrpf.legendRed")}</span>{t("msrpf.legendB")}<span className="text-green-700">{t("msrpf.legendGreen")}</span>{t("msrpf.legendC")}
                            </p>
                        </div>
                    ) : null}
                </div>

                <aside className="h-fit rounded-2xl border border-(--line) bg-(--card) p-5">
                    <h2 className="font-display text-xl">{t("msrpf.retailers")}</h2>
                    <p className="mt-1 text-xs font-medium text-(--ink-soft)">{t("rx.msrpfinderpagetsx641", { p1: enabledRetailers.length, p2: retailers.length })}</p>
                    <p className="mt-1 text-xs text-(--ink-soft)">
                        {t("msrpf.pasteA")}{" "}
                        <code>{"{query}"}</code>{t("msrpf.pasteB")} <code>{"https://shop.ae/search?q={query}"}</code>.
                    </p>

                    <form onSubmit={handleAddRetailer} className="mt-3 flex gap-2">
                        <input
                            value={retailerInput}
                            onChange={(event) => setRetailerInput(event.target.value)}
                            placeholder="https://www.retailer.ae"
                            className="min-w-0 flex-1 rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                        />
                        <button
                            type="submit"
                            className="inline-flex items-center rounded-xl bg-(--brand) px-3 text-white"
                            aria-label={t("msrpf.addRetailer")}
                        >
                            <Plus className="h-4 w-4" aria-hidden="true" />
                        </button>
                    </form>
                    {retailerError ? <p className="mt-2 text-sm text-red-600">{retailerError}</p> : null}

                    {retailers.length > 1 ? (
                        <div className="mt-3 flex gap-2 text-xs">
                            <button
                                type="button"
                                onClick={() => setAllRetailers(true)}
                                disabled={enabledRetailers.length === retailers.length}
                                className="rounded-lg border border-(--line) bg-white px-3 py-1 font-medium disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {t("msrpf.enableAll")}
                            </button>
                            <button
                                type="button"
                                onClick={() => setAllRetailers(false)}
                                disabled={enabledRetailers.length === 0}
                                className="rounded-lg border border-(--line) bg-white px-3 py-1 font-medium disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {t("msrpf.disableAll")}
                            </button>
                        </div>
                    ) : null}

                    <ul className="mt-3 space-y-2">
                        {retailers.map((url) => (
                            <li
                                key={url}
                                className="flex items-center justify-between gap-2 rounded-xl border border-(--line) bg-white px-3 py-2 text-sm"
                            >
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={!disabledRetailers.includes(url)}
                                    aria-label={t("msrpf.fetchFrom", { host: hostLabel(url) })}
                                    onClick={() => toggleRetailer(url)}
                                    className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                                        disabledRetailers.includes(url) ? "bg-gray-300" : "bg-green-500"
                                    }`}
                                >
                                    <span
                                        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                                            disabledRetailers.includes(url) ? "start-0.5" : "start-[1.125rem]"
                                        }`}
                                    />
                                </button>
                                <span className={`min-w-0 flex-1 ${disabledRetailers.includes(url) ? "opacity-50" : ""}`}>
                                    <span className="block truncate font-medium">{hostLabel(url)}</span>
                                    <span className="block truncate text-xs text-(--ink-soft)">{url}</span>
                                </span>
                                <button
                                    type="button"
                                    onClick={() => void updateRetailers(() => removeMsrpRetailer(url))}
                                    aria-label={t("common.removeItem", { name: hostLabel(url) })}
                                    className="text-(--ink-soft) hover:text-red-600"
                                >
                                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                                </button>
                            </li>
                        ))}
                        {retailersLoaded && retailers.length === 0 ? (
                            <li className="text-sm text-(--ink-soft)">{t("msrpf.noRetailersYet")}</li>
                        ) : null}
                    </ul>
                </aside>
            </div>
        </section>
    );
});
