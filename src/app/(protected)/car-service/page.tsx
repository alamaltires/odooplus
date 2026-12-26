"use client";

import Link from "next/link";
import { Car, ClipboardList, Settings2, type LucideIcon } from "lucide-react";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { getCarServiceConfig } from "@/lib/client-car-service";

const BUTTONS: Array<{ href: string; label: string; hint: string; icon: LucideIcon; adminOnly?: boolean }> = [
    { href: "/car-service/new", label: "New Job Order", hint: "Register a car and start the job", icon: Car },
    { href: "/car-service/orders", label: "List Orders", hint: "Find, print, share or convert a job", icon: ClipboardList },
    { href: "/car-service/config", label: "Config", hint: "Steps, services and branches", icon: Settings2 },
];

export default function CarServiceHome() {
    const { role } = useAuth();
    const canConfig = role === "admin" || role === "manager";

    // Load the config now, so the next screen opens without waiting.
    useEffect(() => {
        void getCarServiceConfig().catch(() => undefined);
    }, []);

    return (
        <section className="mx-auto max-w-4xl">
            <h1 className="font-display text-3xl">Car Service</h1>
            <p className="mt-1 text-sm text-(--ink-soft)">Job orders for the workshop.</p>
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
                            <span className="font-display text-2xl">{button.label}</span>
                            <span className="text-sm text-(--ink-soft)">{button.hint}</span>
                        </Link>
                    );
                })}
            </div>
        </section>
    );
}
