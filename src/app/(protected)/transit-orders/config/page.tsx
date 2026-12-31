"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Check, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";
import { getTransitConfig, saveTransitConfig } from "@/lib/client-transit";
import { uid, type CargoVehicle, type ContainerType, type DeliveryTruck, type FeeDef, type TransitConfig } from "@/lib/transit-costing";
import { fieldClass } from "@/components/transit/pickers";

const box = "rounded-2xl border border-(--line) bg-(--card) p-4 sm:p-5";
const iconBtn = "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-(--line) bg-white hover:bg-(--chip) disabled:opacity-30";

function move<T>(list: T[], index: number, delta: number): T[] {
    const target = index + delta;
    if (target < 0 || target >= list.length) return list;
    const copy = [...list];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    return copy;
}

function Num({ value, onChange, label, width = "w-28" }: { value: number; onChange: (next: number) => void; label: string; width?: string }) {
    return (
        <input
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={Number.isFinite(value) ? value : 0}
            onChange={(event) => onChange(Math.max(0, Number(event.target.value) || 0))}
            onFocus={(event) => event.target.select()}
            aria-label={label}
            className={`${fieldClass} ${width} text-end tabular-nums`}
        />
    );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <label className="block">
            <span className="mb-1 block text-xs font-medium text-(--ink-soft)">{label}</span>
            {children}
        </label>
    );
}

export default function TransitConfigPage() {
    const { t } = useI18n();
    const { user } = useAuth();
    const [config, setConfig] = useState<TransitConfig | null>(null);
    const [canEdit, setCanEdit] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        if (!user) return;
        let cancelled = false;
        getTransitConfig()
            .then((data) => {
                if (cancelled) return;
                setConfig(data.config);
                setCanEdit(data.canEdit);
            })
            .catch((err) => !cancelled && setError(err instanceof Error ? err.message : t("tc.loadFailed")));
        return () => {
            cancelled = true;
        };
    }, [user, t]);

    if (error && !config) return <p className="text-sm text-red-600">{error}</p>;
    if (!config) {
        return (
            <p className="flex items-center gap-2 text-sm text-(--ink-soft)">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t("common.loading")}
            </p>
        );
    }

    const change = (patch: Partial<TransitConfig>) => {
        setConfig((current) => (current ? { ...current, ...patch } : current));
        setSaved(false);
    };
    const setFee = (id: string, patch: Partial<FeeDef>) => change({ fees: config.fees.map((fee) => (fee.id === id ? { ...fee, ...patch } : fee)) });

    async function save() {
        if (!config) return;
        setSaving(true);
        setError(null);
        try {
            const result = await saveTransitConfig(config);
            setConfig(result.config);
            setSaved(true);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("tc.saveFailed"));
        } finally {
            setSaving(false);
        }
    }

    return (
        <section className="mx-auto max-w-4xl pb-24">
            <Link href="/transit-orders" className="inline-flex items-center gap-2 text-sm font-medium text-(--ink-soft)">
                <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
                {t("tc.backToOrders")}
            </Link>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="font-display text-3xl">{t("tc.config")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">{t("tc.config.hint")}</p>
                </div>
                <button type="button" onClick={() => void save()} disabled={!canEdit || saving} className="inline-flex h-12 items-center gap-2 rounded-xl bg-(--brand) px-5 text-sm font-semibold text-white disabled:opacity-50">
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : saved ? <Check className="h-4 w-4" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
                    {saved ? t("tc.saved") : t("common.save")}
                </button>
            </div>
            {!canEdit ? <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t("tc.config.readOnly")}</p> : null}
            {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

            <fieldset disabled={!canEdit} className="mt-5 space-y-5">
                <div className={box}>
                    <h2 className="font-display text-xl">{t("tc.config.general")}</h2>
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                        <Labeled label={t("tc.config.currency")}>
                            <input value={config.currency} onChange={(event) => change({ currency: event.target.value.toUpperCase() })} maxLength={8} className={fieldClass} />
                        </Labeled>
                        <Labeled label={t("tc.config.borderMax")}>
                            <Num width="w-full" value={config.borderMaxTons} onChange={(value) => change({ borderMaxTons: value })} label={t("tc.config.borderMax")} />
                        </Labeled>
                        <Labeled label={t("tc.config.borderFee")}>
                            <Num width="w-full" value={config.borderShipmentFee} onChange={(value) => change({ borderShipmentFee: value })} label={t("tc.config.borderFee")} />
                        </Labeled>
                    </div>
                </div>

                <div className={box}>
                    <div className="flex items-center justify-between gap-2">
                        <div>
                            <h2 className="font-display text-xl">{t("tc.config.fees")}</h2>
                            <p className="text-xs text-(--ink-soft)">{t("tc.config.feesHint")}</p>
                        </div>
                        <button type="button" onClick={() => change({ fees: [...config.fees, { id: `fee-${uid()}`, label: "", labelAr: "", stage: 1, origin: "all", perContainer: false, defaultAmount: 0, enabled: true }] })} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-(--ink) px-3 text-sm font-semibold text-white">
                            <Plus className="h-4 w-4" aria-hidden="true" />
                            {t("common.add")}
                        </button>
                    </div>
                    <div className="mt-3 space-y-3">
                        {config.fees.map((fee, index) => (
                            <div key={fee.id} className={`rounded-xl border border-(--line) p-3 ${fee.enabled ? "bg-white" : "bg-(--chip) opacity-80"}`}>
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <Labeled label={t("tc.config.nameEn")}>
                                        <input value={fee.label} onChange={(event) => setFee(fee.id, { label: event.target.value })} className={fieldClass} />
                                    </Labeled>
                                    <Labeled label={t("tc.config.nameAr")}>
                                        <input dir="rtl" value={fee.labelAr} onChange={(event) => setFee(fee.id, { labelAr: event.target.value })} className={fieldClass} />
                                    </Labeled>
                                </div>
                                <div className="mt-3 flex flex-wrap items-end gap-3">
                                    <Labeled label={t("tc.config.stage")}>
                                        <select value={fee.stage} onChange={(event) => setFee(fee.id, { stage: Number(event.target.value) === 2 ? 2 : 1 })} className={`${fieldClass} w-40`}>
                                            <option value={1}>{t("tc.config.stage1")}</option>
                                            <option value={2}>{t("tc.config.stage2")}</option>
                                        </select>
                                    </Labeled>
                                    <Labeled label={t("tc.config.appliesTo")}>
                                        <select value={fee.origin} onChange={(event) => setFee(fee.id, { origin: event.target.value as FeeDef["origin"] })} className={`${fieldClass} w-48`}>
                                            <option value="all">{t("tc.config.originAll")}</option>
                                            <option value="free-zone">{t("tc.origin.freeZone")}</option>
                                            <option value="immediate-transit">{t("tc.origin.immediate")}</option>
                                        </select>
                                    </Labeled>
                                    <Labeled label={t("tc.config.defaultAmount")}>
                                        <Num value={fee.defaultAmount} onChange={(value) => setFee(fee.id, { defaultAmount: value })} label={t("tc.config.defaultAmount")} />
                                    </Labeled>
                                    <label className="flex h-11 items-center gap-2 text-sm">
                                        <input type="checkbox" checked={fee.perContainer} onChange={(event) => setFee(fee.id, { perContainer: event.target.checked })} className="h-4 w-4 accent-(--brand)" />
                                        {t("tc.config.perContainer")}
                                    </label>
                                    <label className="flex h-11 items-center gap-2 text-sm">
                                        <input type="checkbox" checked={fee.enabled} onChange={(event) => setFee(fee.id, { enabled: event.target.checked })} className="h-4 w-4 accent-(--brand)" />
                                        {t("tc.config.enabled")}
                                    </label>
                                    <div className="ms-auto flex gap-1.5">
                                        <button type="button" className={iconBtn} disabled={index === 0} onClick={() => change({ fees: move(config.fees, index, -1) })} aria-label={t("tc.config.moveUp")}>
                                            <ArrowUp className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                        <button type="button" className={iconBtn} disabled={index === config.fees.length - 1} onClick={() => change({ fees: move(config.fees, index, 1) })} aria-label={t("tc.config.moveDown")}>
                                            <ArrowDown className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                        <button type="button" className={`${iconBtn} text-red-600`} onClick={() => change({ fees: config.fees.filter((item) => item.id !== fee.id) })} aria-label={t("common.delete")}>
                                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                <ListBox<ContainerType>
                    title={t("tc.config.containers")}
                    items={config.containers}
                    onChange={(containers) => change({ containers })}
                    make={() => ({ id: `c-${uid()}`, label: "", capacityCbm: 30, maxWeightKg: 20000 })}
                    render={(item, set) => (
                        <>
                            <Labeled label={t("tc.config.name")}>
                                <input value={item.label} onChange={(event) => set({ label: event.target.value })} className={`${fieldClass} w-40`} />
                            </Labeled>
                            <Labeled label={t("tc.config.capacityCbm")}>
                                <Num value={item.capacityCbm} onChange={(value) => set({ capacityCbm: value })} label={t("tc.config.capacityCbm")} />
                            </Labeled>
                            <Labeled label={t("tc.config.maxKg")}>
                                <Num value={item.maxWeightKg} onChange={(value) => set({ maxWeightKg: value })} label={t("tc.config.maxKg")} />
                            </Labeled>
                        </>
                    )}
                />

                <ListBox<CargoVehicle>
                    title={t("tc.config.vehicles")}
                    items={config.cargoVehicles}
                    onChange={(cargoVehicles) => change({ cargoVehicles })}
                    make={() => ({ id: `v-${uid()}`, label: "", labelAr: "", defaultFee: 0 })}
                    render={(item, set) => (
                        <>
                            <Labeled label={t("tc.config.nameEn")}>
                                <input value={item.label} onChange={(event) => set({ label: event.target.value })} className={`${fieldClass} w-40`} />
                            </Labeled>
                            <Labeled label={t("tc.config.nameAr")}>
                                <input dir="rtl" value={item.labelAr} onChange={(event) => set({ labelAr: event.target.value })} className={`${fieldClass} w-40`} />
                            </Labeled>
                            <Labeled label={t("tc.config.defaultAmount")}>
                                <Num value={item.defaultFee} onChange={(value) => set({ defaultFee: value })} label={t("tc.config.defaultAmount")} />
                            </Labeled>
                        </>
                    )}
                />

                <ListBox<DeliveryTruck>
                    title={t("tc.config.trucks")}
                    items={config.deliveryTrucks}
                    onChange={(deliveryTrucks) => change({ deliveryTrucks })}
                    make={() => ({ id: `t-${uid()}`, label: "", labelAr: "", capacityTons: 20, fee: 0 })}
                    render={(item, set) => (
                        <>
                            <Labeled label={t("tc.config.nameEn")}>
                                <input value={item.label} onChange={(event) => set({ label: event.target.value })} className={`${fieldClass} w-48`} />
                            </Labeled>
                            <Labeled label={t("tc.config.nameAr")}>
                                <input dir="rtl" value={item.labelAr} onChange={(event) => set({ labelAr: event.target.value })} className={`${fieldClass} w-48`} />
                            </Labeled>
                            <Labeled label={t("tc.config.capacityTons")}>
                                <Num value={item.capacityTons} onChange={(value) => set({ capacityTons: value })} label={t("tc.config.capacityTons")} />
                            </Labeled>
                            <Labeled label={t("tc.config.truckFee")}>
                                <Num value={item.fee} onChange={(value) => set({ fee: value })} label={t("tc.config.truckFee")} />
                            </Labeled>
                        </>
                    )}
                />
            </fieldset>
        </section>
    );
}

function ListBox<T extends { id: string }>({ title, items, onChange, make, render }: { title: string; items: T[]; onChange: (next: T[]) => void; make: () => T; render: (item: T, set: (patch: Partial<T>) => void) => React.ReactNode }) {
    const { t } = useI18n();
    return (
        <div className={box}>
            <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xl">{title}</h2>
                <button type="button" onClick={() => onChange([...items, make()])} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-(--ink) px-3 text-sm font-semibold text-white">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {t("common.add")}
                </button>
            </div>
            <div className="mt-3 space-y-2">
                {items.map((item, index) => (
                    <div key={item.id} className="flex flex-wrap items-end gap-3 rounded-xl border border-(--line) bg-white p-3">
                        {render(item, (patch) => onChange(items.map((other) => (other.id === item.id ? { ...other, ...patch } : other))))}
                        <div className="ms-auto flex gap-1.5">
                            <button type="button" className={iconBtn} disabled={index === 0} onClick={() => onChange(move(items, index, -1))} aria-label={t("tc.config.moveUp")}>
                                <ArrowUp className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button type="button" className={iconBtn} disabled={index === items.length - 1} onClick={() => onChange(move(items, index, 1))} aria-label={t("tc.config.moveDown")}>
                                <ArrowDown className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button type="button" className={`${iconBtn} text-red-600`} disabled={items.length <= 1} onClick={() => onChange(items.filter((other) => other.id !== item.id))} aria-label={t("common.delete")}>
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
