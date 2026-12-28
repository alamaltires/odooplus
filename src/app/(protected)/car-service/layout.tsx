"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Building2 } from "lucide-react";
import { getCarServiceConfig } from "@/lib/client-car-service";
import { useI18n } from "@/lib/i18n/provider";
import { getSelectedCompanyIds, setSelectedCompanyIds, subscribeSelectedCompanyIds } from "@/lib/company-filter";

type Target = { id: number | null; name: string };

/** Car Service works for one company only: nothing opens unless that company is active in the company selector. */
export default function CarServiceLayout({ children }: { children: React.ReactNode }) {
    const { t } = useI18n();
    const pathname = usePathname();
    const selected = useSyncExternalStore(subscribeSelectedCompanyIds, getSelectedCompanyIds, () => []);
    const [target, setTarget] = useState<Target | null>(null);
    const [error, setError] = useState<string | null>(null);

    // The company id is stored in the config (the server finds it by name the first time), so this needs no call to Odoo.
    useEffect(() => {
        let cancelled = false;
        getCarServiceConfig()
            .then(({ config }) => !cancelled && setTarget({ id: config.companyId, name: config.companyName }))
            .catch((err) => !cancelled && setError(err instanceof Error ? err.message : t("cs.layout.checkFailed")));
        return () => {
            cancelled = true;
        };
    }, [t]);

    if (error) return <p className="text-sm text-red-600">{error}</p>;
    if (!target) return <PageSkeleton />;

    // The company is not in Odoo (or not linked yet): let the Config page open so an admin can fix it.
    if (target.id === null) {
        if (pathname.startsWith("/car-service/config")) return <>{children}</>;
        return <Blocked name={target.name} reason={t("cs.layout.notFound", { name: target.name })} />;
    }

    // An empty selection means the selector has not loaded yet.
    if (selected.length === 0) return <PageSkeleton />;
    if (!selected.includes(target.id)) {
        const id = target.id;
        return (
            <Blocked
                name={target.name}
                reason={t("cs.layout.onlyWhileActive", { name: target.name })}
                onSwitch={() => setSelectedCompanyIds([id])}
            />
        );
    }

    return <>{children}</>;
}

function PageSkeleton() {
    const { t } = useI18n();
    return (
        <div className="mx-auto max-w-2xl animate-pulse space-y-4" aria-busy="true" aria-label={t("common.loading")}>
            <div className="h-8 w-48 rounded-lg bg-(--chip)" />
            <div className="h-16 rounded-2xl bg-(--chip)" />
            <div className="h-16 rounded-2xl bg-(--chip)" />
        </div>
    );
}

function Blocked({ name, reason, onSwitch }: { name: string; reason: string; onSwitch?: () => void }) {
    const { t } = useI18n();
    return (
        <section className="mx-auto mt-10 max-w-md rounded-3xl border border-(--line) bg-(--card) p-8 text-center">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-(--chip)">
                <Building2 className="h-8 w-8" aria-hidden="true" />
            </span>
            <h1 className="mt-4 font-display text-2xl">{name}</h1>
            <p className="mt-2 text-sm text-(--ink-soft)">{reason}</p>
            {onSwitch ? (
                <button type="button" onClick={onSwitch} className="mt-6 h-14 w-full rounded-2xl bg-(--brand) text-base font-semibold text-white">
                    {t("cs.layout.switchTo", { name })}
                </button>
            ) : null}
        </section>
    );
}
