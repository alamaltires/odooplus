"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import type { JobCheck, JobOrder } from "@/lib/car-service-types";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";

const OPTIONS: Array<{ value: JobCheck["result"]; label: MessageKey; style: string }> = [
    { value: "ok", label: "cs.result.ok", style: "border-emerald-500 bg-emerald-50 text-emerald-900" },
    { value: "attention", label: "cs.result.attention", style: "border-amber-500 bg-amber-50 text-amber-900" },
    { value: "na", label: "cs.result.na", style: "border-neutral-400 bg-neutral-100" },
];


/**
 * The inspection after the work: the same lines as the one at check-in, with the first answer next to each line.
 * A job can only be completed once every line is answered.
 */
export function FinalInspectionSheet({
    order,
    fallbackItems,
    busy,
    error,
    onCancel,
    onComplete,
}: {
    order: JobOrder;
    /** Checklist lines to use when the job had no inspection at check-in. */
    fallbackItems: Array<{ id: string; label: string }>;
    busy: boolean;
    error: string | null;
    onCancel: () => void;
    onComplete: (checks: JobCheck[]) => void;
}) {
    const { t } = useI18n();
    const resultLabel = (result: JobCheck["result"]) => t(OPTIONS.find((option) => option.value === result)?.label ?? "cs.result.notChecked");
    const before = order.checks;
    const base = before.length > 0 ? before.map((check) => ({ id: check.id, label: check.label })) : fallbackItems;
    const [answers, setAnswers] = useState<JobCheck[]>(() => {
        const previous = new Map((order.postChecks ?? []).map((check) => [check.id, check.result]));
        return base.map((item) => ({ id: item.id, label: item.label, result: previous.get(item.id) ?? "" }));
    });

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => event.key === "Escape" && !busy && onCancel();
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [busy, onCancel]);

    const set = (id: string, result: JobCheck["result"]) => setAnswers((current) => current.map((check) => (check.id === id ? { ...check, result } : check)));
    const missing = answers.filter((check) => !check.result).length;

    return (
        <div role="dialog" aria-modal="true" aria-label={t("cs.f.title")} className="fixed inset-0 z-50 flex flex-col bg-(--bg)">
            <div className="flex items-center justify-between gap-3 border-b border-(--line) bg-(--card) px-4 py-3">
                <div>
                    <p className="text-xs text-(--ink-soft)">{order.number} · {order.vehicle.plate}</p>
                    <h2 className="font-display text-xl">{t("cs.f.title")}</h2>
                </div>
                <button type="button" aria-label={t("common.close")} disabled={busy} onClick={onCancel} className="flex h-11 w-11 items-center justify-center rounded-xl border border-(--line) bg-white"><X className="h-5 w-5" aria-hidden="true" /></button>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
                <div className="mx-auto max-w-2xl space-y-3">
                    {answers.length === 0 ? <p className="text-sm text-(--ink-soft)">{t("cs.f.noChecklist")}</p> : (
                        <button type="button" onClick={() => setAnswers((current) => current.map((check) => ({ ...check, result: check.result || "ok" })))} className="h-12 w-full rounded-xl border border-emerald-500 bg-emerald-50 text-sm font-semibold text-emerald-900">
                            {t("cs.w.markAllOk")}
                        </button>
                    )}
                    {answers.map((check) => {
                        const first = before.find((item) => item.id === check.id);
                        return (
                            <div key={check.id} className="rounded-2xl border border-(--line) bg-(--card) p-3">
                                <div className="mb-2 flex items-center justify-between gap-2">
                                    <p className="text-sm font-semibold">{check.label}</p>
                                    {first ? <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${first.result === "attention" ? "bg-amber-100 text-amber-900" : "bg-(--chip) text-(--ink-soft)"}`}>{t("cs.f.before", { result: resultLabel(first.result) })}</span> : null}
                                </div>
                                <div className="grid grid-cols-3 gap-2">
                                    {OPTIONS.map((option) => (
                                        <button key={option.value} type="button" onClick={() => set(check.id, option.value)} className={`h-12 rounded-xl border-2 text-sm font-semibold ${check.result === option.value ? option.style : "border-(--line) bg-white"}`}>{t(option.label)}</button>
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            <div className="border-t border-(--line) bg-(--card) p-3">
                <div className="mx-auto max-w-2xl space-y-2">
                    {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p> : null}
                    <button type="button" disabled={busy || missing > 0} onClick={() => onComplete(answers)} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-(--brand) text-base font-semibold text-white disabled:opacity-50">
                        {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Check className="h-5 w-5" aria-hidden="true" />}
                        {busy ? t("cs.f.completing") : missing > 0 ? t("cs.f.left", { count: missing }) : t("cs.f.complete")}
                    </button>
                </div>
            </div>
        </div>
    );
}
