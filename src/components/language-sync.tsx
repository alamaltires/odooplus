"use client";

import { useEffect, useRef } from "react";
import { useAuth } from "@/lib/auth-context";
import { isLocale } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/provider";

/**
 * Applies the language saved on the user's profile once per sign-in, so it follows them to a new device.
 * It never runs again for the same session, so a language picked afterwards on this device is not undone.
 */
export function LanguageSync() {
    const { user, loading, profileLanguage } = useAuth();
    const { locale, setLocale } = useI18n();
    const syncedFor = useRef<string | null>(null);

    useEffect(() => {
        if (loading || !user) {
            if (!user) syncedFor.current = null;
            return;
        }
        if (syncedFor.current === user.uid) return;
        syncedFor.current = user.uid;
        if (isLocale(profileLanguage) && profileLanguage !== locale) {
            void setLocale(profileLanguage, { persist: false });
        }
    }, [loading, user, profileLanguage, locale, setLocale]);

    return null;
}
