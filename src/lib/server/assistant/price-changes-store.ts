import { getAdminDb } from "@/lib/server/firebase-admin";

/**
 * Price changes asked for through the assistant. They are only ever HELD here for approval:
 * approving one records the decision, it does not write to Odoo.
 */
const COLLECTION = "price-change-requests";

export type PriceChangeStatus = "pending" | "approved" | "rejected";

export type PriceChangeRequest = {
    id: string;
    createdAt: string;
    requestedByUserId: string;
    requestedByEmail: string;
    productId: number;
    productName: string;
    sku: string;
    pricelistName: string;
    currency: string;
    currentPrice: number | null;
    newPrice: number;
    reason: string;
    status: PriceChangeStatus;
    decidedByEmail: string;
    decidedAt: string;
    decisionNote: string;
};

function text(value: unknown, max: number) {
    return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function toRequest(id: string, data: FirebaseFirestore.DocumentData): PriceChangeRequest {
    return {
        id,
        createdAt: String(data.createdAt ?? ""),
        requestedByUserId: String(data.requestedByUserId ?? ""),
        requestedByEmail: String(data.requestedByEmail ?? ""),
        productId: Number(data.productId ?? 0),
        productName: String(data.productName ?? ""),
        sku: String(data.sku ?? ""),
        pricelistName: String(data.pricelistName ?? ""),
        currency: String(data.currency ?? ""),
        currentPrice: typeof data.currentPrice === "number" ? data.currentPrice : null,
        newPrice: Number(data.newPrice ?? 0),
        reason: String(data.reason ?? ""),
        status: (["approved", "rejected"].includes(data.status) ? data.status : "pending") as PriceChangeStatus,
        decidedByEmail: String(data.decidedByEmail ?? ""),
        decidedAt: String(data.decidedAt ?? ""),
        decisionNote: String(data.decisionNote ?? ""),
    };
}

export async function createPriceChangeRequest(input: {
    requestedByUserId: string;
    requestedByEmail: string;
    productId: number;
    productName: string;
    sku?: string;
    pricelistName?: string;
    currency?: string;
    currentPrice?: number | null;
    newPrice: number;
    reason?: string;
}): Promise<PriceChangeRequest> {
    if (!Number.isInteger(input.productId) || input.productId <= 0) throw new Error("A valid product is required.");
    if (!Number.isFinite(input.newPrice) || input.newPrice <= 0) throw new Error("The new price must be a positive number.");
    const record = {
        createdAt: new Date().toISOString(),
        requestedByUserId: input.requestedByUserId,
        requestedByEmail: input.requestedByEmail,
        productId: input.productId,
        productName: text(input.productName, 200),
        sku: text(input.sku, 80),
        pricelistName: text(input.pricelistName, 120),
        currency: text(input.currency, 8),
        currentPrice: typeof input.currentPrice === "number" && Number.isFinite(input.currentPrice) ? input.currentPrice : null,
        newPrice: Math.round(input.newPrice * 100) / 100,
        reason: text(input.reason, 300),
        status: "pending",
        decidedByEmail: "",
        decidedAt: "",
        decisionNote: "",
        source: "assistant",
    };
    const ref = await getAdminDb().collection(COLLECTION).add(record);
    return toRequest(ref.id, record);
}

export async function listPriceChangeRequests(limit = 100): Promise<PriceChangeRequest[]> {
    const snapshot = await getAdminDb().collection(COLLECTION).orderBy("createdAt", "desc").limit(limit).get();
    return snapshot.docs.map((doc) => toRequest(doc.id, doc.data()));
}

export async function decidePriceChangeRequest(input: {
    id: string;
    decision: "approved" | "rejected";
    decidedByEmail: string;
    note?: string;
}): Promise<PriceChangeRequest> {
    const ref = getAdminDb().collection(COLLECTION).doc(input.id);
    return getAdminDb().runTransaction(async (tx) => {
        const snapshot = await tx.get(ref);
        if (!snapshot.exists) throw new Error("Price change request not found.");
        if (snapshot.data()?.status !== "pending") throw new Error("This request was already decided.");
        const update = {
            status: input.decision,
            decidedByEmail: input.decidedByEmail,
            decidedAt: new Date().toISOString(),
            decisionNote: text(input.note, 300),
        };
        tx.update(ref, update);
        return toRequest(ref.id, { ...snapshot.data(), ...update });
    });
}
