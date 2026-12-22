import { getAdminDb } from "@/lib/server/firebase-admin";
import { getUserIdFromRequest } from "@/lib/server/auth-helpers";

const APP = "/payment-tracking";

/** What we owe vendors is for the people who run the money: admins, managers, accountants — or anyone given the app. */
export async function assertPaymentTrackingAccess(request: Request): Promise<{ userId: string; canEdit: boolean }> {
    const userId = await getUserIdFromRequest(request);
    const profile = (await getAdminDb().collection("users").doc(userId).get()).data();
    const role = String(profile?.role ?? "user").toLowerCase();
    const enabled = Array.isArray(profile?.enabledApps) ? (profile.enabledApps as string[]) : null;
    const allowed = enabled ? enabled.includes(APP) : role === "admin" || role === "manager" || role === "accountant";
    if (!allowed) throw new Error("Payment Tracking is not enabled for your account.");
    return { userId, canEdit: role === "admin" || role === "manager" || role === "accountant" };
}
