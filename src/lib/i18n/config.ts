/**
 * Language configuration shared by the server and the browser.
 *
 * Language is a per-user setting, not part of the URL: one set of routes, the
 * choice lives in a cookie (so the server can render the right `lang`/`dir` on
 * the first byte) and on the user's profile (so it follows them between devices).
 */
export const LOCALES = ["en", "ar"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "odoopp_lang";
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function isLocale(value: unknown): value is Locale {
    return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** Text direction for a language. */
export function directionOf(locale: Locale): "ltr" | "rtl" {
    return locale === "ar" ? "rtl" : "ltr";
}

/**
 * BCP 47 tag used with `Intl`. Digits are always Western (0-9), in both languages,
 * so figures printed in the app match Odoo and the exported reports.
 */
export function intlLocaleOf(locale: Locale): string {
    return locale === "ar" ? "ar-AE-u-nu-latn" : "en-US";
}

/** Each language is always named in its own script, so a user can find theirs whatever the current language is. */
export const LOCALE_NATIVE_NAMES: Record<Locale, string> = {
    en: "English",
    ar: "العربية",
};

/** Feature gate while the translation is rolled out: admins always see it, everyone else once the flag is on. */
export function languageSwitcherEnabledFor(role: string): boolean {
    return role === "admin" || process.env.NEXT_PUBLIC_I18N_ENABLED === "1";
}
