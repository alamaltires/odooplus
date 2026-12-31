"use client";

import Link from "next/link";
import { use, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Check, Loader2, Plus, Printer, Save, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";
import { getCustomers } from "@/lib/client-odoo";
import { getTransitConfig, getTransitOrder, updateTransitOrder, type TransitProduct } from "@/lib/client-transit";
import { computeTransit, estimateMissingWeights, feeLabel, lineColor, uid, type DeliveryMode, type TransitConfig, type TransitLine, type TransitOrder, type TransitOrderInput, type TransitStage2 } from "@/lib/transit-costing";
import { printTransitPdf } from "@/lib/transit-pdf";
import { ContainerLoading, DeliverySplit } from "@/components/transit/animations";
import { ProductPicker, fieldClass } from "@/components/transit/pickers";
import { Select2 } from "@/components/select2";
import type { OdooCustomerOption } from "@/types/odoo";

type Tab = "stage1" | "stage2" | "summary";

const card = "rounded-2xl border border-(--line) bg-(--card) p-4 sm:p-5";

function toInput(order: TransitOrder): TransitOrderInput {
    return {
        title: order.title,
        source: order.source,
        odooPoId: order.odooPoId,
        odooPoName: order.odooPoName,
        vendorName: order.vendorName,
        currency: order.currency,
        origin: order.origin,
        containerTypeId: order.containerTypeId,
        knownWeightKg: order.knownWeightKg,
        lines: order.lines,
        fees: order.fees,
        extraFees: order.extraFees,
        stage2: order.stage2,
        notes: order.notes,
    };
}

/** A number box that lets the user type freely (empty, "0.", etc.) and reports a clean number. */
function NumInput({ value, onChange, step = "any", className = "", ariaLabel, width = "w-28", suffix }: { value: number; onChange: (next: number) => void; step?: string; className?: string; ariaLabel: string; width?: string; suffix?: string }) {
    if (suffix) {
        return (
            <div className={`relative ${width}`}>
                <NumInput value={value} onChange={onChange} step={step} className={`pe-14 ${className}`} ariaLabel={ariaLabel} width="w-full" />
                <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-xs text-(--ink-soft)">{suffix}</span>
            </div>
        );
    }
    return (
        <input
            type="number"
            inputMode="decimal"
            min={0}
            step={step}
            value={Number.isFinite(value) ? value : 0}
            onChange={(event) => onChange(Math.max(0, Number(event.target.value) || 0))}
            onFocus={(event) => event.target.select()}
            aria-label={ariaLabel}
            className={`${fieldClass} ${width} text-end tabular-nums ${className}`}
        />
    );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ value: T; label: string }>; onChange: (next: T) => void; label: string }) {
    return (
        <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1.5">
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={option.value === value}
                    onClick={() => onChange(option.value)}
                    className={`h-11 rounded-xl border px-4 text-sm font-semibold transition ${option.value === value ? "border-(--brand) bg-(--brand) text-white" : "border-(--line) bg-white hover:bg-(--chip)"}`}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

export default function TransitOrderPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    const { t, locale, dir, formatNumber, formatDate } = useI18n();
    const { user } = useAuth();
    const [config, setConfig] = useState<TransitConfig | null>(null);
    const [draft, setDraft] = useState<TransitOrderInput | null>(null);
    const [savedAt, setSavedAt] = useState<string>("");
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>("stage1");
    const [customers, setCustomers] = useState<OdooCustomerOption[]>([]);
    const [customersLoading, setCustomersLoading] = useState(false);
    const [newFee, setNewFee] = useState({ label: "", amount: 0 });
    const [estimateNote, setEstimateNote] = useState<string | null>(null);

    useEffect(() => {
        if (!user) return;
        let cancelled = false;
        Promise.all([getTransitConfig(), getTransitOrder(id)])
            .then(([cfg, loaded]) => {
                if (cancelled) return;
                setConfig(cfg.config);
                setDraft(toInput(loaded.order));
                setSavedAt(loaded.order.updatedAt);
            })
            .catch((err) => !cancelled && setError(err instanceof Error ? err.message : t("tc.loadFailed")));
        return () => {
            cancelled = true;
        };
    }, [user, id, t]);

    // Customers are only needed once the order is moving to a customer.
    const stage2Enabled = draft?.stage2.enabled === true;
    useEffect(() => {
        if (!stage2Enabled || !user) return;
        let cancelled = false;
        setCustomersLoading(true);
        getCustomers()
            .then((data) => !cancelled && setCustomers(data.customers))
            .catch(() => undefined)
            .finally(() => !cancelled && setCustomersLoading(false));
        return () => {
            cancelled = true;
        };
    }, [stage2Enabled, user]);

    const result = useMemo(() => (draft && config ? computeTransit(draft, config) : null), [draft, config]);

    if (error && !draft) return <p className="text-sm text-red-600">{error}</p>;
    if (!draft || !config || !result) {
        return (
            <p className="flex items-center gap-2 text-sm text-(--ink-soft)">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t("common.loading")}
            </p>
        );
    }

    const money = (value: number, digits = 2) => formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    const qtyText = (value: number) => formatNumber(value, { maximumFractionDigits: 2 });
    const update = (patch: Partial<TransitOrderInput>) => {
        setDraft((current) => (current ? { ...current, ...patch } : current));
        setDirty(true);
    };
    const updateStage2 = (patch: Partial<TransitStage2>) => update({ stage2: { ...draft.stage2, ...patch } });
    const updateLine = (lineId: string, patch: Partial<TransitLine>) => update({ lines: draft.lines.map((line) => (line.id === lineId ? { ...line, ...patch } : line)) });

    function addProduct(product: TransitProduct) {
        const existing = draft?.lines.find((line) => line.productId === product.productId);
        if (existing) {
            updateLine(existing.id, { qty: existing.qty + 1 });
            return;
        }
        update({ lines: [...(draft?.lines ?? []), { id: uid(), productId: product.productId, name: product.name, qty: 1, unitCost: product.unitCost, cbm: product.cbm, weightKg: product.weightKg }] });
    }

    function estimateWeights() {
        const estimate = estimateMissingWeights(draft?.lines ?? [], draft?.knownWeightKg ?? 0);
        if (!estimate) {
            setEstimateNote(t("tc.estimateImpossible"));
            return;
        }
        update({ lines: estimate.lines });
        setEstimateNote(t("tc.estimateDone", { count: estimate.estimated, density: formatNumber(estimate.density, { maximumFractionDigits: 1 }) }));
    }

    async function save() {
        if (!draft) return;
        setSaving(true);
        setError(null);
        try {
            const { order } = await updateTransitOrder(id, draft);
            setDraft(toInput(order));
            setSavedAt(order.updatedAt);
            setDirty(false);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("tc.saveFailed"));
        } finally {
            setSaving(false);
        }
    }

    function print() {
        if (!draft || !config || !result) return;
        try {
            printTransitPdf({
                order: { ...draft, id, createdBy: "", createdByName: "", createdAt: "", updatedAt: savedAt },
                config,
                result,
                t,
                locale,
                dir,
                formatDate: (value) => formatDate(value),
            });
        } catch (err) {
            setError(err instanceof Error ? err.message : t("tc.pdf.openFailed"));
        }
    }

    const knownWeightCard = (
        <div className={card}>
            <h2 className="font-display text-xl">{t("tc.knownWeight")}</h2>
            <p className="mt-1 text-xs text-(--ink-soft)">{t("tc.knownWeightHint")}</p>
            <div className="mt-3 flex flex-wrap items-end gap-3">
                <label className="block">
                    <span className="mb-1 block text-sm font-medium">{t("tc.knownWeightLabel")}</span>
                    <NumInput width="w-44" value={draft.knownWeightKg} onChange={(value) => update({ knownWeightKg: value })} ariaLabel={t("tc.knownWeightLabel")} />
                </label>
                <button type="button" onClick={estimateWeights} disabled={draft.knownWeightKg <= 0} className="h-11 rounded-xl bg-(--ink) px-4 text-sm font-semibold text-white disabled:opacity-40">
                    {t("tc.estimateWeights")}
                </button>
                {draft.knownWeightKg > 0 && result.totalCbm > 0 ? (
                    <span className="pb-3 text-sm text-(--ink-soft)">{t("tc.density", { value: formatNumber(draft.knownWeightKg / result.totalCbm, { maximumFractionDigits: 1 }) })}</span>
                ) : null}
            </div>
            {estimateNote ? <p className="mt-2 text-sm text-sky-800">{estimateNote}</p> : null}
            {draft.lines.some((line) => line.weightEstimated) ? <p className="mt-2 text-xs text-sky-800">{t("tc.estimatedNote")}</p> : null}
        </div>
    );

    const stage1Applicable = config.fees.filter((fee) => fee.stage === 1 && fee.enabled && (fee.origin === "all" || fee.origin === draft.origin));
    const stage2Applicable = config.fees.filter((fee) => fee.stage === 2 && fee.enabled && (fee.origin === "all" || fee.origin === draft.origin));
    const stage2On = draft.stage2.enabled;
    const truck = result.truck;
    const tabs: Array<{ key: Tab; label: string }> = [
        { key: "stage1", label: t("tc.tab.stage1") },
        { key: "stage2", label: t("tc.tab.stage2") },
        { key: "summary", label: t("tc.tab.summary") },
    ];

    return (
        <section className="mx-auto max-w-6xl pb-24">
            <Link href="/transit-orders" className="inline-flex items-center gap-2 text-sm font-medium text-(--ink-soft)">
                <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
                {t("tc.backToOrders")}
            </Link>

            <div className="mt-3 flex flex-wrap items-end gap-3">
                <label className="min-w-64 flex-1">
                    <span className="mb-1 block text-xs font-medium text-(--ink-soft)">{t("tc.orderName")}</span>
                    <input value={draft.title} onChange={(event) => update({ title: event.target.value })} className={`${fieldClass} h-12 font-display text-xl`} />
                </label>
                <button type="button" onClick={print} className="inline-flex h-12 items-center gap-2 rounded-xl border border-(--line) bg-white px-4 text-sm font-semibold hover:bg-(--chip)">
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    {t("tc.printPdf")}
                </button>
                <button type="button" onClick={() => void save()} disabled={!dirty || saving} className="inline-flex h-12 items-center gap-2 rounded-xl bg-(--brand) px-5 text-sm font-semibold text-white disabled:opacity-50">
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : dirty ? <Save className="h-4 w-4" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
                    {dirty ? t("common.save") : t("tc.saved")}
                </button>
            </div>
            <p className="mt-1 text-xs text-(--ink-soft)">
                {draft.source === "odoo" ? t("tc.source.odooFull", { name: draft.odooPoName, vendor: draft.vendorName }) : t("tc.source.manualFull")}
                {savedAt ? ` · ${t("tc.lastSaved", { date: formatDate(savedAt) })}` : ""}
            </p>
            {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}

            {/* Live totals stay in view while editing */}
            <div className="sticky top-0 z-20 -mx-1 mt-4 grid grid-cols-2 gap-2 bg-(--bg)/90 px-1 py-2 backdrop-blur sm:grid-cols-4">
                <Stat label={t("tc.goodsCost")} value={`${money(result.totalCost)} ${draft.currency}`} />
                <Stat label={t("tc.stage1Fees")} value={`${money(result.stage1Total)} ${draft.currency}`} />
                <Stat label={stage2On ? t("tc.stage2Fees") : t("tc.containers")} value={stage2On ? `${money(result.stage2Total)} ${draft.currency}` : result.container ? `${result.container.label} × ${result.containerCount}` : "–"} />
                <Stat label={t("tc.averageFinal")} value={`${money(result.averageFinalUnit)} ${draft.currency}`} strong />
            </div>

            <div role="tablist" className="mt-3 flex gap-1.5 overflow-x-auto">
                {tabs.map((item) => (
                    <button key={item.key} type="button" role="tab" aria-selected={tab === item.key} onClick={() => setTab(item.key)} className={`h-11 shrink-0 rounded-xl px-4 text-sm font-semibold ${tab === item.key ? "bg-(--ink) text-white" : "border border-(--line) bg-white hover:bg-(--chip)"}`}>
                        {item.label}
                    </button>
                ))}
            </div>

            {tab === "stage1" ? (
                <div className="mt-4 space-y-4">
                    <div className={`${card} grid gap-4 md:grid-cols-2`}>
                        <div>
                            <p className="mb-2 text-sm font-semibold">{t("tc.origin")}</p>
                            <Segmented
                                label={t("tc.origin")}
                                value={draft.origin}
                                onChange={(value) => update({ origin: value })}
                                options={[
                                    { value: "free-zone", label: t("tc.origin.freeZone") },
                                    { value: "immediate-transit", label: t("tc.origin.immediate") },
                                ]}
                            />
                        </div>
                        <div>
                            <p className="mb-2 text-sm font-semibold">{t("tc.containerType")}</p>
                            <Segmented label={t("tc.containerType")} value={draft.containerTypeId} onChange={(value) => update({ containerTypeId: value })} options={config.containers.map((item) => ({ value: item.id, label: item.label }))} />
                        </div>
                    </div>

                    <div className={card}>
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                            <h2 className="font-display text-xl">{t("tc.products")}</h2>
                            <div className="w-full sm:w-96">
                                <ProductPicker onPick={addProduct} />
                            </div>
                        </div>
                        {result.missingCbm > 0 ? (
                            <p className="mb-3 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                                {t("tc.missingCbm", { count: result.missingCbm })}
                            </p>
                        ) : null}
                        {draft.lines.length === 0 ? (
                            <p className="py-6 text-center text-sm text-(--ink-soft)">{t("tc.noProducts")}</p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-208 text-sm">
                                    <thead>
                                        <tr className="border-b border-(--line) text-xs text-(--ink-soft)">
                                            <th className="p-2 text-start font-medium">{t("tc.product")}</th>
                                            <th className="p-2 text-end font-medium">{t("tc.qty")}</th>
                                            <th className="p-2 text-end font-medium">{t("tc.costPrice")}</th>
                                            <th className="p-2 text-end font-medium">{t("tc.cbmUnit")}</th>
                                            <th className="p-2 text-end font-medium">{t("tc.weightUnit")}</th>
                                            <th className="p-2 text-end font-medium">{t("tc.totalCbm")}</th>
                                            <th className="p-2 text-end font-medium">{t("tc.feesPerUnit")}</th>
                                            <th className="p-2 text-end font-medium">{t("tc.finalPrice")}</th>
                                            <th className="w-10 p-2" />
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {draft.lines.map((line, index) => {
                                            const row = result.lines[index];
                                            return (
                                                <tr key={line.id} className="border-b border-(--line) last:border-0">
                                                    <td className="p-2">
                                                        <span className="flex items-center gap-2">
                                                            <span className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: lineColor(index) }} aria-hidden="true" />
                                                            <span className="min-w-48">{line.name}</span>
                                                        </span>
                                                    </td>
                                                    <td className="p-2 text-end">
                                                        <NumInput value={line.qty} onChange={(value) => updateLine(line.id, { qty: value })} ariaLabel={t("tc.qty")} width="w-24" />
                                                    </td>
                                                    <td className="p-2 text-end">
                                                        <NumInput value={line.unitCost} onChange={(value) => updateLine(line.id, { unitCost: value })} ariaLabel={t("tc.costPrice")} />
                                                    </td>
                                                    <td className="p-2 text-end">
                                                        <NumInput value={line.cbm} onChange={(value) => updateLine(line.id, { cbm: value })} ariaLabel={t("tc.cbmUnit")} width="w-24" className={line.cbm <= 0 ? "border-amber-400" : ""} />
                                                    </td>
                                                    <td className="p-2 text-end">
                                                        <NumInput value={line.weightKg} onChange={(value) => updateLine(line.id, { weightKg: value, weightEstimated: false })} ariaLabel={t("tc.weightUnit")} width="w-24" className={line.weightEstimated ? "border-sky-400 bg-sky-50" : line.weightKg <= 0 ? "border-amber-400" : ""} />
                                                    </td>
                                                    <td className="p-2 text-end tabular-nums">{formatNumber(line.qty * line.cbm, { maximumFractionDigits: 2 })}</td>
                                                    <td className="p-2 text-end tabular-nums">{money(row.stage1Unit + row.stage2Unit)}</td>
                                                    <td className="p-2 text-end font-semibold tabular-nums">{money(row.finalUnit)}</td>
                                                    <td className="p-2">
                                                        <button type="button" onClick={() => update({ lines: draft.lines.filter((item) => item.id !== line.id) })} aria-label={t("tc.removeLine")} className="flex h-9 w-9 items-center justify-center rounded-lg text-red-600 hover:bg-red-50">
                                                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                    <tfoot>
                                        <tr className="font-semibold">
                                            <td className="p-2">{t("common.total")}</td>
                                            <td className="p-2 text-end tabular-nums">{qtyText(result.totalQty)}</td>
                                            <td className="p-2" />
                                            <td className="p-2" />
                                            <td className="p-2 text-end tabular-nums">{formatNumber(result.totalWeightKg, { maximumFractionDigits: 0 })} kg</td>
                                            <td className="p-2 text-end tabular-nums">{formatNumber(result.totalCbm, { maximumFractionDigits: 2 })}</td>
                                            <td className="p-2" />
                                            <td className="p-2 text-end tabular-nums">{money(result.averageFinalUnit)}</td>
                                            <td className="p-2" />
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        )}
                        <p className="mt-2 text-xs text-(--ink-soft)">{t("tc.finalPriceHint")}</p>
                    </div>

                    {knownWeightCard}

                    <div className={card}>
                        <h2 className="font-display text-xl">{t("tc.stage1Fees")}</h2>
                        <p className="mt-1 text-xs text-(--ink-soft)">{t("tc.feesHint", { currency: draft.currency })}</p>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {stage1Applicable.map((fee) => (
                                <label key={fee.id} className="block">
                                    <span className="mb-1 block text-sm font-medium">
                                        {feeLabel(fee, locale)}
                                        {fee.perContainer ? <span className="ms-1 text-xs font-normal text-(--ink-soft)">{t("tc.perContainerTag")}</span> : null}
                                    </span>
                                    <NumInput width="w-full" suffix={draft.currency} value={draft.fees[fee.id] ?? 0} onChange={(value) => update({ fees: { ...draft.fees, [fee.id]: value } })} ariaLabel={feeLabel(fee, locale)} />
                                </label>
                            ))}
                        </div>
                        <ExtraFees stage={1} draft={draft} update={update} newFee={newFee} setNewFee={setNewFee} />
                    </div>

                    <div className={card}>
                        <h2 className="mb-3 font-display text-xl">{t("tc.containerLoading")}</h2>
                        <ContainerLoading fills={result.fills} lines={draft.lines} containerLabel={result.container?.label ?? ""} />
                        <p className="mt-3 text-sm text-(--ink-soft)">
                            {t("tc.containerSummary", { cbm: formatNumber(result.totalCbm, { maximumFractionDigits: 2 }), count: result.containerCount, type: result.container?.label ?? "" })}
                        </p>
                    </div>
                </div>
            ) : null}

            {tab === "stage2" ? (
                <div className="mt-4 space-y-4">
                    <div className={card}>
                        <label className="flex cursor-pointer items-center gap-3">
                            <input type="checkbox" checked={stage2On} onChange={(event) => updateStage2({ enabled: event.target.checked })} className="h-5 w-5 accent-(--brand)" />
                            <span>
                                <span className="block font-display text-xl">{t("tc.stage2Toggle")}</span>
                                <span className="block text-sm text-(--ink-soft)">{t("tc.stage2ToggleHint")}</span>
                            </span>
                        </label>
                    </div>

                    {stage2On ? (
                        <>
                            <div className={card}>
                                <p className="mb-2 text-sm font-semibold">{t("tc.customer")}</p>
                                <Select2
                                    value={draft.stage2.customerId ? String(draft.stage2.customerId) : ""}
                                    onChange={(value) => {
                                        const found = customers.find((customer) => String(customer.id) === value);
                                        updateStage2({ customerId: found ? found.id : null, customerName: found?.name ?? "" });
                                    }}
                                    options={[
                                        ...(draft.stage2.customerId && !customers.some((customer) => customer.id === draft.stage2.customerId) ? [{ value: String(draft.stage2.customerId), label: draft.stage2.customerName }] : []),
                                        ...customers.map((customer) => ({ value: String(customer.id), label: customer.name })),
                                    ]}
                                    placeholder={t("tc.customerPh")}
                                    loading={customersLoading}
                                />
                            </div>

                            <div className={card}>
                                <h2 className="font-display text-xl">{t("tc.stage2Fees")}</h2>
                                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                    {stage2Applicable.map((fee) => (
                                        <label key={fee.id} className="block">
                                            <span className="mb-1 block text-sm font-medium">{feeLabel(fee, locale)}</span>
                                            <NumInput width="w-full" suffix={draft.currency} value={draft.stage2.fees[fee.id] ?? 0} onChange={(value) => updateStage2({ fees: { ...draft.stage2.fees, [fee.id]: value } })} ariaLabel={feeLabel(fee, locale)} />
                                        </label>
                                    ))}
                                    <div className="sm:col-span-2 lg:col-span-3">
                                        <span className="mb-1 block text-sm font-medium">{t("tc.cargoRental")}</span>
                                        <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">
                                            <label className="block">
                                                <span className="mb-1 block text-xs text-(--ink-soft)">{t("tc.cargoVehicle")}</span>
                                                <select
                                                    value={draft.stage2.cargoVehicleId}
                                                    onChange={(event) => {
                                                        const vehicle = config.cargoVehicles.find((item) => item.id === event.target.value);
                                                        updateStage2({ cargoVehicleId: event.target.value, cargoRentalFee: vehicle && draft.stage2.cargoRentalFee === 0 ? vehicle.defaultFee : draft.stage2.cargoRentalFee });
                                                    }}
                                                    className={fieldClass}
                                                >
                                                    {config.cargoVehicles.map((vehicle) => (
                                                        <option key={vehicle.id} value={vehicle.id}>
                                                            {feeLabel(vehicle, locale)}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                            <label className="block">
                                                <span className="mb-1 block text-xs text-(--ink-soft)">{t("tc.rentalFee")}</span>
                                                <NumInput width="w-full" suffix={draft.currency} value={draft.stage2.cargoRentalFee} onChange={(value) => updateStage2({ cargoRentalFee: value })} ariaLabel={t("tc.rentalFee")} />
                                            </label>
                                        </div>
                                    </div>
                                </div>
                                <ExtraFees stage={2} draft={draft} update={update} newFee={newFee} setNewFee={setNewFee} />
                            </div>

                            <div className={card}>
                                <h2 className="font-display text-xl">{t("tc.delivery")}</h2>
                                <div className="mt-3">
                                    <Segmented<DeliveryMode>
                                        label={t("tc.delivery")}
                                        value={draft.stage2.deliveryMode}
                                        onChange={(value) => updateStage2({ deliveryMode: value })}
                                        options={[
                                            { value: "split", label: t("tc.delivery.split", { tons: config.borderMaxTons }) },
                                            { value: "fixed", label: t("tc.delivery.fixed") },
                                            { value: "none", label: t("tc.delivery.none") },
                                        ]}
                                    />
                                </div>
                                {draft.stage2.deliveryMode === "fixed" ? (
                                    <label className="mt-4 block max-w-xs">
                                        <span className="mb-1 block text-sm font-medium">{t("tc.fixedDeliveryFee")}</span>
                                        <NumInput width="w-full" value={draft.stage2.fixedDeliveryFee} onChange={(value) => updateStage2({ fixedDeliveryFee: value })} ariaLabel={t("tc.fixedDeliveryFee")} />
                                    </label>
                                ) : null}
                                {draft.stage2.deliveryMode === "split" ? (
                                    <div className="mt-4 space-y-4">
                                        <p className="text-sm text-(--ink-soft)">{t("tc.splitExplain", { tons: config.borderMaxTons })}</p>
                                        {knownWeightCard}
                                        {result.missingWeight > 0 ? (
                                            <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                                                {t("tc.missingWeight", { count: result.missingWeight })}
                                            </p>
                                        ) : null}
                                        <div className="grid gap-3 sm:grid-cols-3">
                                            <label className="block">
                                                <span className="mb-1 block text-sm font-medium">{t("tc.deliveryTruck")}</span>
                                                <select
                                                    value={draft.stage2.deliveryTruckId}
                                                    onChange={(event) => {
                                                        const next = config.deliveryTrucks.find((item) => item.id === event.target.value);
                                                        updateStage2({ deliveryTruckId: event.target.value, deliveryTruckFee: next ? next.fee : draft.stage2.deliveryTruckFee });
                                                    }}
                                                    className={fieldClass}
                                                >
                                                    {config.deliveryTrucks.map((item) => (
                                                        <option key={item.id} value={item.id}>
                                                            {feeLabel(item, locale)} · {item.capacityTons} t
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                            <label className="block">
                                                <span className="mb-1 block text-sm font-medium">{t("tc.borderFeeEach")}</span>
                                                <NumInput width="w-full" value={draft.stage2.borderShipmentFee} onChange={(value) => updateStage2({ borderShipmentFee: value })} ariaLabel={t("tc.borderFeeEach")} />
                                            </label>
                                            <label className="block">
                                                <span className="mb-1 block text-sm font-medium">{t("tc.truckFeeEach")}</span>
                                                <NumInput width="w-full" value={draft.stage2.deliveryTruckFee} onChange={(value) => updateStage2({ deliveryTruckFee: value })} ariaLabel={t("tc.truckFeeEach")} />
                                            </label>
                                        </div>
                                        <DeliverySplit shipments={result.shipments} groups={result.groups} borderMaxTons={config.borderMaxTons} truckLabel={truck ? feeLabel(truck, locale) : ""} truckCapacityTons={truck?.capacityTons ?? 0} />
                                    </div>
                                ) : null}
                            </div>
                        </>
                    ) : null}
                </div>
            ) : null}

            {tab === "summary" ? (
                <div className="mt-4 space-y-4">
                    <div className={card}>
                        <h2 className="font-display text-xl">{t("tc.costBreakdown")}</h2>
                        <table className="mt-3 w-full text-sm">
                            <tbody>
                                <SummaryRow label={t("tc.goodsCost")} value={`${money(result.totalCost)} ${draft.currency}`} />
                                {result.stage1Fees.map((fee) => (
                                    <SummaryRow key={fee.id} label={feeLabel(fee, locale)} note={fee.note} value={`${money(fee.amount)} ${draft.currency}`} indent />
                                ))}
                                <SummaryRow label={t("tc.stage1Total")} value={`${money(result.stage1Total)} ${draft.currency}`} bold />
                                {stage2On ? (
                                    <>
                                        {result.stage2Fees.map((fee) => (
                                            <SummaryRow key={fee.id} label={feeLabel(fee, locale)} note={fee.note} value={`${money(fee.amount)} ${draft.currency}`} indent />
                                        ))}
                                        <SummaryRow label={t("tc.stage2Total")} value={`${money(result.stage2Total)} ${draft.currency}`} bold />
                                    </>
                                ) : null}
                                <SummaryRow label={t("tc.grandTotal")} value={`${money(result.grandTotal)} ${draft.currency}`} bold highlight />
                                <SummaryRow label={t("tc.averageFinal")} value={`${money(result.averageFinalUnit)} ${draft.currency}`} bold highlight />
                            </tbody>
                        </table>
                        <p className="mt-3 text-xs text-(--ink-soft)">{t("tc.equalSplitNote", { fees: money(result.stage1PerUnit + result.stage2PerUnit, 4), currency: draft.currency })}</p>
                    </div>
                    <label className="block">
                        <span className="mb-1 block text-sm font-medium">{t("tc.notes")}</span>
                        <textarea value={draft.notes} onChange={(event) => update({ notes: event.target.value })} rows={3} className="w-full rounded-xl border border-(--line) bg-white p-3 text-sm outline-none focus:border-(--brand)" />
                    </label>
                    <button type="button" onClick={print} className="inline-flex h-12 items-center gap-2 rounded-xl bg-(--brand) px-5 text-sm font-semibold text-white">
                        <Printer className="h-4 w-4" aria-hidden="true" />
                        {t("tc.printPdf")}
                    </button>
                </div>
            ) : null}
        </section>
    );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
    return (
        <div className={`rounded-xl border px-3 py-2 ${strong ? "border-(--brand) bg-(--brand-soft)" : "border-(--line) bg-(--card)"}`}>
            <p className="text-xs text-(--ink-soft)">{label}</p>
            <p className="truncate text-sm font-semibold tabular-nums sm:text-base">{value}</p>
        </div>
    );
}

function SummaryRow({ label, value, note, bold, indent, highlight }: { label: string; value: string; note?: string; bold?: boolean; indent?: boolean; highlight?: boolean }) {
    return (
        <tr className={`border-b border-(--line) last:border-0 ${highlight ? "bg-(--brand-soft)" : ""}`}>
            <td className={`p-2 ${bold ? "font-semibold" : ""} ${indent ? "ps-6 text-(--ink-soft)" : ""}`}>
                {label}
                {note ? <span className="ms-2 text-xs text-(--ink-soft)">({note})</span> : null}
            </td>
            <td className={`p-2 text-end tabular-nums ${bold ? "font-semibold" : ""}`}>{value}</td>
        </tr>
    );
}

/** One-off fees for this order only, outside the configured list. */
function ExtraFees({
    stage,
    draft,
    update,
    newFee,
    setNewFee,
}: {
    stage: 1 | 2;
    draft: TransitOrderInput;
    update: (patch: Partial<TransitOrderInput>) => void;
    newFee: { label: string; amount: number };
    setNewFee: (next: { label: string; amount: number }) => void;
}) {
    const { t } = useI18n();
    const mine = draft.extraFees.filter((fee) => fee.stage === stage);
    const row = "grid grid-cols-[1fr_9rem_2.75rem] items-center gap-2 sm:grid-cols-[1fr_12rem_2.75rem]";
    return (
        <div className="mt-4 border-t border-(--line) pt-3">
            <p className="text-sm font-semibold">{t("tc.extraFees")}</p>
            <p className="mb-2 text-xs text-(--ink-soft)">{t("tc.extraFeesHint")}</p>
            <div className={`${row} mb-1 text-xs text-(--ink-soft)`}>
                <span>{t("tc.feeName")}</span>
                <span>{t("tc.amount")}</span>
                <span />
            </div>
            {mine.map((fee) => (
                <div key={fee.id} className={`${row} mb-2`}>
                    <input value={fee.label} onChange={(event) => update({ extraFees: draft.extraFees.map((item) => (item.id === fee.id ? { ...item, label: event.target.value } : item)) })} aria-label={t("tc.feeName")} className={fieldClass} />
                    <NumInput width="w-full" suffix={draft.currency} value={fee.amount} onChange={(value) => update({ extraFees: draft.extraFees.map((item) => (item.id === fee.id ? { ...item, amount: value } : item)) })} ariaLabel={t("tc.amount")} />
                    <button type="button" onClick={() => update({ extraFees: draft.extraFees.filter((item) => item.id !== fee.id) })} aria-label={t("common.delete")} className="flex h-11 w-11 items-center justify-center rounded-xl text-red-600 hover:bg-red-50">
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                </div>
            ))}
            <div className={row}>
                <input value={newFee.label} onChange={(event) => setNewFee({ ...newFee, label: event.target.value })} placeholder={t("tc.feeNamePh")} aria-label={t("tc.feeName")} className={fieldClass} />
                <NumInput width="w-full" suffix={draft.currency} value={newFee.amount} onChange={(value) => setNewFee({ ...newFee, amount: value })} ariaLabel={t("tc.amount")} />
                <button
                    type="button"
                    disabled={!newFee.label.trim()}
                    onClick={() => {
                        update({ extraFees: [...draft.extraFees, { id: uid(), label: newFee.label.trim(), amount: newFee.amount, stage }] });
                        setNewFee({ label: "", amount: 0 });
                    }}
                    aria-label={t("tc.addFee")}
                    title={t("tc.addFee")}
                    className="flex h-11 w-11 items-center justify-center rounded-xl bg-(--ink) text-white disabled:opacity-40"
                >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
            </div>
        </div>
    );
}
