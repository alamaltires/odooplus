"use client";

import { useState } from "react";
import { Languages } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { LOCALES, LOCALE_NATIVE_NAMES, languageSwitcherEnabledFor, type Locale } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/provider";

/** Language picker. Hidden while the translation is being rolled out, except for admins (see `languageSwitcherEnabledFor`). */
export function LanguageSwitcher() {
    const { role } = useAuth();
    const { locale, setLocale, t } = useI18n();
    const [warning, setWarning] = useState(false);

    if (!languageSwitcherEnabledFor(role)) return null;

    const change = async (next: Locale) => {
        setWarning(false);
        const saved = await setLocale(next);
        if (!saved) setWarning(true);
    };

    return (
        <div className="space-y-1">
            <label className="flex items-center gap-2 text-sm text-(--ink-soft)">
                <Languages className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t("language.label")}</span>
                <select
                    value={locale}
                    onChange={(event) => void change(event.target.value as Locale)}
                    aria-label={t("language.switchTo")}
                    className="ms-auto rounded-xl border border-(--line) bg-(--card) px-2 py-1.5 text-sm text-(--ink) outline-none focus:border-(--brand)"
                >
                    {LOCALES.map((code) => (
                        <option key={code} value={code}>
                            {LOCALE_NATIVE_NAMES[code]}
                        </option>
                    ))}
                </select>
            </label>
            {warning ? <p className="text-xs text-amber-700">{t("language.saveFailed")}</p> : null}
        </div>
    );
}
