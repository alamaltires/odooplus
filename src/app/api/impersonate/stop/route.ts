import { NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/server/firebase-admin";
import { recordActivity } from "@/lib/server/activity-log";

/**
 * Ends impersonation: the caller's (signed, server-verified) ID token carries `impersonatedBy`;
 * if that account is still an admin, hand back a custom token to sign back in as them.
 */
export async function POST(request: Request) {
    try {
        const authHeader = request.headers.get("Authorization");
        if (!authHeader?.startsWith("Bearer ")) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        const decoded = await getAdminAuth().verifyIdToken(authHeader.slice(7));
        const adminId = typeof decoded.impersonatedBy === "string" ? decoded.impersonatedBy : null;
        if (!adminId) {
            throw new Error("Not impersonating anyone.");
        }

        const adminDoc = await getAdminDb().collection("users").doc(adminId).get();
        if (String(adminDoc.data()?.role ?? "").toLowerCase() !== "admin") {
            throw new Error("The original admin account is no longer an admin.");
        }

        await recordActivity(decoded.uid, request, { action: "Returned to admin account", category: "account" });
        const token = await getAdminAuth().createCustomToken(adminId);
        return NextResponse.json({ token });
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to return to admin" },
            { status: 400 }
        );
    }
}
