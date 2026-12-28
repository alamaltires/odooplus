"use client";

import { logActivity } from "@/lib/client-activity";
import {
    createContext,
    useContext,
    useEffect,
    useMemo,
    useState,
    type ReactNode,
} from "react";
import {
    onAuthStateChanged,
    signOut,
    User,
    signInWithEmailAndPassword,
    signInWithCustomToken,
    createUserWithEmailAndPassword,
} from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth } from "@/lib/firebase";
import { installSandboxFetch, isSandboxMode, setSandboxMode } from "@/lib/sandbox-mode";

installSandboxFetch();
import { db } from "@/lib/firebase";
import { tg } from "@/lib/i18n/provider";

export type UserRole = "admin" | "purchase" | "salesperson" | "sales_manager" | "accountant" | "manager" | "store" | "customer_service" | "user";

type AuthContextValue = {
    user: User | null;
    role: UserRole;
    /**
     * Per-user override of which sidebar apps are visible, set via the
     * permissions modal in Settings. `null` means no override is
     * configured — the role's own default set applies (see
     * `defaultAppHrefsForRole` in `@/lib/app-permissions`).
     */
    enabledApps: string[] | null;
    /** Language saved on the user's profile (`en` or `ar`), or `null` when they never chose one. */
    profileLanguage: string | null;
    loading: boolean;
    /** Non-null while an admin is "logged in as" this user. */
    impersonatedBy: string | null;
    /** Admin only: switch this browser session to the given user. */
    impersonate: (userId: string) => Promise<void>;
    /** End impersonation and sign back in as the admin. */
    stopImpersonating: () => Promise<void>;
    login: (email: string, password: string) => Promise<void>;
    register: (email: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [role, setRole] = useState<UserRole>("user");
    const [enabledApps, setEnabledApps] = useState<string[] | null>(null);
    const [profileLanguage, setProfileLanguage] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [impersonatedBy, setImpersonatedBy] = useState<string | null>(null);

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
            setLoading(true);
            setUser(nextUser);

            let isImpersonating = false;
            try {
                const tokenResult = nextUser ? await nextUser.getIdTokenResult() : null;
                isImpersonating = typeof tokenResult?.claims.impersonatedBy === "string";
                setImpersonatedBy(isImpersonating ? "admin" : null);
            } catch {
                setImpersonatedBy(null);
            }

            if (!nextUser) {
                setRole("user");
                setEnabledApps(null);
                setProfileLanguage(null);
                setLoading(false);
                return;
            }

            try {
                const snapshot = await getDoc(doc(db, "users", nextUser.uid));
                const nextRole = String(snapshot.data()?.role ?? "user").toLowerCase();

                if (
                    nextRole === "admin" ||
                    nextRole === "purchase" ||
                    nextRole === "salesperson" ||
                    nextRole === "sales_manager" ||
                    nextRole === "accountant" ||
                    nextRole === "manager" ||
                    nextRole === "store" ||
                    nextRole === "customer_service"
                ) {
                    setRole(nextRole);
                } else {
                    setRole("user");
                }

                // Sandbox is admin-only: a stale switch left in this browser must not break another account.
                if (isSandboxMode() && nextRole !== "admin" && !isImpersonating) {
                    setSandboxMode(false);
                }

                const rawEnabledApps = snapshot.data()?.enabledApps;
                setEnabledApps(
                    Array.isArray(rawEnabledApps) ? rawEnabledApps.filter((item): item is string => typeof item === "string") : null
                );
                const rawLanguage = snapshot.data()?.language;
                setProfileLanguage(typeof rawLanguage === "string" ? rawLanguage : null);
            } catch {
                setRole("user");
                setEnabledApps(null);
            } finally {
                setLoading(false);
            }
        });

        return unsubscribe;
    }, []);

    const value = useMemo<AuthContextValue>(
        () => ({
            user,
            role,
            enabledApps,
            profileLanguage,
            loading,
            impersonatedBy,
            impersonate: async (userId) => {
                const current = auth.currentUser;
                if (!current) throw new Error(tg("auth.notSignedIn"));
                const response = await fetch(`/api/users/${userId}/impersonate`, {
                    method: "POST",
                    headers: { Authorization: `Bearer ${await current.getIdToken()}` },
                });
                const result = (await response.json()) as { token?: string; error?: string };
                if (!response.ok || !result.token) throw new Error(result.error ?? tg("auth.loginAsFailed"));
                await signInWithCustomToken(auth, result.token);
            },
            stopImpersonating: async () => {
                const current = auth.currentUser;
                if (!current) throw new Error(tg("auth.notSignedIn"));
                const response = await fetch("/api/impersonate/stop", {
                    method: "POST",
                    headers: { Authorization: `Bearer ${await current.getIdToken()}` },
                });
                const result = (await response.json()) as { token?: string; error?: string };
                if (!response.ok || !result.token) throw new Error(result.error ?? tg("auth.returnFailed"));
                await signInWithCustomToken(auth, result.token);
            },
            // The app's own sign-in is deliberately independent of Odoo — see
            // "Your Odoo Login" in Settings, which each account configures
            // for itself instead of inheriting anything from this login.
            login: async (email, password) => {
                await signInWithEmailAndPassword(auth, email, password);
                void logActivity({ action: "Signed in", category: "account" });
            },
            register: async (email, password) => {
                await createUserWithEmailAndPassword(auth, email, password);
            },
            logout: async () => {
                // Before signing out: the log call needs the still-valid session.
                await logActivity({ action: "Signed out", category: "account" });
                setSandboxMode(false);
                await signOut(auth);
            },
        }),
        [user, role, enabledApps, profileLanguage, loading, impersonatedBy]
    );

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error("useAuth must be used within AuthProvider");
    }
    return context;
}
