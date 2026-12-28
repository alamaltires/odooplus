"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from "react";
import { getAuth } from "firebase/auth";
import {
    LOCALE_COOKIE,
    LOCALE_COOKIE_MAX_AGE,
    directionOf,
    intlLocaleOf,
    type Locale,
} from "@/lib/i18n/config";
import { en as source, type MessageKey, type Messages } from "@/lib/i18n/messages/en";

type Params = Record<string, string | number>;

/** Base of every plural message: a key `x.y.other` makes `x.y` usable with `tn`. */
export type PluralBase = MessageKey extends infer K ? (K extends `${infer B}.other` ? B : never) : never;

type I18nContextValue = {
    locale: Locale;
    dir: "ltr" | "rtl";
    /** Looks up a message. `{name}` placeholders are filled from `params`. */
    t: (key: MessageKey, params?: Params) => string;
    /**
     * Plural-aware lookup. Looks for `<base>.<category>` (zero, one, two, few, many, other) chosen by the language's own
     * plural rules and falls back to `<base>.other`. `{count}` is filled in automatically.
     */
    tn: (base: PluralBase, count: number, params?: Params) => string;
    /** Changes the language: cookie first (instant), then the user's profile (best effort). */
    setLocale: (next: Locale, options?: { persist?: boolean }) => Promise<boolean>;
    formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
    formatCurrency: (value: number, currency: string, options?: Intl.NumberFormatOptions) => string;
    formatDate: (value: Date | string | number, options?: Intl.DateTimeFormatOptions) => string;
    /** Date with time (24 h in Arabic and English), e.g. "28 Dec 2026, 14:05". Returns the input unchanged when it is not a date. */
    formatDateTime: (value: string | number | Date) => string;
};

const I18nContext = createContext<I18nContextValue | undefined>(undefined);

function fill(template: string, params?: Params): string {
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
}

let activeMessages: Messages | null = null;

/** Message lookup for plain (non-React) code such as API helpers; uses the dictionary the provider last rendered with. */
export function tg(key: MessageKey, params?: Params): string {
    return fill(activeMessages?.[key] ?? source[key], params);
}

export function I18nProvider({ locale, messages, children }: { locale: Locale; messages: Messages; children: ReactNode }) {
    const router = useRouter();
    useEffect(() => {
        activeMessages = messages;
    }, [messages]);

    const t = useCallback(
        (key: MessageKey, params?: Params) => fill(messages[key] ?? key, params),
        [messages]
    );

    const tn = useCallback(
        (base: PluralBase, count: number, params?: Params) => {
            const category = new Intl.PluralRules(intlLocaleOf(locale)).select(count);
            const messageFor = (suffix: string) => (messages as Record<string, string>)[`${base}.${suffix}`];
            const template = messageFor(category) ?? messageFor("other") ?? base;
            return fill(template, { count: new Intl.NumberFormat(intlLocaleOf(locale)).format(count), ...params });
        },
        [messages, locale]
    );

    const setLocale = useCallback(
        async (next: Locale, options?: { persist?: boolean }) => {
            if (next === locale) return true;
            document.cookie = `${LOCALE_COOKIE}=${next}; Path=/; Max-Age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax`;
            // The server re-renders the root layout with the new language, direction and dictionary.
            router.refresh();

            if (options?.persist === false) return true;
            try {
                const user = getAuth().currentUser;
                if (!user) return true;
                const response = await fetch("/api/users/me/language", {
                    method: "PUT",
                    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
                    body: JSON.stringify({ language: next }),
                });
                return response.ok;
            } catch {
                return false;
            }
        },
        [locale, router]
    );

    const value = useMemo<I18nContextValue>(() => {
        const intlLocale = intlLocaleOf(locale);
        return {
            locale,
            dir: directionOf(locale),
            t,
            tn,
            setLocale,
            formatNumber: (amount, options) => new Intl.NumberFormat(intlLocale, options).format(amount),
            formatCurrency: (amount, currency, options) =>
                new Intl.NumberFormat(intlLocale, {
                    style: "currency",
                    currency,
                    currencyDisplay: "code",
                    ...options,
                }).format(amount),
            formatDate: (date, options) => {
                const parsed = date instanceof Date ? date : new Date(date);
                if (Number.isNaN(parsed.getTime())) return "";
                return new Intl.DateTimeFormat(intlLocale, options ?? { year: "numeric", month: "short", day: "numeric" }).format(parsed);
            },
            formatDateTime: (date) => {
                if (date === "" || date === null || date === undefined) return "-";
                const parsed = date instanceof Date ? date : new Date(date);
                if (Number.isNaN(parsed.getTime())) return String(date);
                return new Intl.DateTimeFormat(intlLocale, {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                }).format(parsed);
            },
        };
    }, [locale, t, tn, setLocale]);

    return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
    const context = useContext(I18nContext);
    if (!context) {
        throw new Error("useI18n must be used within I18nProvider");
    }
    return context;
}
