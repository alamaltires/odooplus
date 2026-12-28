/**
 * Formatting helpers for code that cannot call `useI18n()` (module-level helpers shared by several components).
 * They read the language from the page's own `lang` attribute, which the root layout sets, so they always agree with
 * the rest of the screen. Digits are always Western (0-9). Prefer `useI18n().formatNumber` inside components.
 * On the server (no document) they fall back to English; they are only used for data loaded in the browser.
 */
function activeIntlLocale(): string {
    if (typeof document !== "undefined" && document.documentElement.lang === "ar") return "ar-AE-u-nu-latn";
    return "en-US";
}

export function fmtNumber(value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(activeIntlLocale(), options).format(value);
}

export function fmtDate(value: Date, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }): string {
    if (Number.isNaN(value.getTime())) return "";
    return new Intl.DateTimeFormat(activeIntlLocale(), options).format(value);
}

/** Month name (1 = January) in the active language. */
export function monthName(month: number): string {
    return fmtDate(new Date(2000, month - 1, 15), { month: "long" });
}

/** The twelve months as `{ value, label }` options, labelled in the active language. */
export function getMonths(): Array<{ value: number; label: string }> {
    return Array.from({ length: 12 }, (_, index) => ({ value: index + 1, label: monthName(index + 1) }));
}
