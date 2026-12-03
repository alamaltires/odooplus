"use client";

import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

const DISMISSED_KEY = "odoopp:installPromptDismissedAt";
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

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
    const [installEvent, setInstallEvent] = useState<InstallEvent | null>(null);
    const [iosHint, setIosHint] = useState(false);
    const [hidden, setHidden] = useState(true);

    useEffect(() => {
        const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
        const isPhone = window.matchMedia("(max-width: 767px)").matches && window.matchMedia("(pointer: coarse)").matches;
        if (standalone || !isPhone || recentlyDismissed()) return;

        const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios|edgios/i.test(navigator.userAgent);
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
            window.localStorage.setItem(DISMISSED_KEY, String(Date.now()));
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

    if (hidden || (!installEvent && !iosHint)) return null;

    return (
        <div
            role="dialog"
            aria-label="Install the app"
            className="fixed inset-x-3 top-3 z-50 flex items-center gap-3 rounded-2xl border border-(--line) bg-white p-3 shadow-xl"
        >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/icons/icon-192.png`} alt="" className="h-11 w-11 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-(--ink)">Install Odoo++</p>
                {installEvent ? (
                    <p className="text-xs text-(--ink-soft)">Open it from your home screen, full screen, like an app.</p>
                ) : (
                    <p className="text-xs text-(--ink-soft)">
                        Tap <Share className="mx-0.5 inline h-3.5 w-3.5 align-text-bottom" aria-hidden="true" /> Share, then &ldquo;Add to Home Screen&rdquo;.
                    </p>
                )}
            </div>
            {installEvent ? (
                <button type="button" onClick={() => void install()} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-(--brand) px-3.5 py-2 text-sm font-medium text-white">
                    <Download className="h-4 w-4" aria-hidden="true" /> Install
                </button>
            ) : null}
            <button type="button" onClick={dismiss} aria-label="Not now" className="shrink-0 rounded-lg p-1.5 text-(--ink-soft) hover:bg-(--chip)">
                <X className="h-4 w-4" />
            </button>
        </div>
    );
}
