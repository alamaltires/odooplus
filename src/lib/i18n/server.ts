import { cookies } from "next/headers";
import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale, type Locale } from "@/lib/i18n/config";
import type { Messages } from "@/lib/i18n/messages/en";

/** The language the current request should render in. */
export async function getLocale(): Promise<Locale> {
    const stored = (await cookies()).get(LOCALE_COOKIE)?.value;
    return isLocale(stored) ? stored : DEFAULT_LOCALE;
}

/** Only the requested language is loaded, so the other dictionary never reaches the browser. */
export async function getMessages(locale: Locale): Promise<Messages> {
    if (locale === "ar") {
        return (await import("@/lib/i18n/messages/ar")).ar;
    }
    return (await import("@/lib/i18n/messages/en")).en;
}
