"use client";

import { useSyncExternalStore } from "react";

/**
 * Sandbox mode is a per-browser switch (never stored on a user account), so turning it on
 * only changes what THIS browser talks to. Every /api request then carries the header below,
 * and the server swaps in the sandbox Odoo URL + database — only for admins (or an admin
 * who is logged in as another user). Everyone else keeps using the live system.
 */
export const SANDBOX_HEADER = "X-Odoo-Env";
const STORAGE_KEY = "odoopp:sandbox";

export function isSandboxMode(): boolean {
    try {
        return typeof window !== "undefined" && window.localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
        return false;
    }
}

const listeners = new Set<() => void>();

/** Reactive read of the switch (false during server rendering). */
export function useSandboxMode(): boolean {
    return useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        isSandboxMode,
        () => false
    );
}

export function setSandboxMode(on: boolean) {
    try {
        if (on) window.localStorage.setItem(STORAGE_KEY, "1");
        else window.localStorage.removeItem(STORAGE_KEY);
    } catch {
        // storage unavailable: sandbox simply stays off
    }
    listeners.forEach((listener) => listener());
}

let installed = false;

/** Adds the sandbox header to this app's own /api requests while sandbox mode is on. */
export function installSandboxFetch() {
    if (installed || typeof window === "undefined") return;
    installed = true;
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
        if (isSandboxMode()) {
            const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
            const path = url.startsWith("http") ? new URL(url).pathname : url;
            if (path.startsWith("/api/")) {
                const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
                headers.set(SANDBOX_HEADER, "sandbox");
                return originalFetch(input, { ...init, headers });
            }
        }
        return originalFetch(input, init);
    };
}
