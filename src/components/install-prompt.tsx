"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Download, PlusSquare, Share, X } from "lucide-react";
import { useI18n } from "@/lib/i18n/provider";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const DISMISSED_KEY = "odoopp:installPromptDismissedAt";
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/** iOS can't install from a button, so closing the guide only hides it for this visit; it comes back next time. */
function dismissedThisVisit() {
    try {
        return window.sessionStorage.getItem(DISMISSED_KEY) === "1";
    } catch {
        return false;
    }
}

function recentlyDismissed() {
    try {
        const at = Number(window.localStorage.getItem(DISMISSED_KEY) ?? 0);
        return at > 0 && Date.now() - at < SNOOZE_MS;
    } catch {
        return false;
    }
}

/**
 * Phone-only banner that offers to install the app. On Android / Chrome it is one tap (the browser's own
 * install dialog opens straight away). iOS Safari has no install API, so it shows the Share → Add to Home Screen steps.
 */
export function InstallPrompt() {
    const { t } = useI18n();
    const [installEvent, setInstallEvent] = useState<InstallEvent | null>(null);
    const [iosHint, setIosHint] = useState(false);
    const [hidden, setHidden] = useState(true);
    const [isIos, setIsIos] = useState(false);

    useEffect(() => {
        const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
        const isPhone = window.matchMedia("(max-width: 767px)").matches && window.matchMedia("(pointer: coarse)").matches;
        const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
        if (standalone || !isPhone || (ios ? dismissedThisVisit() : recentlyDismissed())) return;
        const onPrompt = (event: Event) => {
            event.preventDefault();
            setInstallEvent(event as InstallEvent);
            setHidden(false);
        };
        const onInstalled = () => {
            setInstallEvent(null);
            setHidden(true);
        };
        window.addEventListener("beforeinstallprompt", onPrompt);
        window.addEventListener("appinstalled", onInstalled);
        // iOS never fires beforeinstallprompt; show the manual steps after a short pause.
        const timer = window.setTimeout(() => {
            if (ios) {
                setIsIos(true);
                setIosHint(true);
                setHidden(false);
            }
        }, 2500);
        return () => {
            window.removeEventListener("beforeinstallprompt", onPrompt);
            window.removeEventListener("appinstalled", onInstalled);
            window.clearTimeout(timer);
        };
    }, []);

    function dismiss() {
        try {
            if (isIos) window.sessionStorage.setItem(DISMISSED_KEY, "1");
            else window.localStorage.setItem(DISMISSED_KEY, String(Date.now()));
        } catch {
            // storage unavailable: the banner simply comes back next visit
        }
        setHidden(true);
    }

    async function install() {
        if (!installEvent) return;
        try {
            await installEvent.prompt();
            const choice = await installEvent.userChoice;
            if (choice.outcome === "dismissed") dismiss();
        } catch {
            dismiss();
        }
        setInstallEvent(null);
        setHidden(true);
    }

    // Opens the iPhone share sheet, which holds "Add to Home Screen" (Apple gives web apps no direct install call).
    async function openShareSheet() {
        try {
            await navigator.share({ title: "Odoo++", url: window.location.origin + (process.env.NEXT_PUBLIC_BASE_PATH ?? "") });
        } catch {
            // closed without sharing: the steps stay on screen
        }
    }

    if (hidden || (!installEvent && !iosHint)) return null;

    if (!installEvent && isIos) {
        const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
        return (
            <div role="dialog" aria-label={t("install.installTheApp")} className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 rounded-2xl border border-(--line) bg-white p-4 shadow-2xl">
                <div className="flex items-start gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/icons/icon-192.png`} alt="" className="h-11 w-11 shrink-0 rounded-xl" />
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-(--ink)">{t("install.installOdooOnYour")}</p>
                        <p className="text-xs text-(--ink-soft)">{t("install.twoTapsThenIt")}</p>
                    </div>
                    <button type="button" onClick={dismiss} aria-label={t("install.close")} className="shrink-0 rounded-lg p-1.5 text-(--ink-soft) hover:bg-(--chip)">
                        <X className="h-4 w-4" />
                    </button>
                </div>
                <ol className="mt-3 space-y-2 text-sm text-(--ink)">
                    <li className="flex items-center gap-2.5">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-(--chip) text-xs font-semibold">1</span>
                        <span>
                            {t("install.tap")} <Share className="mx-0.5 inline h-4 w-4 align-text-bottom text-(--brand)" aria-hidden="true" /> <b>{t("install.share")}</b> {t("install.inTheBrowserBar")}
                        </span>
                    </li>
                    <li className="flex items-center gap-2.5">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-(--chip) text-xs font-semibold">2</span>
                        <span>
                            {t("install.choose")} <PlusSquare className="mx-0.5 inline h-4 w-4 align-text-bottom text-(--brand)" aria-hidden="true" /> <b>{t("install.addToHomeScreen")}</b>
                        </span>
                    </li>
                </ol>
                {canShare ? (
                    <button type="button" onClick={() => void openShareSheet()} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-(--brand) px-4 py-2.5 text-sm font-medium text-white">
                        <Share className="h-4 w-4" aria-hidden="true" /> {t("install.openTheShareMenu")}
                    </button>
                ) : null}
                <ChevronDown className="mx-auto mt-2 h-5 w-5 animate-bounce text-(--brand)" aria-hidden="true" />
            </div>
        );
    }

    return (
        <div
            role="dialog"
            aria-label={t("install.installTheApp")}
            className="fixed inset-x-3 top-3 z-50 flex items-center gap-3 rounded-2xl border border-(--line) bg-white p-3 shadow-xl"
        >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/icons/icon-192.png`} alt="" className="h-11 w-11 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-(--ink)">{t("install.installOdoo")}</p>
                {installEvent ? (
                    <p className="text-xs text-(--ink-soft)">{t("install.openItFromYour")}</p>
                ) : (
                    <p className="text-xs text-(--ink-soft)">
                        {t("install.tap")} <Share className="mx-0.5 inline h-3.5 w-3.5 align-text-bottom" aria-hidden="true" /> {t("install.shareThenAdd")}
                    </p>
                )}
            </div>
            {installEvent ? (
                <button type="button" onClick={() => void install()} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-(--brand) px-3.5 py-2 text-sm font-medium text-white">
                    <Download className="h-4 w-4" aria-hidden="true" /> {t("install.install")}
                </button>
            ) : null}
            <button type="button" onClick={dismiss} aria-label={t("install.notNow")} className="shrink-0 rounded-lg p-1.5 text-(--ink-soft) hover:bg-(--chip)">
                <X className="h-4 w-4" />
            </button>
        </div>
    );
}
