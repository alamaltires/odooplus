import { NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/server/firebase-admin";
import { getUserIdFromRequest, getUserRoleFromRequest } from "@/lib/server/auth-helpers";
import { recordActivity } from "@/lib/server/activity-log";

/** Admin-only "log in as": returns a Firebase custom token for the target user, tagged with `impersonatedBy`. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
    try {
        if ((await getUserRoleFromRequest(request)) !== "admin") {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const actorId = await getUserIdFromRequest(request);
        const { id } = await context.params;

        if (id === actorId) {
            throw new Error("You are already signed in as this user.");
        }

        // Nested impersonation would hide who the real actor is.
        const authHeader = request.headers.get("Authorization") ?? "";
        const decoded = await getAdminAuth().verifyIdToken(authHeader.slice(7));
        if (decoded.impersonatedBy) {
            throw new Error("Return to your admin account before switching to another user.");
        }

        const targetDoc = await getAdminDb().collection("users").doc(id).get();
        if (!targetDoc.exists) {
            throw new Error("User not found.");
        }
        if (String(targetDoc.data()?.role ?? "").toLowerCase() === "admin") {
            throw new Error("You cannot log in as another admin.");
        }

        const token = await getAdminAuth().createCustomToken(id, { impersonatedBy: actorId });
        await recordActivity(actorId, request, {
            action: "Logged in as a user",
            category: "account",
            target: String(targetDoc.data()?.email ?? id),
        });

        return NextResponse.json({ token });
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to log in as user" },
            { status: 400 }
        );
    }
}
