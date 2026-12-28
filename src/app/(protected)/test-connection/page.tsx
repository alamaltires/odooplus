"use client";

import { useState } from "react";
import { getAuth } from "firebase/auth";
import { AlertCircle, CheckCircle } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";

type TestResult = {
    success: boolean;
    uid?: number;
    categoriesFound?: number;
    step?: string;
    error?: string;
};

export default function TestConnectionPage() {
    const { t } = useI18n();
    const { user } = useAuth();
    const [testing, setTesting] = useState(false);
    const [result, setResult] = useState<TestResult | null>(null);

    async function handleTest() {
        if (!user) {
            setResult({
                success: false,
                error: t("tconn.notLoggedIn"),
            });
            return;
        }

        setTesting(true);
        setResult(null);

        try {
            const auth = getAuth();
            const token = await auth.currentUser?.getIdToken();

            if (!token) {
                setResult({
                    success: false,
                    error: t("tconn.noToken"),
                });
                return;
            }

            const response = await fetch("/api/odoo/test-connection", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`,
                },
            });

            const data = await response.json();
            setResult(data);
        } catch (error) {
            setResult({
                success: false,
                error: error instanceof Error ? error.message : t("tconn.networkError"),
            });
        } finally {
            setTesting(false);
        }
    }

    return (
        <section className="max-w-2xl">
            <h1 className="font-display text-3xl">{t("tconn.odooConnectionTest")}</h1>
            <p className="mt-1 text-sm text-(--ink-soft)">
                {t("tconn.runAQuickDiagnostic")}
            </p>

            <div className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5">
                <button
                    onClick={handleTest}
                    disabled={testing}
                    className="rounded-xl bg-(--brand) px-5 py-2 text-sm font-medium text-white disabled:opacity-70"
                >
                    {testing ? t("tconn.testingConnection") : t("tconn.testConnection")}
                </button>
            </div>

            {result ? (
                <div
                    className={`mt-6 rounded-2xl border p-5 ${result.success
                        ? "border-green-200 bg-green-50"
                        : "border-red-200 bg-red-50"
                        }`}
                >
                    <div className="flex gap-3">
                        {result.success ? (
                            <CheckCircle className="h-6 w-6 flex-shrink-0 text-green-600" />
                        ) : (
                            <AlertCircle className="h-6 w-6 flex-shrink-0 text-red-600" />
                        )}
                        <div>
                            <p
                                className={`font-medium ${result.success ? "text-green-900" : "text-red-900"
                                    }`}
                            >
                                {result.success
                                    ? t("tconn.success")
                                    : t("tconn.failed")}
                            </p>
                            <p
                                className={`mt-1 text-sm ${result.success
                                    ? "text-green-700"
                                    : "text-red-700"
                                    }`}
                            >
                                {result.success ? (
                                    <>
                                        {t("tconn.userId")} <strong>{result.uid}</strong>
                                        <br />
                                        {t("tconn.categoriesFound")}{" "}
                                        <strong>{result.categoriesFound}</strong>
                                    </>
                                ) : (
                                    <>
                                        <strong>{t("tconn.errorAtStep")}</strong>{" "}
                                        {result.step || "initial"}
                                        <br />
                                        <strong>{t("tconn.details")}</strong>{" "}
                                        {result.error}
                                    </>
                                )}
                            </p>
                        </div>
                    </div>
                </div>
            ) : null}

            <div className="mt-8 rounded-2xl border border-(--line) bg-(--card) p-5">
                <h2 className="font-display text-lg">{t("tconn.troubleshooting")}</h2>
                <ul className="mt-4 space-y-2 text-sm text-(--ink-soft)">
                    <li>
                        {t("tconn.makeSureYourCredentials")}
                        <span className="font-medium text-(--ink)"> {t("tconn.settings")}</span>
                    </li>
                    <li>
                        {t("tconn.verifyYourOdooUser")}
                    </li>
                    <li>
                        {t("tconn.confirmYourAccountHas")}
                    </li>
                    <li>
                        {t("tconn.checkYourOdooUrl")}
                    </li>
                    <li>
                        {t("tconn.ensureThereAreNo")}
                    </li>
                </ul>
            </div>
        </section>
    );
}
