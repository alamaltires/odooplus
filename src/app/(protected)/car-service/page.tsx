"use client";

import Link from "next/link";
import { Car, ClipboardList, Settings2, type LucideIcon } from "lucide-react";
import { useEffect } from "react";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { useAuth } from "@/lib/auth-context";
import { getCarServiceConfig } from "@/lib/client-car-service";

const BUTTONS: Array<{ href: string; label: MessageKey; hint: MessageKey; icon: LucideIcon; adminOnly?: boolean }> = [
    { href: "/car-service/new", label: "cs.home.new", hint: "cs.home.newHint", icon: Car },
    { href: "/car-service/orders", label: "cs.home.list", hint: "cs.home.listHint", icon: ClipboardList },
    { href: "/car-service/config", label: "cs.home.config", hint: "cs.home.configHint", icon: Settings2 },
];

export default function CarServiceHome() {
    const { t } = useI18n();
    const { role } = useAuth();
    const canConfig = role === "admin" || role === "manager";

    // Load the config now, so the next screen opens without waiting.
    useEffect(() => {
        void getCarServiceConfig().catch(() => undefined);
    }, []);

    return (
        <section className="mx-auto max-w-4xl">
            <h1 className="font-display text-3xl">{t("cs.app")}</h1>
            <p className="mt-1 text-sm text-(--ink-soft)">{t("cs.home.subtitle")}</p>
            <div className="mt-6 grid gap-4 sm:grid-cols-3">
                {BUTTONS.filter((button) => button.href !== "/car-service/config" || canConfig).map((button) => {
                    const Icon = button.icon;
                    return (
                        <Link
                            key={button.href}
                            href={button.href}
                            className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-3xl border border-(--line) bg-(--card) p-6 text-center shadow-[0_8px_20px_rgba(8,23,41,0.05)] transition active:scale-[0.98] sm:min-h-56"
                        >
                            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-(--brand) text-white">
                                <Icon className="h-8 w-8" aria-hidden="true" />
                            </span>
                            <span className="font-display text-2xl">{t(button.label)}</span>
                            <span className="text-sm text-(--ink-soft)">{t(button.hint)}</span>
                        </Link>
                    );
                })}
            </div>
        </section>
    );
}
