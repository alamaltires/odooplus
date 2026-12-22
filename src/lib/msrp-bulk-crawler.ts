import { addMsrpBulkItems, getMsrpBulkItems, saveMsrpBulkProgress, setMsrpBulkStatus } from "@/lib/client-odoo";
import { createMarketSession } from "@/lib/market-price";
import { fetchViaExtension, getExtensionState, pauseViaExtension } from "@/lib/msrp-extension";
import { isSearchable, summarizeItem, toMarketProduct, type BulkItem, type BulkJob, type BulkSpeed } from "@/lib/msrp-bulk";

// The background crawler for bulk searches.
//
// It lives at module level on purpose: a Next.js page change keeps the JavaScript running, so a crawl keeps going
// while the user opens other pages of the app. Only closing/reloading the tab stops it — and because every finished
// row is saved on the server, opening the page again picks the job up exactly where it stopped.
//
// Rows that would be searched identically (same size / brand / pattern ...) are crawled once and share the result.

const SPEEDS: Record<BulkSpeed, { workers: number; gapMs: number; perHost: number }> = {
    gentle: { workers: 1, gapMs: 2500, perHost: 1 },
    normal: { workers: 2, gapMs: 1000, perHost: 2 },
    fast: { workers: 4, gapMs: 250, perHost: 3 },
};

const FLUSH_EVERY_ROWS = 20;
const FLUSH_EVERY_MS = 8000;
// If this many searches in a row could not read a single shop, something is wrong (offline, extension off) — stop instead of burning through the list.
const STOP_AFTER_ALL_FAILED = 6;

export type CrawlerState = {
    job: BulkJob | null;
    items: BulkItem[];
    loading: boolean;
    loadedRows: number;
    running: boolean;
    pausing: boolean;
    message: string | null;
    activeHosts: string[];
    /** Rows finished during this run, and when it started — for the speed / time-left estimate. */
    runDone: number;
    runStartedAt: number | null;
    saveError: boolean;
};

const initial: CrawlerState = {
    job: null,
    items: [],
    loading: false,
    loadedRows: 0,
    running: false,
    pausing: false,
    message: null,
    activeHosts: [],
    runDone: 0,
    runStartedAt: null,
    saveError: false,
};

let state: CrawlerState = initial;
const listeners = new Set<() => void>();
let runToken = 0;
let emitQueued = false;

function emit(patch: Partial<CrawlerState>) {
    state = { ...state, ...patch };
    // Progress changes many times a second; the page only needs to repaint about 4 times a second.
    if (emitQueued) return;
    emitQueued = true;
    // Big lists cost more to repaint, so they repaint less often.
    setTimeout(() => {
        emitQueued = false;
        listeners.forEach((listener) => listener());
    }, state.items.length > 3000 ? 1000 : 250);
}

function emitNow(patch: Partial<CrawlerState>) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
}

export const crawler = {
    subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
        };
    },
    getState: () => state,
    getServerState: () => initial,

    /** Loads a saved job and its rows so they can be looked at (does not start crawling). */
    async open(job: BulkJob) {
        if (state.running && state.job?.id !== job.id) {
            emitNow({ message: "Another bulk search is still running. Pause it first." });
            return;
        }
        if (state.job?.id === job.id && state.items.length > 0) {
            emitNow({ job: { ...state.job, ...job, done: Math.max(state.job.done, job.done) } });
            return;
        }
        emitNow({ ...initial, job, loading: true, message: null });
        try {
            const items = await getMsrpBulkItems(job.id, (loaded) => emit({ loadedRows: loaded }));
            if (state.job?.id !== job.id) return;
            emitNow({ items, loading: false, loadedRows: items.length });
        } catch (error) {
            emitNow({ loading: false, message: error instanceof Error ? error.message : "Could not load the rows." });
        }
    },

    close() {
        if (state.running) return;
        emitNow({ ...initial });
    },

    /** Uploads the rows of a brand-new job, then opens it. */
    async seed(job: BulkJob, items: BulkItem[], onProgress?: (uploaded: number) => void) {
        for (let start = 0; start < items.length; start += 250) {
            await addMsrpBulkItems(job.id, items.slice(start, start + 250));
            onProgress?.(Math.min(items.length, start + 250));
        }
        emitNow({ ...initial, job, items, loadedRows: items.length });
    },

    async start(speed?: BulkSpeed) {
        const job = state.job;
        if (!job || state.running || state.loading) return;

        const extension = await getExtensionState();
        if (extension !== "ready") {
            emitNow({
                message:
                    extension === "missing"
                        ? "The MSRP Finder Helper extension was not found. Install it first (see the Price check tab)."
                        : "The extension is installed but this site is not allowed yet. Click the extension icon and press 'Allow this site'.",
            });
            return;
        }

        const chosenSpeed = speed ?? job.speed;
        const token = ++runToken;
        emitNow({ running: true, pausing: false, message: null, runDone: 0, runStartedAt: Date.now(), saveError: false, job: { ...job, status: "running", speed: chosenSpeed } });
        void setMsrpBulkStatus(job.id, "running", chosenSpeed).catch(() => undefined);
        void run(token);
    },

    /** Stops after the searches in progress finish; everything done so far is saved. */
    pause() {
        if (!state.running) return;
        emitNow({ pausing: true });
        runToken += 1; // the loop notices on its next step and saves + stops
    },

    /** Puts rows that no shop could be read for back in the queue (e.g. after a network problem). */
    async retryFailed() {
        const job = state.job;
        if (!job || state.running) return;
        const count = job.retailers.length;
        const items = state.items.map((item) => (item.status === "done" && summarizeItem(item, count).state === "error" ? { ...item, status: "pending" as const, quotes: [], errors: [] } : item));
        const changed = items.filter((item, index) => item !== state.items[index]);
        if (changed.length === 0) return;
        emitNow({ items, job: { ...job, done: items.filter((item) => item.status === "done").length } });
        await saveMsrpBulkProgress(job.id, changed.map((item) => ({ index: item.index, status: "pending", quotes: [], errors: [] })), {
            done: items.filter((item) => item.status === "done").length,
            groupsDone: countGroupsDone(items),
        }).catch(() => undefined);
    },

    /** Searches again from scratch (every row back to pending). */
    async restartAll() {
        const job = state.job;
        if (!job || state.running) return;
        const items = state.items.map((item) => ({ ...item, status: "pending" as const, quotes: [], errors: [], checkedAt: undefined }));
        emitNow({ items, job: { ...job, done: 0, groupsDone: 0 } });
        for (let start = 0; start < items.length; start += 400) {
            await saveMsrpBulkProgress(job.id, items.slice(start, start + 400).map((item) => ({ index: item.index, status: "pending", quotes: [], errors: [] })), { done: 0, groupsDone: 0 }).catch(() => undefined);
        }
    },

    setSpeed(speed: BulkSpeed) {
        if (!state.job) return;
        emitNow({ job: { ...state.job, speed } });
        void setMsrpBulkStatus(state.job.id, state.job.status, speed).catch(() => undefined);
    },

    dismissMessage() {
        emitNow({ message: null });
    },
};

function countGroupsDone(items: BulkItem[]) {
    const groups = new Map<string, boolean>();
    for (const item of items) groups.set(item.groupKey, (groups.get(item.groupKey) ?? true) && item.status === "done");
    let done = 0;
    groups.forEach((value) => {
        if (value) done += 1;
    });
    return done;
}

async function run(token: number) {
    const job = state.job;
    if (!job) return;
    const jobId = job.id;
    const speed = SPEEDS[state.job?.speed ?? "normal"];

    // One crawl per distinct search; every row of the group receives the result.
    const queue = new Map<string, number[]>();
    state.items.forEach((item, position) => {
        if (item.status === "done") return;
        const list = queue.get(item.groupKey) ?? [];
        list.push(position);
        queue.set(item.groupKey, list);
    });
    const groups = Array.from(queue.values());

    const session = createMarketSession(
        async (url, accept) => {
            const host = hostOf(url);
            emit({ activeHosts: [...state.activeHosts, host] });
            try {
                return await fetchViaExtension(url, accept);
            } finally {
                const index = state.activeHosts.indexOf(host);
                emit({ activeHosts: index === -1 ? state.activeHosts : state.activeHosts.filter((_, i) => i !== index) });
            }
        },
        { perHost: speed.perHost }
    );

    let unsaved: Array<Pick<BulkItem, "index" | "status" | "quotes" | "errors" | "checkedAt">> = [];
    let lastFlush = Date.now();
    let allFailedInARow = 0;
    let nextGroup = 0;
    let stoppedBecause: string | null = null;
    // Counted as we go: re-counting 20,000 rows after every search made long runs slower and slower.
    let doneRows = state.items.reduce((count, item) => count + (item.status === "done" ? 1 : 0), 0);
    let doneGroups = countGroupsDone(state.items);

    const flush = async () => {
        if (unsaved.length === 0) return;
        const batch = unsaved;
        unsaved = [];
        lastFlush = Date.now();
        try {
            await saveMsrpBulkProgress(jobId, batch, { done: doneRows, groupsDone: doneGroups });
            if (state.saveError) emit({ saveError: false });
        } catch {
            unsaved = [...batch, ...unsaved]; // keep them and try again with the next flush
            emit({ saveError: true });
        }
    };

    const worker = async () => {
        while (token === runToken && stoppedBecause === null) {
            const groupIndex = nextGroup;
            nextGroup += 1;
            if (groupIndex >= groups.length) return;
            const positions = groups[groupIndex];
            const first = state.items[positions[0]];

            let quotes: BulkItem["quotes"] = [];
            let errors: BulkItem["errors"] = [];
            if (isSearchable(first.search)) {
                try {
                    ({ quotes, errors } = await session.check(toMarketProduct(first), job.retailers));
                } catch (error) {
                    errors = [{ retailer: "all", message: error instanceof Error ? error.message : "Search failed" }];
                }
            }
            if (token !== runToken && quotes.length === 0 && errors.length > 0) {
                // Stopped while this one was failing: leave it for the next run instead of recording a failure.
                return;
            }

            const checkedAt = new Date().toISOString();
            const allFailed = errors.length >= job.retailers.length && quotes.length === 0;
            allFailedInARow = allFailed ? allFailedInARow + 1 : 0;
            if (allFailedInARow >= STOP_AFTER_ALL_FAILED) {
                stoppedBecause = `None of the retailers could be read for ${STOP_AFTER_ALL_FAILED} searches in a row (${errors[0]?.message ?? "no connection"}). Paused — fix the problem, then press Resume.`;
            }

            const updated = state.items.slice();
            for (const position of positions) {
                const item = { ...updated[position], status: "done" as const, quotes, errors, checkedAt };
                updated[position] = item;
                unsaved.push({ index: item.index, status: "done", quotes, errors, checkedAt });
            }
            doneRows += positions.length;
            doneGroups += 1;
            emit({
                items: updated,
                runDone: state.runDone + positions.length,
                job: state.job ? { ...state.job, done: doneRows, groupsDone: doneGroups } : state.job,
            });

            if (unsaved.length >= FLUSH_EVERY_ROWS || Date.now() - lastFlush > FLUSH_EVERY_MS) await flush();
            if (token === runToken && stoppedBecause === null) await pauseViaExtension(speed.gapMs);
        }
    };

    try {
        await Promise.all(Array.from({ length: Math.min(speed.workers, Math.max(1, groups.length)) }, () => worker()));
    } catch (error) {
        stoppedBecause = error instanceof Error ? error.message : "The bulk search stopped unexpectedly.";
    }

    // Anything still unsaved goes out now (a few tries, the network may just have blinked).
    for (let attempt = 0; attempt < 3 && unsaved.length > 0; attempt += 1) {
        await flush();
        if (unsaved.length > 0) await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    const finished = stoppedBecause === null && state.items.every((item) => item.status === "done");
    const status = finished ? "done" : "paused";
    await setMsrpBulkStatus(jobId, status).catch(() => undefined);
    emitNow({
        running: false,
        pausing: false,
        activeHosts: [],
        message: stoppedBecause,
        job: state.job ? { ...state.job, status, finishedAt: finished ? new Date().toISOString() : state.job.finishedAt } : state.job,
    });
}

function hostOf(url: string) {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}
