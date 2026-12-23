import { NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminAuth, getAdminDb } from "@/lib/server/firebase-admin";
import { getUserIdFromRequest, getUserRoleFromRequest } from "@/lib/server/auth-helpers";
import { APP_HREFS } from "@/lib/app-permissions";
import { recordActivity } from "@/lib/server/activity-log";

type Role = "admin" | "purchase" | "salesperson" | "sales_manager" | "accountant" | "manager" | "store" | "customer_service" | "user";

function normalizeRole(value: string | undefined): Role {
    if (
        value === "admin" ||
        value === "purchase" ||
        value === "salesperson" ||
        value === "sales_manager" ||
        value === "accountant" ||
        value === "manager" ||
        value === "store" ||
        value === "customer_service" ||
        value === "user"
    ) {
        return value;
    }

    return "purchase";
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
    try {
        const role = await getUserRoleFromRequest(request);
        if (role !== "admin") {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const actorId = await getUserIdFromRequest(request);
        const { id } = await context.params;

        const body = (await request.json()) as {
            email?: string;
            password?: string;
            role?: string;
            enabledApps?: string[] | null;
            salesTeamId?: number | null;
            customerTags?: { all?: boolean; ids?: number[] } | null;
            allowedPricelistIds?: number[] | null;
            showAllDocuments?: boolean;
            seeAllDocuments?: boolean;
        };

        const adminAuth = getAdminAuth();
        const authUpdate: { email?: string; password?: string } = {};

        if (typeof body.email === "string" && body.email.trim()) {
            authUpdate.email = body.email.trim().toLowerCase();
        }
        if (typeof body.password === "string" && body.password.length > 0) {
            if (body.password.length < 6) {
                throw new Error("Password must be at least 6 characters.");
            }
            authUpdate.password = body.password;
        }
        if (Object.keys(authUpdate).length > 0) {
            await adminAuth.updateUser(id, authUpdate);
            // This account's own Odoo login is separate and untouched here —
            // the person manages it themselves under "Your Odoo Login" in
            // Settings.
        }

        const firestoreUpdate: Record<string, unknown> = {
            updatedAt: Timestamp.now(),
            updatedBy: actorId,
        };

        if (authUpdate.email) {
            firestoreUpdate.email = authUpdate.email;
        }
        if (typeof body.role === "string") {
            firestoreUpdate.role = normalizeRole(body.role);
        }
        if (body.enabledApps === null) {
            // Explicit null clears the override, reverting the user to
            // their role's default app set.
            firestoreUpdate.enabledApps = FieldValue.delete();
        } else if (Array.isArray(body.enabledApps)) {
            firestoreUpdate.enabledApps = body.enabledApps.filter(
                (href): href is string => typeof href === "string" && APP_HREFS.includes(href)
            );
        }

        if (body.salesTeamId === null) {
            firestoreUpdate.salesTeamId = FieldValue.delete();
        } else if (typeof body.salesTeamId === "number" && Number.isFinite(body.salesTeamId) && body.salesTeamId > 0) {
            firestoreUpdate.salesTeamId = body.salesTeamId;
        }

        if (body.customerTags === null) {
            firestoreUpdate.customerTagsAll = FieldValue.delete();
            firestoreUpdate.customerTagIds = FieldValue.delete();
        } else if (body.customerTags && typeof body.customerTags === "object") {
            const ids = Array.isArray(body.customerTags.ids)
                ? body.customerTags.ids.map(Number).filter((value) => Number.isFinite(value) && value > 0)
                : [];
            firestoreUpdate.customerTagsAll = body.customerTags.all === true;
            firestoreUpdate.customerTagIds = body.customerTags.all === true ? [] : ids;
        }

        if (body.allowedPricelistIds === null) {
            firestoreUpdate.allowedPricelistIds = FieldValue.delete();
        } else if (Array.isArray(body.allowedPricelistIds)) {
            const ids = body.allowedPricelistIds.map(Number).filter((value) => Number.isFinite(value) && value > 0);
            firestoreUpdate.allowedPricelistIds = ids.length > 0 ? ids : FieldValue.delete();
        }

        if (typeof body.showAllDocuments === "boolean") {
            firestoreUpdate.showAllDocuments = body.showAllDocuments;
        }
        if (typeof body.seeAllDocuments === "boolean") {
            firestoreUpdate.seeAllDocuments = body.seeAllDocuments;
        }

        await getAdminDb().collection("users").doc(id).set(firestoreUpdate, { merge: true });

        const changed = [
            body.email !== undefined && "email",
            body.password !== undefined && body.password !== "" && "password",
            body.role !== undefined && `role → ${body.role}`,
            body.enabledApps !== undefined && "app permissions",
            body.salesTeamId !== undefined && "sales team",
            body.customerTags !== undefined && "customer tags",
            body.allowedPricelistIds !== undefined && "allowed pricelists",
            body.seeAllDocuments !== undefined && `documents → ${body.seeAllDocuments ? "every salesperson (assigned or not)" : "own scope"}`,
            body.showAllDocuments !== undefined && `documents → ${body.showAllDocuments ? "all customers" : "assigned only"}`,
        ].filter(Boolean);

        const updatedDoc = await getAdminDb().collection("users").doc(id).get();
        await recordActivity(actorId, request, {
            action: "Changed a user",
            category: "settings",
            target: String(updatedDoc.data()?.email ?? id),
            detail: changed.join(", "),
        });
        const data = updatedDoc.data() as
            | { email?: string; role?: string; createdAt?: Timestamp; enabledApps?: string[]; salesTeamId?: number; customerTagsAll?: boolean; customerTagIds?: number[]; allowedPricelistIds?: number[]; showAllDocuments?: boolean; seeAllDocuments?: boolean }
            | undefined;

        return NextResponse.json({
            user: {
                id,
                email: String(data?.email ?? ""),
                role: normalizeRole(data?.role),
                createdAt: data?.createdAt instanceof Timestamp ? data.createdAt.toDate().toISOString() : null,
                enabledApps: Array.isArray(data?.enabledApps) ? data.enabledApps : null,
                salesTeamId: typeof data?.salesTeamId === "number" ? data.salesTeamId : null,
                customerTags: data?.customerTagsAll
                    ? { all: true, ids: [] as number[] }
                    : Array.isArray(data?.customerTagIds) && data.customerTagIds.length > 0
                      ? { all: false, ids: data.customerTagIds }
                      : null,
                allowedPricelistIds: Array.isArray(data?.allowedPricelistIds) && data.allowedPricelistIds.length > 0 ? data.allowedPricelistIds : null,
                showAllDocuments: data?.showAllDocuments === true,
                seeAllDocuments: data?.seeAllDocuments === true,
            },
        });
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to update user" },
            { status: 400 }
        );
    }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
    try {
        const role = await getUserRoleFromRequest(request);
        if (role !== "admin") {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const actorId = await getUserIdFromRequest(request);
        const { id } = await context.params;

        if (id === actorId) {
            throw new Error("You cannot delete your own account.");
        }

        const deletedEmail = String((await getAdminDb().collection("users").doc(id).get()).data()?.email ?? id);
        await getAdminAuth().deleteUser(id);
        await getAdminDb().collection("users").doc(id).delete();
        await recordActivity(actorId, request, { action: "Deleted a user", category: "settings", target: deletedEmail });

        return NextResponse.json({ success: true });
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to delete user" },
            { status: 400 }
        );
    }
}
