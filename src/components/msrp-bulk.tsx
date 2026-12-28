"use client";

import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, Download, ExternalLink, FileSpreadsheet, Filter, Pause, Play, RefreshCw, Rocket, Trash2, Upload } from "lucide-react";
import {
    createMsrpBulkJob,
    deleteMsrpBulkJob,
    getMsrpRetailers,
    getPriceListFilterOptions,
    getPriceListRequest,
    getPricelists,
    getProductBrands,
    getProductOrigins,
    listMsrpBulkJobs,
    type PricelistOption,
} from "@/lib/client-odoo";
import { writeWorkbook } from "@/lib/client-activity";
import { crawler } from "@/lib/msrp-bulk-crawler";
import { getExtensionState, type ExtensionState } from "@/lib/msrp-extension";
import {
    MAX_BULK_ITEMS,
    SEARCH_ROLES,
    buildItemFromRow,
    describeSearch,
    detectColumns,
    groupKeyOf,
    isSearchable,
    summarizeItem,
    type BulkItem,
    type BulkJob,
    type BulkSpeed,
    type ColumnRole,
    type ColumnSetup,
    type RowSummary,
} from "@/lib/msrp-bulk";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";

const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").trim().replace(/\/$/, "");
const EXTENSION_ZIP_URL = `${BASE_PATH && !BASE_PATH.startsWith("/") ? "/" : ""}${BASE_PATH}/msrp-finder-helper.zip`;
const DISABLED_RETAILERS_KEY = "msrp-disabled-retailers"; // shared with the Price check tab
const PAGE_SIZE = 50;

const aed = new Intl.NumberFormat("en-AE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("en-US");

const SPEED_LABELS: Record<BulkSpeed, { label: MessageKey; hint: MessageKey }> = {
    gentle: { label: "msrpb.speed.gentle", hint: "msrpb.speed.gentle.hint" },
    normal: { label: "msrpb.speed.normal", hint: "msrpb.speed.normal.hint" },
    fast: { label: "msrpb.speed.fast", hint: "msrpb.speed.fast.hint" },
};

const ROLE_KEYS: Record<ColumnRole, MessageKey> = {
    name: "msrpb.role.name",
    size: "msrpb.role.size",
    brand: "msrpb.role.brand",
    pattern: "msrpb.role.pattern",
    load: "msrpb.role.load",
    origin: "msrpb.role.origin",
    dot: "msrpb.role.dot",
    sku: "msrpb.role.sku",
    price: "msrpb.role.price",
    qty: "msrpb.role.qty",
    ignore: "msrpb.role.ignore",
};

const hostLabel = (url: string) => {
    try {
        return new URL(url.replace("{query}", "x")).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
};

function useCrawler() {
    return useSyncExternalStore(crawler.subscribe, crawler.getState, crawler.getServerState);
}

/** Small live status for the tab label ("Bulk search ● 42%"). */
export function useBulkRunning() {
    const state = useCrawler();
    return state.running && state.job ? Math.round((state.job.done / Math.max(1, state.job.total)) * 100) : null;
}

// ---------------------------------------------------------------------------
// Spreadsheet reading
// ---------------------------------------------------------------------------

type Sheet = { name: string; headers: string[]; rows: string[][]; skipped: number };

function toSheet(name: string, raw: string[][]): Sheet | null {
    const headerAt = raw.slice(0, 15).findIndex((row) => row.filter((cell) => String(cell).trim() !== "").length >= 2);
    if (headerAt === -1) return null;
    const seen = new Map<string, number>();
    const headers = raw[headerAt].map((cell, column) => {
        const base = String(cell).trim() || `Column ${column + 1}`;
        const count = (seen.get(base) ?? 0) + 1;
        seen.set(base, count);
        return count > 1 ? `${base} (${count})` : base;
    });
    const all = raw
        .slice(headerAt + 1)
        .map((row) => headers.map((_, column) => String(row[column] ?? "").trim()))
        .filter((row) => row.some(Boolean));
    return { name, headers, rows: all.slice(0, MAX_BULK_ITEMS), skipped: Math.max(0, all.length - MAX_BULK_ITEMS) };
}

async function readSpreadsheet(file: File): Promise<Sheet[]> {
    const XLSX = await import("xlsx");
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const sheets: Sheet[] = [];
    for (const name of workbook.SheetNames) {
        const raw = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[name], { header: 1, defval: "", raw: false, blankrows: false });
        const sheet = toSheet(name, raw);
        if (sheet && sheet.rows.length > 0) sheets.push(sheet);
    }
    return sheets;
}

const SIZE_IN_TEXT = /(?<!\d)(\d{3})\s*[/\-x ]\s*(\d{2})\s*(?:z?r|-|\/|\s)?\s*(\d{2})(?!\d)/i;

function defaultUse(role: ColumnRole, hasSize: boolean) {
    if (role === "name") return !hasSize;
    return role === "size" || role === "brand" || role === "pattern" || role === "load" || role === "sku";
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function MsrpBulk() {
    const { t } = useI18n();
    const crawlState = useCrawler();
    const [screen, setScreen] = useState<"home" | "job">("home");
    const [jobs, setJobs] = useState<BulkJob[]>([]);
    const [jobsError, setJobsError] = useState<string | null>(null);
    const [jobsLoadedAt, setJobsLoadedAt] = useState(0);
    const [extensionState, setExtensionState] = useState<ExtensionState | "checking">("checking");
    const resumedOnce = useRef(false);

    const refreshJobs = useCallback(async () => {
        try {
            setJobs((await listMsrpBulkJobs()).jobs);
            setJobsLoadedAt(Date.now());
            setJobsError(null);
        } catch (error) {
            setJobsError(error instanceof Error ? error.message : t("msrpb.couldNotLoadYour"));
        }
    }, [t]);

    useEffect(() => {
        void getExtensionState().then(setExtensionState);
        listMsrpBulkJobs()
            .then((response) => {
                setJobs(response.jobs);
                setJobsLoadedAt(Date.now());
            })
            .catch((error) => setJobsError(error instanceof Error ? error.message : t("msrpb.couldNotLoadYour")));
    }, [t]);

    // A crawl that was running when the tab was closed carries on by itself when the page is opened again
    // (unless it was updated in the last minute, which means another tab/computer is still crawling it).
    useEffect(() => {
        if (resumedOnce.current || extensionState !== "ready" || jobs.length === 0 || crawlState.running || crawlState.job) return;
        const interrupted = jobs.find((job) => job.status === "running" && Date.now() - new Date(job.updatedAt).getTime() > 60_000);
        resumedOnce.current = true;
        if (!interrupted) return;
        void crawler.open(interrupted).then(() => crawler.start());
    }, [jobs, extensionState, crawlState.running, crawlState.job]);

    // Keep the list's progress fresh while something is running.
    useEffect(() => {
        if (!crawlState.running) return;
        const timer = setInterval(() => void refreshJobs(), 30_000);
        return () => clearInterval(timer);
    }, [crawlState.running, refreshJobs]);

    useEffect(() => {
        if (!crawlState.running) return;
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault();
        };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [crawlState.running]);

    async function openJob(job: BulkJob) {
        setScreen("job");
        await crawler.open(job);
    }

    if (screen === "job" && crawlState.job) {
        return (
            <JobView
                onBack={() => {
                    setScreen("home");
                    if (!crawlState.running) crawler.close();
                    void refreshJobs();
                }}
            />
        );
    }

    return (
        <div className="space-y-6">
            {extensionState === "missing" || extensionState === "not-allowed" ? (
                <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                    {extensionState === "missing" ? (
                        <>
                            <p className="font-medium">{t("msrpb.theMsrpFinderHelper")}</p>
                            <a href={EXTENSION_ZIP_URL} download className="mt-2 inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 font-medium text-white">
                                <Download className="h-4 w-4" aria-hidden="true" /> {t("msrpb.downloadExtensionZip")}
                            </a>
                            <p className="mt-2">{t("msrpb.installStepsAreOn")}</p>
                        </>
                    ) : (
                        <p>{t("msrpb.extNotAllowed")}</p>
                    )}
                </div>
            ) : null}

            {crawlState.running && crawlState.job ? (
                <button type="button" onClick={() => setScreen("job")} className="flex w-full items-center justify-between gap-3 rounded-2xl border border-(--brand) bg-(--brand-soft) px-4 py-3 text-start text-sm">
                    <span>
                        <span className="font-medium">{t("rx.componentsmsrpbulktsx225", { p1: crawlState.job.name })}</span>
                        <span className="ms-2 text-(--ink-soft)">{t("rx.componentsmsrpbulktsx226", { p1: whole.format(crawlState.job.done), p2: whole.format(crawlState.job.total) })}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 font-medium">
                        {t("msrpb.open")} <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </span>
                </button>
            ) : null}

            <NewSearch
                onStarted={() => {
                    setScreen("job");
                    void refreshJobs();
                }}
                busy={crawlState.running}
            />

            <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                <div className="flex items-center justify-between gap-3">
                    <h2 className="font-display text-xl">{t("msrpb.yourBulkSearches")}</h2>
                    <button type="button" onClick={() => void refreshJobs()} className="inline-flex items-center gap-1 rounded-lg border border-(--line) bg-white px-3 py-1 text-xs font-medium">
                        <RefreshCw className="h-3 w-3" aria-hidden="true" /> {t("msrpb.refresh")}
                    </button>
                </div>
                {jobsError ? <p className="mt-2 text-sm text-red-600">{jobsError}</p> : null}
                {jobs.length === 0 && !jobsError ? <p className="mt-3 text-sm text-(--ink-soft)">{t("msrpb.nothingYetStartOne")}</p> : null}
                <ul className="mt-3 divide-y divide-(--line)">
                    {jobs.map((job) => {
                        const live = crawlState.job?.id === job.id ? crawlState.job : job;
                        const running = crawlState.running && crawlState.job?.id === job.id;
                        const elsewhere = !running && job.status === "running" && jobsLoadedAt - new Date(job.updatedAt).getTime() <= 60_000;
                        const percent = Math.round((live.done / Math.max(1, live.total)) * 100);
                        return (
                            <li key={job.id} className="flex flex-wrap items-center gap-3 py-3">
                                <div className="min-w-0 flex-1">
                                    <p className="truncate font-medium">{job.name}</p>
                                    <p className="text-xs text-(--ink-soft)">
                                        {t("msrpb.rowsRetailers", { rows: whole.format(live.total), retailers: job.retailers.length, time: job.createdAt.replace("T", " ").slice(0, 16) })}
                                    </p>
                                    <div className="mt-1.5 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-(--brand-soft)">
                                        <div className="h-full bg-(--brand)" style={{ width: `${percent}%` }} />
                                    </div>
                                </div>
                                <StatusBadge status={running ? "running" : elsewhere ? "running" : live.status} note={elsewhere ? t("msrpb.onAnotherTab") : undefined} />
                                <span className="w-10 text-end text-xs text-(--ink-soft)">{percent}%</span>
                                <button type="button" onClick={() => void openJob(job)} className="rounded-lg border border-(--line) bg-white px-3 py-1.5 text-sm font-medium">
                                    {t("msrpb.open")}
                                </button>
                                <button
                                    type="button"
                                    disabled={running}
                                    onClick={async () => {
                                        if (!window.confirm(t("msrpb.confirmDelete", { name: job.name }))) return;
                                        await deleteMsrpBulkJob(job.id).catch((error) => setJobsError(error instanceof Error ? error.message : t("msrpb.deleteFailed")));
                                        void refreshJobs();
                                    }}
                                    aria-label={`Delete ${job.name}`}
                                    className="text-(--ink-soft) hover:text-red-600 disabled:opacity-40"
                                >
                                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </div>
        </div>
    );
}

function StatusBadge({ status, note }: { status: BulkJob["status"]; note?: string }) {
    const { t } = useI18n();
    const styles: Record<BulkJob["status"], string> = {
        ready: "bg-gray-100 text-gray-700",
        running: "bg-blue-100 text-blue-700",
        paused: "bg-amber-100 text-amber-800",
        done: "bg-green-100 text-green-700",
        cancelled: "bg-gray-100 text-gray-500",
    };
    const labels: Record<BulkJob["status"], string> = { ready: t("msrpb.st.ready"), running: t("msrpb.st.running"), paused: t("msrpb.st.paused"), done: t("msrpb.st.done"), cancelled: t("msrpb.st.cancelled") };
    return (
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${styles[status]}`}>
            {labels[status]}
            {note ? ` (${note})` : ""}
        </span>
    );
}

// ---------------------------------------------------------------------------
// New search: where the products come from, which columns to search with, which shops
// ---------------------------------------------------------------------------

const FILTER_HEADERS = ["Product", "Brand", "Size", "Pattern", "Origin", "DOT / year", "Our price", "Quantity"];
const FILTER_ROLES: ColumnRole[] = ["name", "brand", "size", "pattern", "origin", "dot", "price", "qty"];

type Option = { id: number; name: string };

function NewSearch({ onStarted, busy }: { onStarted: () => void; busy: boolean }) {
    const { t } = useI18n();
    const [source, setSource] = useState<"excel" | "filter">("excel");
    const [sheets, setSheets] = useState<Sheet[]>([]);
    const [sheetIndex, setSheetIndex] = useState(0);
    const [fileName, setFileName] = useState("");
    const [readError, setReadError] = useState<string | null>(null);
    const [reading, setReading] = useState(false);

    // Filter source
    const [brandOptions, setBrandOptions] = useState<Option[]>([]);
    const [originOptions, setOriginOptions] = useState<Option[]>([]);
    const [categoryOptions, setCategoryOptions] = useState<Option[]>([]);
    const [pricelists, setPricelists] = useState<PricelistOption[]>([]);
    const [brandIds, setBrandIds] = useState<number[]>([]);
    const [originIds, setOriginIds] = useState<number[]>([]);
    const [categoryIds, setCategoryIds] = useState<number[]>([]);
    const [nameText, setNameText] = useState("");
    const [inStockOnly, setInStockOnly] = useState(true);
    const [pricelistId, setPricelistId] = useState<number | null>(null);
    const [loadingProducts, setLoadingProducts] = useState(false);
    const [filterNote, setFilterNote] = useState<string | null>(null);
    const [filterSheet, setFilterSheet] = useState<Sheet | null>(null);

    const [setup, setSetup] = useState<ColumnSetup[]>([]);
    const [retailers, setRetailers] = useState<string[]>([]);
    const [disabled, setDisabled] = useState<string[]>([]);
    const [speed, setSpeed] = useState<BulkSpeed>("normal");
    const [name, setName] = useState("");
    const [starting, setStarting] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        getMsrpRetailers().then((response) => setRetailers(response.urls)).catch(() => undefined);
        try {
            const saved = JSON.parse(localStorage.getItem(DISABLED_RETAILERS_KEY) ?? "[]") as unknown;
            if (Array.isArray(saved)) setDisabled(saved.map(String));
        } catch {
            // everything stays on
        }
    }, []);

    // The product filters load only when that source is chosen.
    const filtersRequested = useRef(false);
    useEffect(() => {
        if (source !== "filter" || filtersRequested.current) return;
        filtersRequested.current = true;
        void Promise.allSettled([getProductBrands(), getProductOrigins(), getPricelists(), getPriceListFilterOptions()]).then(([brands, origins, lists, extra]) => {
            if (brands.status === "fulfilled") setBrandOptions(brands.value.brands.map((entry) => ({ id: entry.id, name: entry.name })));
            if (origins.status === "fulfilled") setOriginOptions(origins.value.origins.map((entry) => ({ id: entry.id, name: entry.name })));
            if (extra.status === "fulfilled") setCategoryOptions(extra.value.categories);
            if (lists.status === "fulfilled") {
                setPricelists(lists.value.pricelists);
                setPricelistId((current) => current ?? lists.value.pricelists[0]?.id ?? null);
            }
        });
    }, [source]);

    const sheet = source === "excel" ? (sheets[sheetIndex] ?? null) : filterSheet;

    // New data (file, sheet, or loaded products): first guess for every column.
    useEffect(() => {
        if (!sheet) {
            setSetup([]);
            return;
        }
        if (source === "filter") {
            setSetup(FILTER_ROLES.map((role) => ({ role, use: defaultUse(role, true) })));
        } else {
            setSetup(detectColumns(sheet.headers, sheet.rows));
        }
    }, [sheet, source]);

    async function onFile(event: ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setReading(true);
        setReadError(null);
        try {
            const parsed = await readSpreadsheet(file);
            if (parsed.length === 0) throw new Error(t("msrpb.noTableWithA"));
            setSheets(parsed);
            setSheetIndex(0);
            setFileName(file.name);
            if (!name) setName(file.name.replace(/\.[^.]+$/, ""));
        } catch (readFailure) {
            setReadError(readFailure instanceof Error ? readFailure.message : t("msrpb.thatFileCouldNot"));
        } finally {
            setReading(false);
        }
    }

    async function loadProducts() {
        setLoadingProducts(true);
        setFilterNote(null);
        setError(null);
        try {
            const result = await getPriceListRequest({
                brandIds,
                excludeBrandIds: [],
                originIds,
                excludeOriginIds: [],
                categoryIds,
                excludeCategoryIds: [],
                oeValues: [],
                excludeOeValues: [],
                lotNames: [],
                excludeLotNames: [],
                searchNames: nameText.trim() ? [nameText.trim()] : [],
                excludeSearchNames: [],
                pricelistIds: pricelistId ? [pricelistId] : [],
                inStockOnly,
                onlyPriced: false,
            });
            const rows = result.rows.slice(0, MAX_BULK_ITEMS).map((row) => {
                const sizeMatch = row.name.match(SIZE_IN_TEXT);
                return [
                    row.name,
                    row.brand,
                    sizeMatch ? `${sizeMatch[1]}/${sizeMatch[2]}R${sizeMatch[3]}` : "",
                    row.pattern,
                    row.origin,
                    row.lotYear,
                    pricelistId && row.prices[String(pricelistId)] != null ? String(row.prices[String(pricelistId)]) : "",
                    String(row.available ?? ""),
                ];
            });
            setFilterSheet({ name: "Odoo products", headers: FILTER_HEADERS, rows, skipped: Math.max(0, result.rows.length - rows.length) });
            setFilterNote(
                result.rows.length === 0
                    ? t("msrpb.noProductsMatchThose")
                    : result.truncated
                      ? t("msrpb.moreProductsMatchedThan")
                      : null
            );
            if (!name) setName(`Odoo products ${new Date().toISOString().slice(0, 10)}`);
        } catch (loadError) {
            setError(loadError instanceof Error ? loadError.message : t("msrpb.couldNotLoadThe"));
        } finally {
            setLoadingProducts(false);
        }
    }

    const hasSize = setup.some((entry) => entry.role === "size");
    const enabledRetailers = retailers.filter((url) => !disabled.includes(url));
    const priceListName = pricelists.find((list) => list.id === pricelistId)?.name ?? "";

    const items = useMemo(() => {
        if (!sheet || setup.length === 0) return [];
        return sheet.rows.map((row, index) => buildItemFromRow(index, sheet.headers, row, setup));
    }, [sheet, setup]);

    const analysis = useMemo(() => {
        const keys = new Set(items.map((item) => item.groupKey));
        // What the number of searches would be without origin / DOT, to show their cost.
        const withoutExtras = new Set(items.map((item) => groupKeyOf({ ...item.search, origin: "", dot: "" })));
        return {
            unique: keys.size,
            uniqueWithoutExtras: withoutExtras.size,
            unsearchable: items.filter((item) => !isSearchable(item.search)).length,
            missingSize: setup.some((entry) => entry.role === "size" && entry.use) ? items.filter((item) => !item.search.size).length : 0,
        };
    }, [items, setup]);

    const usedRoles = new Set(setup.filter((entry) => entry.use).map((entry) => entry.role));
    const searchColumns = sheet ? setup.map((entry, column) => (entry.use ? sheet.headers[column] : null)).filter((header): header is string => Boolean(header)) : [];
    const canStart = items.length > 0 && usedRoles.size > 0 && analysis.unsearchable < items.length && enabledRetailers.length > 0 && !starting && !busy;

    function changeRole(column: number, role: ColumnRole) {
        setSetup((current) => {
            const next = current.map((entry, index) => (index === column ? { role, use: SEARCH_ROLES.includes(role) ? defaultUse(role, current.some((other, i) => i !== column && other.role === "size") || role === "size") : false } : entry));
            return next;
        });
    }

    function toggleUse(column: number) {
        setSetup((current) => current.map((entry, index) => (index === column ? { ...entry, use: !entry.use } : entry)));
    }

    async function start() {
        if (!sheet) return;
        setError(null);
        setStarting(t("msrpb.creating"));
        try {
            const { job } = await createMsrpBulkJob({
                name: name.trim() || t("msrpb.bulkSearch"),
                total: items.length,
                groups: analysis.unique,
                retailers: enabledRetailers,
                speed,
                source,
                sourceLabel: source === "excel" ? fileName : t("msrpb.odooFilterSource", { count: items.length }),
                pricelistName: source === "filter" ? priceListName : "",
                searchColumns,
            });
            await crawler.seed(job, items, (uploaded) => setStarting(t("msrpb.savingRows", { done: whole.format(uploaded), total: whole.format(items.length) })));
            onStarted();
            await crawler.start(speed);
        } catch (startError) {
            setError(startError instanceof Error ? startError.message : t("msrpb.couldNotStartThe"));
        } finally {
            setStarting(null);
        }
    }

    return (
        <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
            <h2 className="font-display text-xl">{t("msrpb.newBulkSearch")}</h2>
            <p className="mt-1 text-sm text-(--ink-soft)">
                {t("msrpb.checkManyProductsAgainst")}
            </p>

            <div className="mt-4 inline-flex rounded-xl border border-(--line) bg-white p-1 text-sm">
                {([
                    ["excel", t("msrpb.uploadAnExcelFile"), FileSpreadsheet],
                    ["filter", t("msrpb.filterOurProducts"), Filter],
                ] as const).map(([key, label, Icon]) => (
                    <button
                        key={key}
                        type="button"
                        onClick={() => setSource(key)}
                        className={`inline-flex items-center gap-2 rounded-lg px-4 py-1.5 font-medium ${source === key ? "bg-(--brand) text-white" : "text-(--ink-soft)"}`}
                    >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                        {label}
                    </button>
                ))}
            </div>

            {source === "excel" ? (
                <div className="mt-4">
                    <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-(--line) bg-white px-4 py-6 text-sm text-(--ink-soft) hover:bg-(--brand-soft)/30">
                        <Upload className="h-6 w-6" aria-hidden="true" />
                        <span className="font-medium text-(--ink)">{reading ? t("msrpb.reading") : fileName ? t("msrpb.chooseAnother", { name: fileName }) : t("msrpb.chooseFile")}</span>
                        <span>{t("msrpb.fileHint", { max: whole.format(MAX_BULK_ITEMS) })}</span>
                        <input type="file" accept=".xlsx,.xls,.csv" onChange={onFile} className="hidden" />
                    </label>
                    {readError ? <p className="mt-2 text-sm text-red-600">{readError}</p> : null}
                    {sheets.length > 1 ? (
                        <label className="mt-3 block text-sm">
                            <span className="mb-1 block text-xs text-(--ink-soft)">{t("msrpb.sheet")}</span>
                            <select value={sheetIndex} onChange={(event) => setSheetIndex(Number(event.target.value))} className="rounded-xl border border-(--line) bg-white px-3 py-2">
                                {sheets.map((entry, index) => (
                                    <option key={entry.name} value={index}>{t("rx.componentsmsrpbulktsx568", { p1: entry.name, p2: whole.format(entry.rows.length) })}</option>
                                ))}
                            </select>
                        </label>
                    ) : null}
                </div>
            ) : (
                <div className="mt-4 space-y-3">
                    <div className="grid gap-3 md:grid-cols-3">
                        <MultiPick label={t("msrpb.brands")} options={brandOptions} value={brandIds} onChange={setBrandIds} />
                        <MultiPick label={t("msrpb.origins")} options={originOptions} value={originIds} onChange={setOriginIds} />
                        <MultiPick label={t("msrpb.categories")} options={categoryOptions} value={categoryIds} onChange={setCategoryIds} />
                    </div>
                    <div className="grid gap-3 md:grid-cols-3">
                        <label className="block text-sm">
                            <span className="mb-1 block text-xs text-(--ink-soft)">{t("msrpb.nameContains")}</span>
                            <input value={nameText} onChange={(event) => setNameText(event.target.value)} placeholder={t("msrpb.eG20555r16")} className="w-full rounded-xl border border-(--line) bg-white px-3 py-2" />
                        </label>
                        <label className="block text-sm">
                            <span className="mb-1 block text-xs text-(--ink-soft)">{t("msrpb.ourPriceFromPricelist")}</span>
                            <select value={pricelistId ?? ""} onChange={(event) => setPricelistId(event.target.value ? Number(event.target.value) : null)} className="w-full rounded-xl border border-(--line) bg-white px-3 py-2">
                                <option value="">{t("msrpb.none")}</option>
                                {pricelists.map((list) => (
                                    <option key={list.id} value={list.id}>
                                        {list.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="flex items-end gap-2 pb-2 text-sm">
                            <input type="checkbox" checked={inStockOnly} onChange={(event) => setInStockOnly(event.target.checked)} />
                            {t("msrpb.inStockOnly")}
                        </label>
                    </div>
                    <button
                        type="button"
                        onClick={() => void loadProducts()}
                        disabled={loadingProducts}
                        className="rounded-xl bg-(--brand) px-5 py-2 text-sm font-medium text-white disabled:opacity-60"
                    >
                        {loadingProducts ? t("msrpb.loadingProducts") : t("msrpb.loadProducts")}
                    </button>
                    {filterNote ? <p className="text-sm text-amber-700">{filterNote}</p> : null}
                    {filterSheet ? (
                        <p className="text-sm text-(--ink-soft)">
                            {t("msrpb.productsLoaded", { count: whole.format(filterSheet.rows.length) })}
                            {filterSheet.skipped > 0 ? t("msrpb.leftOut", { skipped: whole.format(filterSheet.skipped), max: whole.format(MAX_BULK_ITEMS) }) : ""}
                        </p>
                    ) : null}
                </div>
            )}

            {sheet && setup.length > 0 ? (
                <>
                    <div className="mt-6">
                        <h3 className="font-medium">{t("msrpb.whichColumnsFindThe")}</h3>
                        <p className="mt-1 text-sm text-(--ink-soft)">
                            {t("msrpb.tellUsWhatEach")}
                        </p>
                        <div className="mt-3 overflow-x-auto rounded-xl border border-(--line) bg-white">
                            <table className="w-full text-start text-sm">
                                <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                                    <tr>
                                        <th className="px-3 py-2 font-medium">{t("msrpb.column")}</th>
                                        <th className="px-3 py-2 font-medium">{t("msrpb.firstValues")}</th>
                                        <th className="px-3 py-2 font-medium">{t("msrpb.thisColumnIs")}</th>
                                        <th className="px-3 py-2 text-center font-medium">{t("msrpb.searchWithIt")}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sheet.headers.map((header, column) => {
                                        const entry = setup[column];
                                        if (!entry) return null;
                                        const searchable = SEARCH_ROLES.includes(entry.role);
                                        return (
                                            <tr key={header} className={`border-t border-(--line) ${entry.use ? "bg-(--brand-soft)/30" : ""}`}>
                                                <td className="whitespace-nowrap px-3 py-2 font-medium">{header}</td>
                                                <td className="max-w-xs truncate px-3 py-2 text-xs text-(--ink-soft)">{sheet.rows.slice(0, 3).map((row) => row[column]).filter(Boolean).join("  ·  ") || "empty"}</td>
                                                <td className="px-3 py-2">
                                                    <select value={entry.role} onChange={(event) => changeRole(column, event.target.value as ColumnRole)} className="rounded-lg border border-(--line) bg-white px-2 py-1">
                                                        {(Object.keys(ROLE_KEYS) as ColumnRole[]).map((role) => (
                                                            <option key={role} value={role}>
                                                                {t(ROLE_KEYS[role])}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </td>
                                                <td className="px-3 py-2 text-center">
                                                    <input type="checkbox" checked={entry.use} disabled={!searchable} onChange={() => toggleUse(column)} aria-label={t("msrpb.searchWith", { header })} />
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className="mt-4 space-y-2 rounded-xl border border-(--line) bg-white p-4 text-sm">
                        <p className="font-medium">{t("msrpb.whatWillBeSearched")}</p>
                        <ul className="space-y-1 text-(--ink-soft)">
                            {items.slice(0, 3).map((item) => (
                                <li key={item.index} className="truncate">
                                    {describeSearch(item.search) || <span className="text-red-600">{t("msrpb.nothingToSearchWith")}</span>}
                                </li>
                            ))}
                        </ul>
                        <p>
                            {t("msrpb.rowsBecomeSearches", { rows: whole.format(items.length), unique: whole.format(analysis.unique) })}
                            {analysis.unique < items.length ? t("msrpb.identicalShared") : ""}.
                        </p>
                        {(usedRoles.has("origin") || usedRoles.has("dot")) && analysis.uniqueWithoutExtras < analysis.unique ? (
                            <p className="text-amber-700">
                                {t("msrpb.extrasWarn", { unique: whole.format(analysis.unique), base: whole.format(analysis.uniqueWithoutExtras) })}
                            </p>
                        ) : null}
                        {usedRoles.has("name") && (usedRoles.has("size") || usedRoles.has("brand")) ? (
                            <p className="text-amber-700">{t("msrpb.theFullNameIs")}</p>
                        ) : null}
                        {analysis.unsearchable > 0 ? <p className="text-red-600">{t("rx.componentsmsrpbulktsx689", { p1: whole.format(analysis.unsearchable) })}</p> : null}
                        {analysis.missingSize > 0 && analysis.missingSize < items.length ? <p className="text-amber-700">{t("rx.componentsmsrpbulktsx690", { p1: whole.format(analysis.missingSize) })}</p> : null}
                        {!hasSize && !usedRoles.has("name") && !usedRoles.has("sku") ? <p className="text-amber-700">{t("msrpb.thereIsNoSize")}</p> : null}
                    </div>

                    <div className="mt-6 grid gap-4 md:grid-cols-2">
                        <div>
                            <h3 className="font-medium">{t("msrpb.retailers")}</h3>
                            <p className="mt-1 text-xs text-(--ink-soft)">{t("rx.componentsmsrpbulktsx697", { p1: enabledRetailers.length, p2: retailers.length })}</p>
                            <div className="mt-2 flex flex-wrap gap-2">
                                {retailers.map((url) => (
                                    <span key={url} className={`rounded-full border px-3 py-1 text-xs ${disabled.includes(url) ? "border-(--line) bg-gray-50 text-(--ink-soft) line-through" : "border-(--brand) bg-(--brand-soft)"}`}>
                                        {hostLabel(url)}
                                    </span>
                                ))}
                                {retailers.length === 0 ? <span className="text-sm text-(--ink-soft)">{t("msrpb.addRetailersOnThe")}</span> : null}
                            </div>
                        </div>
                        <div>
                            <h3 className="font-medium">{t("msrpb.speed")}</h3>
                            <div className="mt-2 flex gap-2">
                                {(Object.keys(SPEED_LABELS) as BulkSpeed[]).map((key) => (
                                    <button
                                        key={key}
                                        type="button"
                                        onClick={() => setSpeed(key)}
                                        title={t(SPEED_LABELS[key].hint)}
                                        className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${speed === key ? "border-(--brand) bg-(--brand) text-white" : "border-(--line) bg-white"}`}
                                    >
                                        {t(SPEED_LABELS[key].label)}
                                    </button>
                                ))}
                            </div>
                            <p className="mt-1 text-xs text-(--ink-soft)">{t(SPEED_LABELS[speed].hint)}</p>
                        </div>
                    </div>

                    <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-end">
                        <label className="block flex-1 text-sm">
                            <span className="mb-1 block text-xs text-(--ink-soft)">{t("msrpb.nameThisBulkSearch")}</span>
                            <input value={name} onChange={(event) => setName(event.target.value)} className="w-full rounded-xl border border-(--line) bg-white px-3 py-2" />
                        </label>
                        <button
                            type="button"
                            onClick={() => void start()}
                            disabled={!canStart}
                            className="inline-flex items-center justify-center gap-2 rounded-xl bg-(--brand) px-5 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                        >
                            <Rocket className="h-4 w-4" aria-hidden="true" />
                            {starting ?? t("msrpb.startBulkSearch")}
                        </button>
                    </div>
                    {busy ? <p className="mt-2 text-xs text-(--ink-soft)">{t("msrpb.anotherBulkSearchIs")}</p> : null}
                </>
            ) : null}
            {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
        </div>
    );
}

function MultiPick({ label, options, value, onChange }: { label: string; options: Option[]; value: number[]; onChange: (next: number[]) => void }) {
    const { t } = useI18n();
    const [open, setOpen] = useState(false);
    const [text, setText] = useState("");
    const box = useRef<HTMLDivElement>(null);

    useEffect(() => {
        function onDown(event: MouseEvent) {
            if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
        }
        document.addEventListener("mousedown", onDown);
        return () => document.removeEventListener("mousedown", onDown);
    }, []);

    const shown = options.filter((option) => option.name.toLowerCase().includes(text.trim().toLowerCase())).slice(0, 200);
    return (
        <div ref={box} className="relative text-sm">
            <span className="mb-1 block text-xs text-(--ink-soft)">{label}</span>
            <button type="button" onClick={() => setOpen((current) => !current)} className="flex w-full items-center justify-between rounded-xl border border-(--line) bg-white px-3 py-2 text-start">
                <span className="truncate">{value.length === 0 ? "All" : `${value.length} selected`}</span>
                <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>
            {open ? (
                <div className="absolute z-20 mt-1 w-full rounded-xl border border-(--line) bg-white p-2 shadow-lg">
                    <input value={text} onChange={(event) => setText(event.target.value)} placeholder={t("msrpb.search")} className="mb-2 w-full rounded-lg border border-(--line) px-2 py-1" />
                    <ul className="max-h-56 overflow-y-auto">
                        {shown.map((option) => (
                            <li key={option.id}>
                                <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-(--brand-soft)/40">
                                    <input type="checkbox" checked={value.includes(option.id)} onChange={() => onChange(value.includes(option.id) ? value.filter((id) => id !== option.id) : [...value, option.id])} />
                                    <span className="truncate">{option.name}</span>
                                </label>
                            </li>
                        ))}
                        {shown.length === 0 ? <li className="px-2 py-1 text-(--ink-soft)">{t("msrpb.noMatch")}</li> : null}
                    </ul>
                    {value.length > 0 ? (
                        <button type="button" onClick={() => onChange([])} className="mt-2 text-xs underline">
                            {t("msrpb.clear")}
                        </button>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}

// ---------------------------------------------------------------------------
// One bulk search: progress and results
// ---------------------------------------------------------------------------

const summaryCache = new WeakMap<BulkItem, RowSummary>();

type StateFilter = "all" | "matched" | "partial" | "none" | "error" | "pending";
type PriceFilter = "all" | "above" | "below" | "noprice";
type SortKey = "row" | "above" | "below" | "lowest";

function JobView({ onBack }: { onBack: () => void }) {
    const { t } = useI18n();
    const state = useCrawler();
    const job = state.job;
    const retailerCount = job?.retailers.length ?? 1;

    const [stateFilter, setStateFilter] = useState<StateFilter>("all");
    const [priceFilter, setPriceFilter] = useState<PriceFilter>("all");
    const [minGap, setMinGap] = useState("");
    const [text, setText] = useState("");
    const [sort, setSort] = useState<SortKey>("row");
    const [page, setPage] = useState(1);
    const [openRows, setOpenRows] = useState<Set<number>>(new Set());
    const [exporting, setExporting] = useState(false);

    const rows = useMemo(
        () =>
            state.items.map((item) => {
                let summary = summaryCache.get(item);
                if (!summary) {
                    summary = summarizeItem(item, retailerCount);
                    summaryCache.set(item, summary);
                }
                return { item, summary };
            }),
        [state.items, retailerCount]
    );

    const stats = useMemo(() => {
        const result = { pending: 0, matched: 0, partial: 0, none: 0, error: 0, above: 0, below: 0, same: 0 };
        for (const { summary } of rows) {
            result[summary.state] += 1;
            if (summary.gap !== null) {
                if (summary.gap > 0.005) result.above += 1;
                else if (summary.gap < -0.005) result.below += 1;
                else result.same += 1;
            }
        }
        return result;
    }, [rows]);

    const filtered = useMemo(() => {
        const query = text.trim().toLowerCase();
        const gapLimit = Number(minGap);
        let list = rows.filter(({ item, summary }) => {
            if (stateFilter !== "all" && summary.state !== stateFilter) return false;
            if (priceFilter === "above" && !(summary.gap !== null && summary.gap > 0.005)) return false;
            if (priceFilter === "below" && !(summary.gap !== null && summary.gap < -0.005)) return false;
            if (priceFilter === "noprice" && item.ourPrice !== null) return false;
            if (minGap && Number.isFinite(gapLimit) && !(summary.gapPct !== null && Math.abs(summary.gapPct) >= gapLimit)) return false;
            if (query && !`${item.display.name} ${item.display.brand} ${item.display.size} ${item.display.origin} ${item.display.dot} ${item.search.sku}`.toLowerCase().includes(query)) return false;
            return true;
        });
        if (sort !== "row") {
            list = [...list].sort((a, b) => {
                if (sort === "above") return (b.summary.gapPct ?? -Infinity) - (a.summary.gapPct ?? -Infinity);
                if (sort === "below") return (a.summary.gapPct ?? Infinity) - (b.summary.gapPct ?? Infinity);
                return (a.summary.lowest?.price ?? Infinity) - (b.summary.lowest?.price ?? Infinity);
            });
        }
        return list;
    }, [rows, stateFilter, priceFilter, minGap, text, sort]);

    useEffect(() => setPage(1), [stateFilter, priceFilter, minGap, text, sort]);

    if (!job) return null;

    const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const currentPage = Math.min(page, pageCount);
    const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
    const hasOurPrice = state.items.some((item) => item.ourPrice !== null);

    const percent = Math.round((job.done / Math.max(1, job.total)) * 100);
    const elapsed = state.runStartedAt ? (Date.now() - state.runStartedAt) / 1000 : 0;
    const rate = elapsed > 5 ? state.runDone / elapsed : 0;
    const remaining = job.total - job.done;
    const eta = state.running && rate > 0 ? formatDuration(remaining / rate) : null;
    const finished = job.done >= job.total && job.total > 0;

    async function exportExcel() {
        if (!job) return;
        setExporting(true);
        try {
            const XLSX = await import("xlsx");
            const headers: string[] = [];
            for (const { item } of rows) for (const key of Object.keys(item.extra)) if (!headers.includes(key)) headers.push(key);
            const shops = job.retailers.map(hostLabel);

            const main = rows.map(({ item, summary }) => {
                const line: Record<string, string | number | null> = {};
                for (const header of headers) line[header] = item.extra[header] ?? "";
                line["Our price (AED)"] = item.ourPrice;
                line["Lowest market (AED)"] = summary.lowest?.price ?? null;
                line["Lowest at"] = summary.lowest?.retailer ?? "";
                line["Listing title"] = summary.lowest?.title ?? "";
                line["Listing link"] = summary.lowest?.productUrl ?? "";
                line["Median market (AED)"] = summary.median !== null ? Math.round(summary.median * 100) / 100 : null;
                line["Average market (AED)"] = summary.average !== null ? Math.round(summary.average * 100) / 100 : null;
                line["Shops with a price"] = summary.count;
                line["Our price minus lowest (AED)"] = summary.gap !== null ? Math.round(summary.gap * 100) / 100 : null;
                line["Gap %"] = summary.gapPct !== null ? Math.round(summary.gapPct * 10) / 10 : null;
                line["Match"] = { pending: "Not searched", matched: "Exact", partial: "Partial - verify", none: "Not found", error: "Could not read shops" }[summary.state];
                line["Match confidence"] = summary.confidence || null;
                shops.forEach((shop, index) => {
                    const quote = item.quotes.find((entry) => entry.retailerUrl === job.retailers[index]);
                    line[shop] = quote ? quote.price : null;
                });
                return line;
            });

            const listings = rows.flatMap(({ item }) =>
                item.quotes.map((quote) => ({
                    Row: item.index + 2,
                    Product: item.display.name,
                    Retailer: quote.retailer,
                    "Listing title": quote.title,
                    "Price (AED)": quote.price,
                    Currency: quote.currency,
                    "In stock": quote.inStock === null ? "" : quote.inStock ? "Yes" : "No",
                    "Match confidence": quote.matchScore,
                    Link: quote.productUrl,
                }))
            );

            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(main), "Results");
            XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(listings), t("msrpb.allListings"));
            writeWorkbook(XLSX, workbook, `msrp-bulk-${job.name.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 40)}-${new Date().toISOString().slice(0, 10)}.xlsx`);
        } finally {
            setExporting(false);
        }
    }

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={onBack} className="inline-flex items-center gap-1 rounded-lg border border-(--line) bg-white px-3 py-1.5 text-sm font-medium">
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("msrpb.allBulkSearches")}
                </button>
                <h2 className="font-display min-w-0 flex-1 truncate text-2xl">{job.name}</h2>
                <StatusBadge status={state.running ? "running" : finished ? "done" : job.status === "running" ? "paused" : job.status} />
            </div>

            {state.message ? (
                <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <span>{state.message}</span>
                    <button type="button" onClick={() => crawler.dismissMessage()} className="text-xs underline">
                        {t("msrpb.dismiss")}
                    </button>
                </div>
            ) : null}
            {state.saveError ? <p className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{t("rx.componentsmsrpbulktsx957")}</p> : null}

            <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                <div className="flex flex-wrap items-center gap-3">
                    {state.running ? (
                        <button type="button" onClick={() => crawler.pause()} disabled={state.pausing} className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
                            <Pause className="h-4 w-4" aria-hidden="true" /> {state.pausing ? "Pausing..." : "Pause"}
                        </button>
                    ) : finished ? (
                        <button type="button" onClick={() => void crawler.restartAll()} className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium">
                            <RefreshCw className="h-4 w-4" aria-hidden="true" /> {t("msrpb.searchEverythingAgain")}
                        </button>
                    ) : (
                        <button type="button" onClick={() => void crawler.start()} disabled={state.loading} className="inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
                            <Play className="h-4 w-4" aria-hidden="true" /> {job.done > 0 ? "Resume" : "Start"}
                        </button>
                    )}
                    {!state.running && stats.error > 0 ? (
                        <button type="button" onClick={() => void crawler.retryFailed()} className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium">
                            <RefreshCw className="h-4 w-4" aria-hidden="true" /> {t("msrpb.retryFailed", { count: whole.format(stats.error) })}
                        </button>
                    ) : null}
                    <button type="button" onClick={() => void exportExcel()} disabled={exporting || job.done === 0} className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium disabled:opacity-50">
                        <Download className="h-4 w-4" aria-hidden="true" /> {exporting ? "Preparing..." : "Export to Excel"}
                    </button>
                    <label className="ms-auto flex items-center gap-2 text-sm">
                        <span className="text-xs text-(--ink-soft)">{t("msrpb.speedAppliesOnNext")}</span>
                        <select value={job.speed} onChange={(event) => crawler.setSpeed(event.target.value as BulkSpeed)} className="rounded-lg border border-(--line) bg-white px-2 py-1">
                            {(Object.keys(SPEED_LABELS) as BulkSpeed[]).map((key) => (
                                <option key={key} value={key}>
                                    {t(SPEED_LABELS[key].label)}
                                </option>
                            ))}
                        </select>
                    </label>
                </div>

                <div className="mt-4">
                    <div className="flex items-center justify-between text-sm">
                        <span className="font-medium">
                            {t("msrpb.rowsDone", { done: whole.format(job.done), total: whole.format(job.total), percent })}
                        </span>
                        <span className="text-xs text-(--ink-soft)">
                            {state.loading ? t("msrpb.loadingSaved", { count: whole.format(state.loadedRows) }) : state.running ? `${rate > 0 ? t("msrpb.ratePerMin", { rate: (rate * 60).toFixed(0) }) : t("msrpb.starting")}${eta ? t("msrpb.etaLeft", { eta }) : ""}` : t("msrpb.searchesDone", { done: whole.format(job.groupsDone), total: whole.format(job.groups) })}
                        </span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-(--brand-soft)">
                        <div className="h-full bg-(--brand) transition-all" style={{ width: `${percent}%` }} />
                    </div>
                    {state.running ? (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                            <span className="text-xs text-(--ink-soft)">{t("msrpb.nowFetchingFrom")}</span>
                            {state.activeHosts.length === 0 ? (
                                <span className="text-xs text-(--ink-soft)">...</span>
                            ) : (
                                Array.from(new Set(state.activeHosts)).map((host) => (
                                    <span key={host} className="inline-flex items-center gap-2 rounded-full border border-(--line) bg-white px-3 py-1 text-xs font-medium">
                                        <span className="h-2 w-2 animate-pulse rounded-full bg-(--brand)" aria-hidden="true" /> {host}
                                    </span>
                                ))
                            )}
                        </div>
                    ) : null}
                    <p className="mt-3 text-xs text-(--ink-soft)">{t("rx.componentsmsrpbulktsx1020")}</p>
                </div>
            </div>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-8">
                {([
                    [t("msrpb.f.exact"), stats.matched, "matched", "text-green-700"],
                    [t("msrpb.f.partial"), stats.partial, "partial", "text-amber-700"],
                    [t("msrpb.f.notFound"), stats.none, "none", "text-(--ink-soft)"],
                    [t("msrpb.f.failed"), stats.error, "error", "text-red-600"],
                    [t("msrpb.f.waiting"), stats.pending, "pending", "text-(--ink-soft)"],
                ] as const).map(([label, count, key, color]) => (
                    <button key={key} type="button" onClick={() => setStateFilter(stateFilter === key ? "all" : key)} className={`rounded-xl border p-3 text-start ${stateFilter === key ? "border-(--brand) bg-(--brand-soft)" : "border-(--line) bg-(--card)"}`}>
                        <p className="text-xs text-(--ink-soft)">{label}</p>
                        <p className={`text-xl font-semibold ${color}`}>{whole.format(count)}</p>
                    </button>
                ))}
                {hasOurPrice
                    ? ([
                          [t("msrpb.f.higher"), stats.above, "above", "text-red-600"],
                          [t("msrpb.f.lower"), stats.below, "below", "text-green-700"],
                          [t("msrpb.f.same"), stats.same, null, "text-(--ink-soft)"],
                      ] as const).map(([label, count, key, color]) => (
                          <button key={label} type="button" disabled={!key} onClick={() => key && setPriceFilter(priceFilter === key ? "all" : key)} className={`rounded-xl border p-3 text-start ${key && priceFilter === key ? "border-(--brand) bg-(--brand-soft)" : "border-(--line) bg-(--card)"}`}>
                              <p className="text-xs text-(--ink-soft)">{label}</p>
                              <p className={`text-xl font-semibold ${color}`}>{whole.format(count)}</p>
                          </button>
                      ))
                    : null}
            </div>

            <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                <div className="flex flex-wrap items-end gap-3">
                    <label className="block min-w-48 flex-1 text-sm">
                        <span className="mb-1 block text-xs text-(--ink-soft)">{t("msrpb.searchResults")}</span>
                        <input value={text} onChange={(event) => setText(event.target.value)} placeholder={t("msrpb.nameSizeBrandOrigin")} className="w-full rounded-xl border border-(--line) bg-white px-3 py-2" />
                    </label>
                    <label className="block text-sm">
                        <span className="mb-1 block text-xs text-(--ink-soft)">{t("msrpb.match")}</span>
                        <select value={stateFilter} onChange={(event) => setStateFilter(event.target.value as StateFilter)} className="rounded-xl border border-(--line) bg-white px-3 py-2">
                            <option value="all">{t("msrpb.all")}</option>
                            <option value="matched">{t("msrpb.exact")}</option>
                            <option value="partial">{t("msrpb.partial")}</option>
                            <option value="none">{t("msrpb.notFound")}</option>
                            <option value="error">{t("msrpb.failed")}</option>
                            <option value="pending">{t("msrpb.waiting")}</option>
                        </select>
                    </label>
                    {hasOurPrice ? (
                        <>
                            <label className="block text-sm">
                                <span className="mb-1 block text-xs text-(--ink-soft)">{t("msrpb.ourPrice")}</span>
                                <select value={priceFilter} onChange={(event) => setPriceFilter(event.target.value as PriceFilter)} className="rounded-xl border border-(--line) bg-white px-3 py-2">
                                    <option value="all">{t("msrpb.all")}</option>
                                    <option value="above">{t("msrpb.aboveMarket")}</option>
                                    <option value="below">{t("msrpb.belowMarket")}</option>
                                    <option value="noprice">{t("msrpb.noPriceOfOurs")}</option>
                                </select>
                            </label>
                            <label className="block text-sm">
                                <span className="mb-1 block text-xs text-(--ink-soft)">{t("msrpb.gapAtLeast")}</span>
                                <input value={minGap} onChange={(event) => setMinGap(event.target.value)} inputMode="decimal" placeholder={t("msrpb.eG10")} className="w-24 rounded-xl border border-(--line) bg-white px-3 py-2" />
                            </label>
                        </>
                    ) : null}
                    <label className="block text-sm">
                        <span className="mb-1 block text-xs text-(--ink-soft)">{t("msrpb.sort")}</span>
                        <select value={sort} onChange={(event) => setSort(event.target.value as SortKey)} className="rounded-xl border border-(--line) bg-white px-3 py-2">
                            <option value="row">{t("msrpb.fileOrder")}</option>
                            {hasOurPrice ? <option value="above">{t("msrpb.mostAboveMarket")}</option> : null}
                            {hasOurPrice ? <option value="below">{t("msrpb.mostBelowMarket")}</option> : null}
                            <option value="lowest">{t("msrpb.lowestMarketPrice")}</option>
                        </select>
                    </label>
                </div>

                <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-start text-sm">
                        <thead className="text-xs text-(--ink-soft)">
                            <tr>
                                <th className="w-6 py-2" />
                                <th className="py-2 pe-3 font-medium">{t("msrpb.product")}</th>
                                {hasOurPrice ? <th className="py-2 pe-3 text-end font-medium">{t("msrpb.ourPrice")}</th> : null}
                                <th className="py-2 pe-3 text-end font-medium">{t("msrpb.lowestMarket")}</th>
                                <th className="py-2 pe-3 text-end font-medium">{t("msrpb.median")}</th>
                                {hasOurPrice ? <th className="py-2 pe-3 text-end font-medium">{t("msrpb.gap")}</th> : null}
                                <th className="py-2 font-medium">{t("msrpb.result")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {pageRows.map(({ item, summary }) => {
                                const open = openRows.has(item.index);
                                return (
                                    <ResultRow
                                        key={item.index}
                                        item={item}
                                        summary={summary}
                                        open={open}
                                        hasOurPrice={hasOurPrice}
                                        onToggle={() =>
                                            setOpenRows((current) => {
                                                const next = new Set(current);
                                                if (next.has(item.index)) next.delete(item.index);
                                                else next.add(item.index);
                                                return next;
                                            })
                                        }
                                    />
                                );
                            })}
                            {pageRows.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="py-6 text-center text-(--ink-soft)">
                                        {state.loading ? t("msrpb.loading") : t("msrpb.noRowsMatch")}
                                    </td>
                                </tr>
                            ) : null}
                        </tbody>
                    </table>
                </div>

                <div className="mt-3 flex items-center justify-between text-xs text-(--ink-soft)">
                    <span>
                        {t("msrpb.rowsCount", { count: whole.format(filtered.length) })}{filtered.length !== rows.length ? t("msrpb.rowsOf", { total: whole.format(rows.length) }) : ""}
                    </span>
                    <span className="flex items-center gap-2">
                        <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="rounded-lg border border-(--line) bg-white px-3 py-1 disabled:opacity-40">
                            {t("msrpb.previous")}
                        </button>
                        {t("msrpb.pageOf", { page: currentPage, total: pageCount })}
                        <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} className="rounded-lg border border-(--line) bg-white px-3 py-1 disabled:opacity-40">
                            {t("msrpb.next")}
                        </button>
                    </span>
                </div>
                <p className="mt-3 text-xs text-(--ink-soft)">
                    {t("msrpb.gapNote1")} <span className="text-red-600">{t("msrpb.red")}</span> {t("msrpb.meansWeAreMore")} <span className="text-green-700">{t("msrpb.green")}</span> {t("msrpb.gapNote2")}
                </p>
            </div>
        </div>
    );
}

function ResultRow({ item, summary, open, hasOurPrice, onToggle }: { item: BulkItem; summary: RowSummary; open: boolean; hasOurPrice: boolean; onToggle: () => void }) {
    const { t } = useI18n();
    const detail = [item.display.size, item.display.brand, item.display.origin, item.display.dot && `DOT ${item.display.dot}`].filter(Boolean).join(" · ");
    const badge = {
        pending: [t("msrpb.badge.pending"), "bg-gray-100 text-gray-600"],
        matched: [t("msrpb.badge.matched"), "bg-green-100 text-green-700"],
        partial: [t("msrpb.badge.partial"), "bg-amber-100 text-amber-800"],
        none: [t("msrpb.badge.none"), "bg-gray-100 text-gray-600"],
        error: [t("msrpb.badge.error"), "bg-red-100 text-red-700"],
    }[summary.state];
    const gap = summary.gap;
    return (
        <>
            <tr className="cursor-pointer border-t border-(--line) hover:bg-(--brand-soft)/20" onClick={onToggle}>
                <td className="py-2">{open ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}</td>
                <td className="max-w-sm py-2 pe-3">
                    <span className="block truncate font-medium">{item.display.name || detail || `Row ${item.index + 2}`}</span>
                    {detail && item.display.name ? <span className="block truncate text-xs text-(--ink-soft)">{detail}</span> : null}
                </td>
                {hasOurPrice ? <td className="whitespace-nowrap py-2 pe-3 text-end">{item.ourPrice !== null ? aed.format(item.ourPrice) : "-"}</td> : null}
                <td className="whitespace-nowrap py-2 pe-3 text-end">
                    {summary.lowest ? (
                        <>
                            <span className="font-medium">{aed.format(summary.lowest.price)}</span>
                            <span className="block text-xs text-(--ink-soft)">{summary.lowest.retailer}</span>
                            <span className={`mt-0.5 inline-block rounded-full px-1.5 py-px text-[10px] font-semibold ${summary.lowest.matchScore >= 0.9 ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-800"}`}>
                                {summary.lowest.matchScore >= 0.9 ? t("msrpb.badge.matched") : t("msrpb.badge.partial")}
                            </span>
                        </>
                    ) : (
                        "-"
                    )}
                </td>
                <td className="whitespace-nowrap py-2 pe-3 text-end">{summary.median !== null ? aed.format(summary.median) : "-"}</td>
                {hasOurPrice ? (
                    <td className="whitespace-nowrap py-2 pe-3 text-end">
                        {gap === null ? (
                            "-"
                        ) : (
                            <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${gap > 0.005 ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"}`}>
                                {gap > 0.005 ? "+" : ""}
                                {aed.format(gap)} ({summary.gapPct !== null ? `${summary.gapPct > 0 ? "+" : ""}${summary.gapPct.toFixed(1)}%` : ""})
                            </span>
                        )}
                    </td>
                ) : null}
                <td className="py-2">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${badge[1]}`}>{badge[0]}</span>
                    {summary.count > 1 ? <span className="ms-2 text-xs text-(--ink-soft)">{t("rx.componentsmsrpbulktsx1213", { p1: summary.count })}</span> : null}
                </td>
            </tr>
            {open ? (
                <tr className="bg-(--chip)/50">
                    <td />
                    <td colSpan={hasOurPrice ? 6 : 4} className="py-3 pe-3">
                        {item.quotes.length > 0 ? (
                            <table className="w-full text-start text-xs">
                                <thead className="text-(--ink-soft)">
                                    <tr>
                                        <th className="py-1 pe-3 font-medium">{t("msrpb.retailer")}</th>
                                        <th className="py-1 pe-3 font-medium">{t("msrpb.listing")}</th>
                                        {item.ourPrice !== null ? <th className="py-1 pe-3 text-end font-medium">{t("msrpb.ourPrice")}</th> : null}
                                        <th className="py-1 pe-3 text-end font-medium">{t("msrpb.theirPrice")}</th>
                                        {item.ourPrice !== null ? <th className="py-1 pe-3 text-end font-medium">{t("msrpb.difference")}</th> : null}
                                        <th className="py-1 pe-3 font-medium">{t("msrpb.stock")}</th>
                                        <th className="py-1 font-medium">{t("msrpb.match")}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {[...item.quotes]
                                        .sort((a, b) => a.price - b.price)
                                        .map((quote) => (
                                            <tr key={quote.retailerUrl} className="border-t border-(--line)">
                                                <td className="py-1 pe-3 font-medium">{quote.retailer}</td>
                                                <td className="max-w-md py-1 pe-3">
                                                    <a href={quote.productUrl} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()} className="inline-flex items-center gap-1 hover:underline">
                                                        <span className="truncate">{quote.title}</span>
                                                        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                                                    </a>
                                                </td>
                                                {item.ourPrice !== null ? <td className="whitespace-nowrap py-1 pe-3 text-end font-medium">{aed.format(item.ourPrice)}</td> : null}
                                                <td className="whitespace-nowrap py-1 pe-3 text-end">
                                                    {quote.currency} {aed.format(quote.price)}
                                                </td>
                                                {item.ourPrice !== null ? (
                                                    <td className={`whitespace-nowrap py-1 pe-3 text-end ${quote.currency !== "AED" ? "" : item.ourPrice > quote.price + 0.005 ? "text-red-600" : "text-green-700"}`}>
                                                        {quote.currency !== "AED" ? "-" : `${item.ourPrice - quote.price > 0.005 ? "+" : ""}${aed.format(item.ourPrice - quote.price)}`}
                                                    </td>
                                                ) : null}
                                                <td className="py-1 pe-3">{quote.inStock === null ? "-" : quote.inStock ? t("msrpb.inStock") : t("msrpb.outOfStock")}</td>
                                                <td className="py-1">
                                                    <span className={`rounded-full px-2 py-px font-semibold ${quote.matchScore >= 0.9 ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-800"}`}>{quote.matchScore >= 0.9 ? "Exact" : "Partial"}</span>
                                                    {quote.yearMatch ? " · year ✓" : ""}
                                                    {quote.originMatch ? " · origin ✓" : ""}
                                                </td>
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        ) : (
                            <p className="text-xs text-(--ink-soft)">{summary.state === "pending" ? t("msrpb.notSearchedYet") : t("msrpb.noListing")}</p>
                        )}
                        {item.display.name ? <p className="mt-2 text-xs text-(--ink-soft)">{t("msrpb.ourProduct")} <span className="font-medium text-(--ink)">{item.display.name}</span>{item.ourPrice !== null ? ` · ${aed.format(item.ourPrice)}` : ""}</p> : null}
                        {item.errors.length > 0 ? <p className="mt-2 text-xs text-(--ink-soft)">{t("msrpb.couldNotRead", { list: item.errors.map((entry) => `${entry.retailer} (${entry.message})`).join(", ") })}</p> : null}
                        <p className="mt-2 text-xs text-(--ink-soft)">{t("msrpb.searchedWith", { what: describeSearch(item.search) || t("msrpb.nothing") })}</p>
                    </td>
                </tr>
            ) : null}
        </>
    );
}

function formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) return "";
    if (seconds < 90) return `${Math.max(1, Math.round(seconds))} sec`;
    const minutes = seconds / 60;
    if (minutes < 90) return `${Math.round(minutes)} min`;
    const hours = minutes / 60;
    return hours < 36 ? `${hours.toFixed(1)} h` : `${Math.round(hours / 24)} days`;
}
