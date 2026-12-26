"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2 } from "lucide-react";
import { getCarServiceConfig, listCompanyPricelists, saveCarServiceConfig } from "@/lib/client-car-service";
import { getCompanies, getProducts } from "@/lib/client-odoo";
import { STEP_DESCRIPTIONS, normalizeCompanyName, type CarServiceConfig, type ServiceItem } from "@/lib/car-service-types";

const box = "rounded-2xl border border-(--line) bg-(--card) p-4";
const field = "h-12 w-full rounded-xl border border-(--line) bg-white px-3 text-base outline-none focus:border-(--brand) disabled:bg-(--chip)";
const iconBtn = "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-(--line) bg-white active:bg-(--chip) disabled:opacity-30";

function move<T>(list: T[], index: number, delta: number): T[] {
    const target = index + delta;
    if (target < 0 || target >= list.length) return list;
    const copy = [...list];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    return copy;
}

const TABS = [
    { key: "steps", label: "Steps" },
    { key: "services", label: "Services & prices" },
    { key: "inspection", label: "Inspection" },
    { key: "branches", label: "Branches" },
    { key: "general", label: "General" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;

function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            disabled={disabled}
            onClick={() => onChange(!checked)}
            className={`flex h-11 items-center gap-2 rounded-xl border px-3 text-sm font-medium disabled:opacity-60 ${checked ? "border-(--brand) bg-(--brand-soft)" : "border-(--line) bg-white"}`}
        >
            <span className={`h-5 w-9 rounded-full p-0.5 transition ${checked ? "bg-(--brand)" : "bg-neutral-300"}`}>
                <span className={`block h-4 w-4 rounded-full bg-white transition ${checked ? "translate-x-4" : ""}`} />
            </span>
            {label}
        </button>
    );
}

export default function CarServiceConfigPage() {
    const [config, setConfig] = useState<CarServiceConfig | null>(null);
    const [canEdit, setCanEdit] = useState(false);
    const [companies, setCompanies] = useState<Array<{ id: number; name: string }>>([]);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);
    const [saving, setSaving] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [tab, setTab] = useState<TabKey>("steps");
    const [pricelists, setPricelists] = useState<Array<{ id: number; name: string; currency: string }>>([]);

    useEffect(() => {
        let cancelled = false;
        Promise.all([getCarServiceConfig(), getCompanies().catch(() => ({ companies: [] }))])
            .then(([data, companyData]) => {
                if (cancelled) return;
                const match = data.config.companyId
                    ? null
                    : companyData.companies.find((company) => normalizeCompanyName(company.name) === normalizeCompanyName(data.config.companyName));
                setConfig(match ? { ...data.config, companyId: match.id, companyName: match.name } : data.config);
                // Found by name: ask the admin to save so the link is stored.
                if (match && data.canEdit) setDirty(true);
                setCanEdit(data.canEdit);
                setCompanies(companyData.companies);
            })
            .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Could not load the configuration."));
        // The pricelists need the company to be found in Odoo; without it the list stays empty and the automatic choice applies.
        listCompanyPricelists()
            .then((data) => !cancelled && setPricelists(data.pricelists))
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, []);

    function change(update: (previous: CarServiceConfig) => CarServiceConfig) {
        setConfig((previous) => (previous ? update(previous) : previous));
        setDirty(true);
        setSaved(false);
    }

    async function save() {
        if (!config) return;
        setSaving(true);
        setError(null);
        try {
            setConfig((await saveCarServiceConfig(config)).config);
            setDirty(false);
            setSaved(true);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not save.");
        } finally {
            setSaving(false);
        }
    }

    if (error && !config) return <p className="text-sm text-red-600">{error}</p>;
    if (!config) return <p className="text-sm text-(--ink-soft)">Loading...</p>;

    const disabled = !canEdit;
    const updateService = (id: string, patch: Partial<ServiceItem>) => change((c) => ({ ...c, services: c.services.map((service) => (service.id === id ? { ...service, ...patch } : service)) }));

    return (
        <section className="mx-auto max-w-3xl space-y-6 pb-28">
            <Link href="/car-service" className="inline-flex items-center gap-1 text-sm text-(--ink-soft)">
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Car Service
            </Link>
            <h1 className="font-display text-3xl">Config</h1>
            {disabled ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Only an admin can change these settings.</p> : null}

            <div role="tablist" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                {TABS.map((item) => (
                    <button
                        key={item.key}
                        type="button"
                        role="tab"
                        aria-selected={tab === item.key}
                        onClick={() => setTab(item.key)}
                        className={`h-12 shrink-0 rounded-full border px-5 text-sm font-semibold ${tab === item.key ? "border-(--ink) bg-(--ink) text-white" : "border-(--line) bg-white"}`}
                    >
                        {item.label}
                    </button>
                ))}
            </div>

            {tab === "steps" ? (
                <div className="space-y-6">
            <div className={box}>
                <h2 className="font-display text-xl">Job order steps</h2>
                <p className="mt-1 text-sm text-(--ink-soft)">Reorder the steps, switch them off, or make them mandatory. Customer and Vehicle are always required.</p>
                <ul className="mt-3 space-y-3">
                    {config.steps.map((step, index) => {
                        const locked = step.id === "customer" || step.id === "vehicle";
                        return (
                            <li key={step.id} className="rounded-xl border border-(--line) p-3">
                                <div className="flex items-center gap-2">
                                    <div className="flex flex-col gap-1">
                                        <button type="button" aria-label="Move up" disabled={disabled || index === 0} onClick={() => change((c) => ({ ...c, steps: move(c.steps, index, -1) }))} className={iconBtn}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                                        <button type="button" aria-label="Move down" disabled={disabled || index === config.steps.length - 1} onClick={() => change((c) => ({ ...c, steps: move(c.steps, index, 1) }))} className={iconBtn}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <input value={step.label} disabled={disabled} onChange={(event) => change((c) => ({ ...c, steps: c.steps.map((item) => (item.id === step.id ? { ...item, label: event.target.value } : item)) }))} className={field} />
                                        <p className="mt-1 text-xs text-(--ink-soft)">{STEP_DESCRIPTIONS[step.id]}</p>
                                    </div>
                                </div>
                                <div className="mt-2 flex flex-wrap gap-2">
                                    <Toggle label="Show" checked={step.enabled || locked} disabled={disabled || locked} onChange={(enabled) => change((c) => ({ ...c, steps: c.steps.map((item) => (item.id === step.id ? { ...item, enabled } : item)) }))} />
                                    <Toggle label="Mandatory" checked={step.mandatory || locked} disabled={disabled || locked} onChange={(mandatory) => change((c) => ({ ...c, steps: c.steps.map((item) => (item.id === step.id ? { ...item, mandatory } : item)) }))} />
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </div>
                </div>
            ) : null}

            {tab === "services" ? (
                <div className="space-y-6">
            <div className={box}>
                <h2 className="font-display text-xl">Services and work prices</h2>
                <p className="mt-1 text-sm text-(--ink-soft)">This price is filled in when the technician picks the service (it can still be changed on the job). VAT is added on top. Link a service to an Odoo product so it goes onto the sales order.</p>
                <ul className="mt-3 space-y-3">
                    {config.services.map((service, index) => (
                        <li key={service.id} className="space-y-2 rounded-xl border border-(--line) p-3">
                            <div className="flex items-center gap-2">
                                <div className="flex flex-col gap-1">
                                    <button type="button" aria-label="Move up" disabled={disabled || index === 0} onClick={() => change((c) => ({ ...c, services: move(c.services, index, -1) }))} className={iconBtn}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                                    <button type="button" aria-label="Move down" disabled={disabled || index === config.services.length - 1} onClick={() => change((c) => ({ ...c, services: move(c.services, index, 1) }))} className={iconBtn}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
                                </div>
                                <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[1fr_11rem]">
                                    <label className="block text-xs font-medium text-(--ink-soft)">Service
                                        <input value={service.label} disabled={disabled} onChange={(event) => updateService(service.id, { label: event.target.value })} placeholder="Service name" className={`${field} mt-1 text-(--ink)`} />
                                    </label>
                                    <label className="block text-xs font-medium text-(--ink-soft)">Price (AED, before VAT)
                                        <input type="number" inputMode="decimal" min={0} step="0.01" value={service.price} disabled={disabled} onChange={(event) => updateService(service.id, { price: Math.max(0, Number(event.target.value) || 0) })} className={`${field} mt-1 text-(--ink) ${service.active && service.price <= 0 ? "border-amber-400" : ""}`} />
                                    </label>
                                </div>
                            </div>
                            <OdooProductPicker service={service} disabled={disabled} onPick={(product) => updateService(service.id, { odooProductId: product?.id ?? null, odooProductName: product?.name ?? "" })} />
                            <div className="flex flex-wrap gap-2">
                                <Toggle label="Available" checked={service.active} disabled={disabled} onChange={(active) => updateService(service.id, { active })} />
                                <button type="button" disabled={disabled} onClick={() => change((c) => ({ ...c, services: c.services.filter((item) => item.id !== service.id) }))} className="flex h-11 items-center gap-2 rounded-xl border border-red-200 px-3 text-sm font-medium text-red-700 disabled:opacity-40"><Trash2 className="h-4 w-4" aria-hidden="true" /> Delete</button>
                            </div>
                        </li>
                    ))}
                </ul>
                <button type="button" disabled={disabled} onClick={() => change((c) => ({ ...c, services: [...c.services, { id: newId("svc"), label: "", price: 0, odooProductId: null, active: true }] }))} className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-(--ink-soft) text-sm font-semibold disabled:opacity-40"><Plus className="h-4 w-4" aria-hidden="true" /> Add service</button>
            </div>
                </div>
            ) : null}

            {tab === "inspection" ? (
                <div className="space-y-6">
            <div className={box}>
                <h2 className="font-display text-xl">Inspection checklist</h2>
                <ul className="mt-3 space-y-2">
                    {config.checklist.map((item, index) => (
                        <li key={item.id} className="flex items-center gap-2">
                            <button type="button" aria-label="Move up" disabled={disabled || index === 0} onClick={() => change((c) => ({ ...c, checklist: move(c.checklist, index, -1) }))} className={iconBtn}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                            <input value={item.label} disabled={disabled} onChange={(event) => change((c) => ({ ...c, checklist: c.checklist.map((entry) => (entry.id === item.id ? { ...entry, label: event.target.value } : entry)) }))} className={field} />
                            <Toggle label="On" checked={item.active} disabled={disabled} onChange={(active) => change((c) => ({ ...c, checklist: c.checklist.map((entry) => (entry.id === item.id ? { ...entry, active } : entry)) }))} />
                            <button type="button" aria-label="Delete" disabled={disabled} onClick={() => change((c) => ({ ...c, checklist: c.checklist.filter((entry) => entry.id !== item.id) }))} className={`${iconBtn} text-red-700`}><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
                        </li>
                    ))}
                </ul>
                <button type="button" disabled={disabled} onClick={() => change((c) => ({ ...c, checklist: [...c.checklist, { id: newId("chk"), label: "", active: true }] }))} className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-(--ink-soft) text-sm font-semibold disabled:opacity-40"><Plus className="h-4 w-4" aria-hidden="true" /> Add item</button>
            </div>
                </div>
            ) : null}

            {tab === "branches" ? (
                <div className="space-y-6">
            <div className={box}>
                <h2 className="font-display text-xl">Branches</h2>
                <p className="mt-1 text-sm text-(--ink-soft)">The technician picks the branch on the first step (skipped when there is only one). The details are printed on the job card.</p>
                <ul className="mt-3 space-y-3">
                    {config.shops.map((shop, index) => {
                        const update = (patch: Partial<typeof shop>) => change((c) => ({ ...c, shops: c.shops.map((item) => (item.id === shop.id ? { ...item, ...patch } : item)) }));
                        return (
                            <li key={shop.id} className="space-y-2 rounded-xl border border-(--line) p-3">
                                <div className="flex items-center gap-2">
                                    <div className="flex flex-col gap-1">
                                        <button type="button" aria-label="Move up" disabled={disabled || index === 0} onClick={() => change((c) => ({ ...c, shops: move(c.shops, index, -1) }))} className={iconBtn}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                                        <button type="button" aria-label="Move down" disabled={disabled || index === config.shops.length - 1} onClick={() => change((c) => ({ ...c, shops: move(c.shops, index, 1) }))} className={iconBtn}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
                                    </div>
                                    <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                                        <input value={shop.name} disabled={disabled} onChange={(event) => update({ name: event.target.value })} placeholder="Branch name" className={`${field} sm:col-span-2`} />
                                        <input value={shop.phone} disabled={disabled} onChange={(event) => update({ phone: event.target.value })} placeholder="Phone" className={field} />
                                        <input value={shop.trn} disabled={disabled} onChange={(event) => update({ trn: event.target.value })} placeholder="TRN (tax number)" className={field} />
                                        <input value={shop.address} disabled={disabled} onChange={(event) => update({ address: event.target.value })} placeholder="Address" className={`${field} sm:col-span-2`} />
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    disabled={disabled || config.shops.length <= 1}
                                    onClick={() => change((c) => ({ ...c, shops: c.shops.filter((item) => item.id !== shop.id) }))}
                                    className="flex h-11 items-center gap-2 rounded-xl border border-red-200 px-3 text-sm font-medium text-red-700 disabled:opacity-40"
                                >
                                    <Trash2 className="h-4 w-4" aria-hidden="true" /> {config.shops.length <= 1 ? "Delete (keep at least one)" : "Delete branch"}
                                </button>
                            </li>
                        );
                    })}
                </ul>
                <button type="button" disabled={disabled} onClick={() => change((c) => ({ ...c, shops: [...c.shops, { id: newId("branch"), name: "", phone: "", address: "", trn: "" }] }))} className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-(--ink-soft) text-sm font-semibold disabled:opacity-40"><Plus className="h-4 w-4" aria-hidden="true" /> Add branch</button>
            </div>
                </div>
            ) : null}

            {tab === "general" ? (
                <div className="space-y-6">
            <div className={box}>
                <h2 className="font-display text-xl">Company and tire prices</h2>
                <p className="mt-1 text-sm text-(--ink-soft)">Car Service only opens while this company is active in the company selector, and sales orders are created in it.</p>
                <select
                    value={config.companyId ?? ""}
                    disabled={disabled}
                    onChange={(event) => {
                        const id = event.target.value ? Number(event.target.value) : null;
                        change((c) => ({ ...c, companyId: id, companyName: companies.find((company) => company.id === id)?.name ?? c.companyName }));
                    }}
                    className={`${field} mt-3`}
                >
                    <option value="">{config.companyName} (not linked yet)</option>
                    {companies.map((company) => (<option key={company.id} value={company.id}>{company.name}</option>))}
                </select>
                <label className="mt-4 block text-sm font-medium">Tire price list
                    <select
                        value={config.pricelistId ?? ""}
                        disabled={disabled}
                        onChange={(event) => {
                            const id = event.target.value ? Number(event.target.value) : null;
                            change((c) => ({ ...c, pricelistId: id, pricelistName: pricelists.find((list) => list.id === id)?.name ?? "" }));
                        }}
                        className={`${field} mt-1`}
                    >
                        <option value="">Automatic: the company&apos;s Retail pricelist</option>
                        {pricelists.map((list) => (<option key={list.id} value={list.id}>{list.name}{list.currency ? ` (${list.currency})` : ""}</option>))}
                    </select>
                    <span className="mt-1 block text-xs text-(--ink-soft)">Tire prices on a job come from this list (its fixed prices), never from the product&apos;s sales price.</span>
                </label>
            </div>

            <div className={box}>
                <h2 className="font-display text-xl">Pricing and messages</h2>
                <label className="mt-3 block text-sm font-medium">VAT %
                    <input type="number" inputMode="decimal" min={0} max={100} value={config.vatPercent} disabled={disabled} onChange={(event) => change((c) => ({ ...c, vatPercent: Number(event.target.value) || 0 }))} className={`${field} mt-1`} />
                </label>
                <label className="mt-3 block text-sm font-medium">WhatsApp message
                    <textarea value={config.whatsappMessage} disabled={disabled} rows={4} onChange={(event) => change((c) => ({ ...c, whatsappMessage: event.target.value }))} className="mt-1 w-full rounded-xl border border-(--line) bg-white p-3 text-base outline-none focus:border-(--brand)" />
                    <span className="mt-1 block text-xs text-(--ink-soft)">Use {"{customer}"}, {"{plate}"}, {"{number}"} and {"{shop}"}. The job card is sent as an image, never as a link.</span>
                </label>
            </div>
                </div>
            ) : null}

            {canEdit ? (
                <div className="fixed inset-x-0 bottom-0 z-30 border-t border-(--line) bg-(--card)/95 p-3 backdrop-blur">
                    <div className="mx-auto flex max-w-3xl items-center gap-3">
                        <p className="min-w-0 flex-1 text-sm">{error ? <span className="text-red-600">{error}</span> : saved ? <span className="text-emerald-700">Saved.</span> : dirty ? "Unsaved changes" : ""}</p>
                        <button type="button" onClick={() => void save()} disabled={saving || !dirty} className="h-14 rounded-2xl bg-(--brand) px-8 text-base font-semibold text-white disabled:opacity-50">{saving ? "Saving..." : "Save"}</button>
                    </div>
                </div>
            ) : null}
        </section>
    );
}

function OdooProductPicker({ service, disabled, onPick }: { service: ServiceItem; disabled: boolean; onPick: (product: { id: number; name: string } | null) => void }) {
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<Array<{ id: number; name: string }>>([]);
    const request = useRef(0);

    function search(text: string) {
        setQuery(text);
        const id = ++request.current;
        if (text.trim().length < 2) return setResults([]);
        window.setTimeout(() => {
            if (id !== request.current) return;
            void getProducts({ query: text.trim(), limit: 8 })
                .then((data) => id === request.current && setResults(data.products))
                .catch(() => id === request.current && setResults([]));
        }, 300);
    }

    return (
        <div>
            <p className="text-xs text-(--ink-soft)">
                Odoo product:{" "}
                {service.odooProductId ? (
                    <>
                        <span className="font-medium text-(--ink)">{service.odooProductName || `#${service.odooProductId}`}</span>{" "}
                        <button type="button" disabled={disabled} onClick={() => onPick(null)} className="underline disabled:opacity-40">remove</button>
                    </>
                ) : (
                    "not linked (left off the sales order)"
                )}
            </p>
            <input value={query} disabled={disabled} onChange={(event) => search(event.target.value)} placeholder="Search an Odoo service product to link" className={`${field} mt-1`} />
            {results.length > 0 ? (
                <ul className="mt-1 overflow-hidden rounded-xl border border-(--line) bg-white">
                    {results.map((product) => (
                        <li key={product.id}>
                            <button type="button" onClick={() => { onPick(product); setQuery(""); setResults([]); }} className="w-full px-3 py-3 text-left text-sm active:bg-(--chip)">{product.name}</button>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
}
