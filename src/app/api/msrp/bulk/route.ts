import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/server/firebase-admin";
import { getUserIdFromRequest, getUserRoleFromRequest } from "@/lib/server/auth-helpers";
import { normalizeRetailerUrl } from "@/lib/market-price";
import { MAX_BULK_ITEMS, type BulkItem, type BulkJob, type BulkJobStatus, type BulkSpeed } from "@/lib/msrp-bulk";

// Bulk MSRP jobs. The crawl itself runs in the user's browser (through the helper extension, so protected shops
// work); this route only stores the job and its rows so a long crawl survives a reload and can be resumed.
// Each job is a document, its rows are documents in an `items` subcollection (a few KB each).
const JOBS = "msrp-bulk-jobs";
const STATUSES: BulkJobStatus[] = ["ready", "running", "paused", "done", "cancelled"];
const SPEEDS: BulkSpeed[] = ["gentle", "normal", "fast"];
const MAX_JOBS_LISTED = 40;

type Body = Record<string, unknown>;

const clean = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T; // Firestore rejects undefined fields

function itemId(index: number) {
    return String(index).padStart(6, "0");
}

async function loadJob(jobId: unknown, userId: string, isAdmin: boolean) {
    if (typeof jobId !== "string" || !jobId) throw new Error("A job id is required.");
    const ref = getAdminDb().collection(JOBS).doc(jobId);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw new Error("That bulk search no longer exists.");
    const job = snapshot.data() as BulkJob;
    if (job.createdBy !== userId && !isAdmin) throw new Error("That bulk search belongs to someone else.");
    return { ref, job: { ...job, id: snapshot.id } };
}

async function deleteItems(jobId: string) {
    const db = getAdminDb();
    for (;;) {
        const page = await db.collection(JOBS).doc(jobId).collection("items").limit(400).get();
        if (page.empty) return;
        const batch = db.batch();
        page.docs.forEach((doc) => batch.delete(doc.ref));
        await batch.commit();
    }
}

export async function POST(request: Request) {
    try {
        const userId = await getUserIdFromRequest(request);
        const isAdmin = (await getUserRoleFromRequest(request)) === "admin";
        const body = (await request.json()) as Body;
        const db = getAdminDb();
        const now = new Date().toISOString();

        switch (body.action) {
            case "list": {
                const snapshot = await db.collection(JOBS).orderBy("createdAt", "desc").limit(200).get();
                const jobs = snapshot.docs
                    .map((doc) => ({ ...(doc.data() as BulkJob), id: doc.id }))
                    .filter((job) => isAdmin || job.createdBy === userId)
                    .slice(0, MAX_JOBS_LISTED);
                return NextResponse.json({ jobs });
            }

            case "create": {
                const total = Number(body.total);
                if (!Number.isFinite(total) || total < 1) throw new Error("There are no rows to search.");
                if (total > MAX_BULK_ITEMS) throw new Error(`At most ${MAX_BULK_ITEMS.toLocaleString("en-US")} rows can be searched at once.`);
                const retailers = (Array.isArray(body.retailers) ? body.retailers : []).map((url) => normalizeRetailerUrl(String(url))).slice(0, 30);
                if (retailers.length === 0) throw new Error("Choose at least one retailer.");
                const job: Omit<BulkJob, "id"> = {
                    name: String(body.name ?? "").trim().slice(0, 120) || `Bulk search ${now.slice(0, 10)}`,
                    status: "ready",
                    createdAt: now,
                    updatedAt: now,
                    createdBy: userId,
                    total,
                    done: 0,
                    groups: Math.max(1, Number(body.groups) || total),
                    groupsDone: 0,
                    retailers,
                    speed: SPEEDS.includes(body.speed as BulkSpeed) ? (body.speed as BulkSpeed) : "normal",
                    source: body.source === "filter" ? "filter" : "excel",
                    sourceLabel: String(body.sourceLabel ?? "").slice(0, 200),
                    pricelistName: String(body.pricelistName ?? "").slice(0, 120),
                    searchColumns: (Array.isArray(body.searchColumns) ? body.searchColumns : []).map((column) => String(column).slice(0, 80)).slice(0, 40),
                };
                const ref = await db.collection(JOBS).add(clean(job));
                return NextResponse.json({ job: { ...job, id: ref.id } });
            }

            case "addItems": {
                const { ref } = await loadJob(body.jobId, userId, isAdmin);
                const items = (Array.isArray(body.items) ? body.items : []) as BulkItem[];
                if (items.length > 500) throw new Error("Too many rows in one request.");
                const batch = db.batch();
                for (const item of items) {
                    if (!Number.isInteger(item.index) || item.index < 0 || item.index >= MAX_BULK_ITEMS) throw new Error("Invalid row.");
                    batch.set(ref.collection("items").doc(itemId(item.index)), clean(item));
                }
                await batch.commit();
                return NextResponse.json({ ok: true });
            }

            case "items": {
                const { ref } = await loadJob(body.jobId, userId, isAdmin);
                const after = Number.isInteger(body.after) ? Number(body.after) : -1;
                const limit = Math.min(1000, Math.max(1, Number(body.limit) || 500));
                const page = await ref.collection("items").orderBy("index").startAfter(after).limit(limit).get();
                const items = page.docs.map((doc) => doc.data() as BulkItem);
                return NextResponse.json({ items, next: items.length === limit ? items[items.length - 1].index : null });
            }

            case "save": {
                const { ref } = await loadJob(body.jobId, userId, isAdmin);
                const updates = (Array.isArray(body.updates) ? body.updates : []) as Array<Pick<BulkItem, "index" | "status" | "quotes" | "errors" | "checkedAt">>;
                for (let start = 0; start < updates.length; start += 400) {
                    const batch = db.batch();
                    for (const update of updates.slice(start, start + 400)) {
                        batch.set(
                            ref.collection("items").doc(itemId(update.index)),
                            clean({ status: update.status, quotes: update.quotes ?? [], errors: update.errors ?? [], checkedAt: update.checkedAt ?? now }),
                            { merge: true }
                        );
                    }
                    await batch.commit();
                }
                const patch: Record<string, unknown> = { updatedAt: now };
                if (Number.isFinite(Number(body.done))) patch.done = Math.max(0, Math.min(MAX_BULK_ITEMS, Number(body.done)));
                if (Number.isFinite(Number(body.groupsDone))) patch.groupsDone = Math.max(0, Number(body.groupsDone));
                await ref.set(patch, { merge: true });
                return NextResponse.json({ ok: true });
            }

            case "status": {
                const { ref, job } = await loadJob(body.jobId, userId, isAdmin);
                if (!STATUSES.includes(body.status as BulkJobStatus)) throw new Error("Unknown status.");
                const status = body.status as BulkJobStatus;
                const patch: Record<string, unknown> = { status, updatedAt: now };
                if (status === "running" && !job.startedAt) patch.startedAt = now;
                if (status === "done" || status === "cancelled") patch.finishedAt = now;
                if (status === "running") patch.finishedAt = null;
                if (body.speed && SPEEDS.includes(body.speed as BulkSpeed)) patch.speed = body.speed;
                await ref.set(patch, { merge: true });
                return NextResponse.json({ ok: true });
            }

            case "rename": {
                const { ref } = await loadJob(body.jobId, userId, isAdmin);
                await ref.set({ name: String(body.name ?? "").trim().slice(0, 120) || "Bulk search", updatedAt: now }, { merge: true });
                return NextResponse.json({ ok: true });
            }

            case "delete": {
                const { ref, job } = await loadJob(body.jobId, userId, isAdmin);
                await deleteItems(job.id);
                await ref.delete();
                return NextResponse.json({ ok: true });
            }

            default:
                throw new Error("Nothing to do.");
        }
    } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Bulk search request failed" }, { status: 400 });
    }
}
