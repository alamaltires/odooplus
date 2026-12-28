import { NextResponse } from "next/server";
import { getAdminAuth, getAdminDb } from "@/lib/server/firebase-admin";
import { isLocale } from "@/lib/i18n/config";

/** Saves the signed-in user's own language on their profile. Clients cannot write `users/*` directly. */
export async function PUT(request: Request) {
    try {
        const authHeader = request.headers.get("Authorization");
        if (!authHeader?.startsWith("Bearer ")) {
            return NextResponse.json({ error: "Missing or invalid Authorization header" }, { status: 401 });
        }
        const decoded = await getAdminAuth().verifyIdToken(authHeader.slice(7));

        const body = (await request.json()) as { language?: unknown };
        if (!isLocale(body.language)) {
            return NextResponse.json({ error: "Unsupported language." }, { status: 400 });
        }

        // An admin viewing the app as someone else changes only their own browser, never that person's profile.
        if (typeof decoded.impersonatedBy === "string") {
            return NextResponse.json({ language: body.language, saved: false });
        }

        await getAdminDb().collection("users").doc(decoded.uid).set({ language: body.language }, { merge: true });
        return NextResponse.json({ language: body.language, saved: true });
    } catch (error) {
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to save language" },
            { status: 400 }
        );
    }
}
