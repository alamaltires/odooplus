"use client";

import { Minus, Plus } from "lucide-react";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";
import type { JobStatus } from "@/lib/car-service-types";

/** Money with two decimals in the active language (Western digits). */
export function useMoney() {
    const { formatNumber } = useI18n();
    return (value: number) => formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const STATUS_KEYS: Record<JobStatus, MessageKey> = {
    open: "cs.status.open",
    in_progress: "cs.status.in_progress",
    completed: "cs.status.completed",
    cancelled: "cs.status.cancelled",
};

export const inputClass =
    "h-14 w-full rounded-xl border border-(--line) bg-white px-4 text-base outline-none focus:border-(--brand) disabled:bg-(--chip)";

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
    return (
        <label className="block">
            <span className="mb-1.5 block text-sm font-medium">{label}</span>
            {children}
            {hint ? <span className="mt-1 block text-xs text-(--ink-soft)">{hint}</span> : null}
        </label>
    );
}

/** Big +/- counter for quantities: easy to hit with a thumb. */
export function QtyStepper({ value, onChange, min = 1 }: { value: number; onChange: (next: number) => void; min?: number }) {
    const { t } = useI18n();
    return (
        <div className="inline-flex items-center overflow-hidden rounded-xl border border-(--line) bg-white">
            <button type="button" aria-label={t("cs.less")} onClick={() => onChange(Math.max(min, value - 1))} className="flex h-12 w-12 items-center justify-center active:bg-(--chip)">
                <Minus className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="min-w-10 text-center text-base font-semibold tabular-nums">{value}</span>
            <button type="button" aria-label={t("cs.more")} onClick={() => onChange(value + 1)} className="flex h-12 w-12 items-center justify-center active:bg-(--chip)">
                <Plus className="h-5 w-5" aria-hidden="true" />
            </button>
        </div>
    );
}

export function PriceInput({ value, onChange }: { value: number; onChange: (next: number) => void }) {
    const { t } = useI18n();
    return (
        <div className="flex h-12 w-28 items-center rounded-xl border border-(--line) bg-white px-3">
            <input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={Number.isFinite(value) ? value : 0}
                onChange={(event) => onChange(Math.max(0, Number(event.target.value) || 0))}
                onFocus={(event) => event.target.select()}
                aria-label={t("cs.price")}
                className="w-full bg-transparent text-end text-base tabular-nums outline-none"
            />
            <span className="ms-1 text-xs text-(--ink-soft)">{t("cs.aed")}</span>
        </div>
    );
}

export const STATUS_STYLES: Record<string, string> = {
    open: "bg-blue-100 text-blue-800",
    in_progress: "bg-amber-100 text-amber-800",
    completed: "bg-emerald-100 text-emerald-800",
    cancelled: "bg-neutral-200 text-neutral-700",
};
