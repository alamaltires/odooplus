"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Loader2, Search, Trash2 } from "lucide-react";
import { addJobPhoto, createJobOrder, editJobOrder, getCarServiceConfig, getRetailPrices, lookupPreviousJob } from "@/lib/client-car-service";
import { PhotoManager } from "@/components/car-service/photos";
import { searchSalesStock } from "@/lib/client-odoo";
import {
    EMIRATES,
    buildPlate,
    computeTotals,
    isValidPhone,
    normalizePhone,
    type CarServiceConfig,
    type JobCheck,
    type JobOrder,
    type JobPhoto,
    type JobService,
    type JobTire,
    type StepKind,
} from "@/lib/car-service-types";
import { Field, PriceInput, QtyStepper, inputClass, useMoney } from "@/components/car-service/ui";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";

const DRAFT_KEY = "car-service:draft:v1";
const COMMON_MAKES = ["Toyota", "Nissan", "Honda", "Hyundai", "Kia", "Mitsubishi", "Mazda", "Ford", "Chevrolet", "Lexus", "Mercedes-Benz", "BMW", "Audi", "Land Rover", "Volkswagen", "Suzuki", "Isuzu", "Jeep", "GMC", "Porsche"];

type Draft = {
    shopId: string;
    name: string;
    phone: string;
    emirate: string;
    plateCode: string;
    plateNumber: string;
    make: string;
    model: string;
    year: string;
    odometer: string;
    services: JobService[];
    tires: JobTire[];
    checks: JobCheck[];
    notes: string;
    nextServiceDate: string;
    nextServiceKm: string;
};

const EMPTY_DRAFT: Draft = {
    shopId: "",
    name: "",
    phone: "",
    emirate: "Dubai",
    plateCode: "",
    plateNumber: "",
    make: "",
    model: "",
    year: "",
    odometer: "",
    services: [],
    tires: [],
    checks: [],
    notes: "",
    nextServiceDate: "",
    nextServiceKm: "",
};

function draftFromOrder(order: JobOrder): Partial<Draft> {
    return {
        shopId: order.shop.id,
        name: order.customer.name,
        phone: order.customer.phone,
        emirate: order.vehicle.emirate,
        plateCode: order.vehicle.plateCode,
        plateNumber: order.vehicle.plateNumber,
        make: order.vehicle.make,
        model: order.vehicle.model,
        year: order.vehicle.year,
        odometer: order.vehicle.odometer === null ? "" : String(order.vehicle.odometer),
        services: order.services,
        tires: order.tires,
        checks: order.checks,
        notes: order.notes,
        nextServiceDate: order.nextServiceDate,
        nextServiceKm: order.nextServiceKm === null ? "" : String(order.nextServiceKm),
    };
}

type StockHit = { productId: number; name: string; brand: string; sku: string; available: number; price: number; priced: boolean };

/** The job order steps: used to register a new job (no `order`) and to reopen a saved one for editing (`order`). */
export function JobWizard({ order }: { order?: JobOrder }) {
    const { t, formatNumber } = useI18n();
    const money = useMoney();
    const router = useRouter();
    const editing = Boolean(order);
    const [photos, setPhotos] = useState<JobPhoto[]>([]);
    const [config, setConfig] = useState<CarServiceConfig | null>(null);
    const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
    const [stepIndex, setStepIndex] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const loaded = useRef(false);

    useEffect(() => {
        let cancelled = false;
        getCarServiceConfig()
            .then(({ config: loadedConfig }) => {
                if (cancelled) return;
                let saved: Partial<Draft> = {};
                if (order) {
                    saved = draftFromOrder(order);
                } else {
                    try {
                        saved = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "{}") as Partial<Draft>;
                    } catch {
                        // a broken draft is simply ignored
                    }
                }
                const base = { ...EMPTY_DRAFT, ...saved };
                if (!loadedConfig.shops.some((shop) => shop.id === base.shopId)) base.shopId = loadedConfig.shops.length === 1 ? loadedConfig.shops[0].id : "";
                // Keep the checklist in line with Config: new items appear, removed ones go, answers are kept.
                base.checks = loadedConfig.checklist.filter((item) => item.active).map((item) => ({ id: item.id, label: item.label, result: base.checks.find((check) => check.id === item.id)?.result ?? "" }));
                setConfig(loadedConfig);
                setDraft(base);
                loaded.current = true;
            })
            .catch((err) => !cancelled && setLoadError(err instanceof Error ? err.message : t("cs.w.loadFailed")));
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // The draft survives a refresh or a phone call: the technician never loses what was typed.
    useEffect(() => {
        if (!loaded.current || editing) return;
        try {
            window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
        } catch {
            // storage full or blocked: carry on without a draft
        }
    }, [draft, editing]);

    const steps = useMemo(() => {
        if (!config) return [];
        return config.steps.filter((step) => step.enabled && (step.id !== "company" || config.shops.length > 1));
    }, [config]);
    const total = steps.length + 1; // + review
    const isReview = stepIndex >= steps.length;
    const current = isReview ? null : steps[stepIndex];

    const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((previous) => ({ ...previous, [key]: value }));

    function validate(kind: StepKind, mandatory: boolean): string | null {
        switch (kind) {
            case "company":
                return draft.shopId ? null : t("cs.w.chooseBranch");
            case "customer":
                if (!draft.name.trim()) return t("cs.w.enterName");
                if (!isValidPhone(draft.phone)) return t("cs.w.validPhone");
                return null;
            case "vehicle":
                return draft.plateNumber.trim() ? null : t("cs.w.enterPlate");
            case "photos":
                return mandatory && !editing && photos.length === 0 ? t("cs.w.photoRequired") : null;
            case "services":
                return mandatory && draft.services.length === 0 ? t("cs.w.serviceRequired") : null;
            case "tires":
                return mandatory && draft.tires.length === 0 ? t("cs.w.tireRequired") : null;
            case "inspection":
                return mandatory && draft.checks.some((check) => !check.result) ? t("cs.w.answerAll") : null;
            case "notes":
                return mandatory && !draft.notes.trim() ? t("cs.w.noteRequired") : null;
        }
    }

    function next() {
        if (current) {
            const problem = validate(current.id, current.mandatory);
            if (problem) return setError(problem);
        }
        setError(null);
        setStepIndex((index) => Math.min(index + 1, steps.length));
        window.scrollTo({ top: 0 });
    }

    function back() {
        setError(null);
        setStepIndex((index) => Math.max(0, index - 1));
        window.scrollTo({ top: 0 });
    }

    async function save() {
        if (!config) return;
        // Customer and vehicle are always required, whatever the steps are set to.
        const problem = validate("customer", true) ?? validate("vehicle", true) ?? (draft.shopId || config.shops.length === 1 ? null : t("cs.w.chooseBranch"));
        if (problem) return setError(problem);
        if (draft.services.length === 0 && draft.tires.length === 0) return setError(t("cs.w.addOne"));
        setSaving(true);
        setError(null);
        try {
            const payload = {
                shopId: draft.shopId || config.shops[0].id,
                customer: { name: draft.name.trim(), phone: normalizePhone(draft.phone), odooCustomerId: null, odooCustomerName: "" },
                vehicle: {
                    emirate: draft.emirate,
                    plateCode: draft.plateCode,
                    plateNumber: draft.plateNumber,
                    plate: buildPlate(draft),
                    make: draft.make,
                    model: draft.model,
                    year: draft.year,
                    odometer: draft.odometer ? Number(draft.odometer) : null,
                },
                services: draft.services,
                tires: draft.tires,
                checks: draft.checks,
                notes: draft.notes,
                nextServiceDate: draft.nextServiceDate,
                nextServiceKm: draft.nextServiceKm ? Number(draft.nextServiceKm) : null,
            };
            const { order: saved } = order ? await editJobOrder(order.id, payload) : await createJobOrder(payload);
            let failedPhotos = 0;
            for (const photo of order ? [] : photos) {
                try {
                    await addJobPhoto(saved.id, photo.dataUrl);
                } catch {
                    failedPhotos += 1;
                }
            }
            if (!editing) window.localStorage.removeItem(DRAFT_KEY);
            // The job order is saved either way, so go on to it; a failed photo is reported there.
            router.replace(`/car-service/orders/${saved.id}${failedPhotos ? `?photoErrors=${failedPhotos}` : ""}`);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("cs.w.saveFailed"));
            setSaving(false);
        }
    }

    function startOver() {
        if (editing) return;
        window.localStorage.removeItem(DRAFT_KEY);
        setDraft({ ...EMPTY_DRAFT, shopId: config?.shops.length === 1 ? config.shops[0].id : "", checks: draft.checks.map((check) => ({ ...check, result: "" })) });
        setStepIndex(0);
        setError(null);
    }

    if (loadError) return <p className="text-sm text-red-600">{loadError}</p>;
    if (!config) return <p className="text-sm text-(--ink-soft)">{t("common.loading")}</p>;

    const vatPercent = config.vatPercent;
    const totals = computeTotals(draft.services, draft.tires, vatPercent);
    const title = isReview ? (editing ? t("cs.w.reviewOrder", { number: order?.number ?? "" }) : t("cs.w.review")) : current?.label ?? "";

    return (
        <section className="mx-auto max-w-2xl pb-28">
            <div className="flex items-center justify-between">
                <Link href={order ? `/car-service/orders/${order.id}` : "/car-service"} className="inline-flex items-center gap-1 text-sm text-(--ink-soft)">
                    <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" /> {order ? t("cs.w.cancelChanges") : t("cs.app")}
                </Link>
                {editing ? null : <button type="button" onClick={startOver} className="text-sm text-(--ink-soft) underline">{t("cs.w.startOver")}</button>}
            </div>

            <div className="mt-3">
                <div className="flex gap-1.5" aria-hidden="true">
                    {Array.from({ length: total }).map((_, index) => (
                        <span key={index} className={`h-1.5 flex-1 rounded-full ${index <= stepIndex ? "bg-(--brand)" : "bg-(--chip)"}`} />
                    ))}
                </div>
                <p className="mt-2 text-xs text-(--ink-soft)">{t("cs.w.step", { current: formatNumber(stepIndex + 1), total: formatNumber(total) })}{current && !current.mandatory ? t("cs.w.optional") : ""}</p>
                <h1 className="font-display text-3xl">{title}</h1>
            </div>

            <div className="mt-5 space-y-4">
                {current?.id === "company" ? (
                    <div className="grid gap-3">
                        {config.shops.map((shop) => (
                            <button
                                key={shop.id}
                                type="button"
                                onClick={() => set("shopId", shop.id)}
                                className={`flex min-h-20 items-center justify-between rounded-2xl border-2 p-5 text-start text-lg font-semibold ${draft.shopId === shop.id ? "border-(--brand) bg-(--brand-soft)" : "border-(--line) bg-white"}`}
                            >
                                {shop.name}
                                {draft.shopId === shop.id ? <Check className="h-6 w-6 text-(--brand)" aria-hidden="true" /> : null}
                            </button>
                        ))}
                    </div>
                ) : null}

                {current?.id === "customer" ? <CustomerStep draft={draft} set={set} setDraft={setDraft} /> : null}
                {current?.id === "vehicle" ? <VehicleStep draft={draft} set={set} setDraft={setDraft} /> : null}
                {current?.id === "photos" ? <PhotoManager {...(order ? { orderId: order.id } : { local: photos, onLocalChange: setPhotos })} /> : null}
                {current?.id === "services" ? <ServicesStep config={config} draft={draft} set={set} /> : null}
                {current?.id === "tires" ? <TiresStep draft={draft} set={set} companyId={config.companyId} /> : null}
                {current?.id === "inspection" ? <InspectionStep draft={draft} set={set} /> : null}
                {current?.id === "notes" ? (
                    <>
                        <Field label={t("cs.w.notes")}>
                            <textarea value={draft.notes} onChange={(event) => set("notes", event.target.value)} rows={5} className="w-full rounded-xl border border-(--line) bg-white p-4 text-base outline-none focus:border-(--brand)" />
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field label={t("cs.w.nextDate")} hint={t("cs.w.nextDateHint")}>
                                <input type="date" value={draft.nextServiceDate} onChange={(event) => set("nextServiceDate", event.target.value)} className={inputClass} />
                            </Field>
                            <Field label={t("cs.w.nextKm")}>
                                <input type="number" inputMode="numeric" value={draft.nextServiceKm} onChange={(event) => set("nextServiceKm", event.target.value)} className={inputClass} />
                            </Field>
                        </div>
                    </>
                ) : null}

                {isReview ? (
                    <div className="space-y-4">
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-4 text-sm">
                            <p className="text-lg font-bold">{buildPlate(draft)}</p>
                            <p>{[draft.make, draft.model, draft.year].filter(Boolean).join(" ")}</p>
                            <p className="mt-1">{draft.name} · +{normalizePhone(draft.phone)}</p>
                        </div>
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-4">
                            {draft.services.length + draft.tires.length === 0 ? <p className="text-sm text-red-600">{t("cs.w.noLines")}</p> : null}
                            <ul className="divide-y divide-(--line) text-sm">
                                {draft.services.map((line) => (
                                    <li key={line.serviceId} className="flex justify-between gap-3 py-2"><span>{line.qty} × {line.label}</span><span className="tabular-nums">{money(line.qty * line.price)}</span></li>
                                ))}
                                {draft.tires.map((line) => (
                                    <li key={line.productId} className="flex justify-between gap-3 py-2"><span>{line.qty} × {line.name}</span><span className="tabular-nums">{money(line.qty * line.price)}</span></li>
                                ))}
                            </ul>
                            <dl className="mt-3 space-y-1 border-t border-(--line) pt-3 text-sm">
                                <div className="flex justify-between"><dt>{t("cs.w.subtotal")}</dt><dd className="tabular-nums">{t("cs.aed")} {money(totals.subtotal)}</dd></div>
                                <div className="flex justify-between"><dt>{t("cs.w.vat", { percent: formatNumber(vatPercent) })}</dt><dd className="tabular-nums">{t("cs.aed")} {money(totals.vat)}</dd></div>
                                <div className="flex justify-between text-lg font-bold"><dt>{t("cs.w.total")}</dt><dd className="tabular-nums">{t("cs.aed")} {money(totals.total)}</dd></div>
                            </dl>
                        </div>
                        {[...draft.services, ...draft.tires].some((line) => line.price <= 0) ? (
                            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t("cs.w.noPriceOn", { items: [...draft.services.map((line) => line.label), ...draft.tires.map((line) => line.name)].filter((_, index) => [...draft.services, ...draft.tires][index].price <= 0).join(t("cs.list.sep")) })}</p>
                        ) : null}
                        {draft.checks.some((check) => check.result === "attention") ? (
                            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{t("cs.w.needsAttention", { items: draft.checks.filter((check) => check.result === "attention").map((check) => check.label).join(t("cs.list.sep")) })}</p>
                        ) : null}
                    </div>
                ) : null}

                {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p> : null}
            </div>

            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-(--line) bg-(--card)/95 p-3 backdrop-blur">
                <div className="mx-auto flex max-w-2xl gap-3">
                    {stepIndex > 0 ? (
                        <button type="button" onClick={back} className="flex h-14 w-28 items-center justify-center gap-1 rounded-2xl border border-(--line) bg-white text-base font-semibold">
                            <ArrowLeft className="h-5 w-5 rtl:rotate-180" aria-hidden="true" /> {t("cs.w.back")}
                        </button>
                    ) : null}
                    {isReview ? (
                        <button type="button" onClick={() => void save()} disabled={saving} className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-(--brand) text-base font-semibold text-white disabled:opacity-60">
                            {saving ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Check className="h-5 w-5" aria-hidden="true" />}
                            {saving ? t("cs.w.saving") : editing ? t("cs.w.saveChanges") : t("cs.w.saveOrder")}
                        </button>
                    ) : (
                        <button type="button" onClick={next} className="flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-(--brand) text-base font-semibold text-white">
                            {current && !current.mandatory && !stepHasData(current.id, draft) ? t("cs.w.skip") : t("cs.w.next")} <ArrowRight className="h-5 w-5 rtl:rotate-180" aria-hidden="true" />
                        </button>
                    )}
                </div>
            </div>
        </section>
    );
}

function stepHasData(kind: StepKind, draft: Draft): boolean {
    switch (kind) {
        case "services": return draft.services.length > 0;
        case "tires": return draft.tires.length > 0;
        case "inspection": return draft.checks.some((check) => check.result);
        case "notes": return Boolean(draft.notes.trim() || draft.nextServiceDate || draft.nextServiceKm);
        default: return true;
    }
}

type StepProps = {
    draft: Draft;
    set: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
};

function CustomerStep({ draft, set, setDraft }: StepProps & { setDraft: React.Dispatch<React.SetStateAction<Draft>> }) {
    const { t } = useI18n();
    const [match, setMatch] = useState<Awaited<ReturnType<typeof lookupPreviousJob>>["match"]>(null);
    const lastLookup = useRef("");

    function lookup() {
        const digits = normalizePhone(draft.phone);
        if (digits.length < 10 || lastLookup.current === digits) return;
        lastLookup.current = digits;
        void lookupPreviousJob(digits).then((data) => setMatch(data.match)).catch(() => setMatch(null));
    }

    function useMatch() {
        if (!match) return;
        setDraft((previous) => ({
            ...previous,
            name: match.customer.name,
            emirate: match.vehicle.emirate || previous.emirate,
            plateCode: match.vehicle.plateCode,
            plateNumber: match.vehicle.plateNumber,
            make: match.vehicle.make,
            model: match.vehicle.model,
            year: match.vehicle.year,
        }));
        setMatch(null);
    }

    return (
        <>
            <Field label={t("cs.w.whatsapp")} hint={t("cs.w.whatsappHint")}>
                <input type="tel" inputMode="tel" autoComplete="off" value={draft.phone} onChange={(event) => set("phone", event.target.value)} onBlur={lookup} placeholder="05x xxx xxxx" className={inputClass} />
            </Field>
            {match ? (
                <button type="button" onClick={useMatch} className="w-full rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-4 text-start">
                    <p className="text-sm font-semibold text-emerald-900">{t("cs.w.returning")}</p>
                    <p className="text-base">{match.customer.name} · {match.vehicle.plate} · {[match.vehicle.make, match.vehicle.model].filter(Boolean).join(" ")}</p>
                    <p className="mt-1 text-sm font-medium text-emerald-800">{t("cs.w.tapToUse")}</p>
                </button>
            ) : null}
            <Field label={t("cs.w.customerName")}>
                <input value={draft.name} onChange={(event) => set("name", event.target.value)} autoComplete="off" className={inputClass} />
            </Field>
        </>
    );
}

function VehicleStep({ draft, set, setDraft }: StepProps & { setDraft: React.Dispatch<React.SetStateAction<Draft>> }) {
    const { t } = useI18n();
    const [match, setMatch] = useState<Awaited<ReturnType<typeof lookupPreviousJob>>["match"]>(null);
    const lastLookup = useRef("");

    function lookup() {
        const key = `${draft.plateCode}${draft.plateNumber}`.replace(/[^a-z0-9]/gi, "");
        if (key.length < 4 || lastLookup.current === key) return;
        lastLookup.current = key;
        void lookupPreviousJob(key).then((data) => setMatch(data.match)).catch(() => setMatch(null));
    }

    function useMatch() {
        if (!match) return;
        setDraft((previous) => ({
            ...previous,
            make: match.vehicle.make,
            model: match.vehicle.model,
            year: match.vehicle.year,
            name: previous.name || match.customer.name,
            phone: previous.phone || match.customer.phone,
        }));
        setMatch(null);
    }

    return (
        <>
            <Field label={t("cs.w.emirate")}>
                <div className="flex flex-wrap gap-2">
                    {EMIRATES.map((emirate) => (
                        <button key={emirate} type="button" onClick={() => set("emirate", emirate)} className={`h-12 rounded-xl border px-4 text-sm font-medium ${draft.emirate === emirate ? "border-(--brand) bg-(--brand-soft)" : "border-(--line) bg-white"}`}>
                            {t(`cs.emirate.${emirate}` as MessageKey)}
                        </button>
                    ))}
                </div>
            </Field>
            <div className="grid grid-cols-3 gap-3">
                <Field label={t("cs.w.code")}>
                    <input value={draft.plateCode} onChange={(event) => set("plateCode", event.target.value.toUpperCase().slice(0, 3))} onBlur={lookup} autoCapitalize="characters" placeholder="A" className={`${inputClass} text-center uppercase`} />
                </Field>
                <div className="col-span-2">
                    <Field label={t("cs.w.plateNumber")}>
                        <input value={draft.plateNumber} onChange={(event) => set("plateNumber", event.target.value.replace(/[^\dA-Za-z]/g, "").slice(0, 8))} onBlur={lookup} inputMode="text" placeholder="12345" className={`${inputClass} text-center text-xl font-bold`} />
                    </Field>
                </div>
            </div>
            {match ? (
                <button type="button" onClick={useMatch} className="w-full rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-4 text-start">
                    <p className="text-sm font-semibold text-emerald-900">{t("cs.w.seenBefore")}</p>
                    <p className="text-base">{[match.vehicle.make, match.vehicle.model, match.vehicle.year].filter(Boolean).join(" ")} · {match.customer.name}</p>
                    <p className="mt-1 text-sm font-medium text-emerald-800">{t("cs.w.tapToUse")}</p>
                </button>
            ) : null}
            <Field label={t("cs.w.make")}>
                <input list="car-makes" value={draft.make} onChange={(event) => set("make", event.target.value)} className={inputClass} />
                <datalist id="car-makes">{COMMON_MAKES.map((make) => <option key={make} value={make} />)}</datalist>
            </Field>
            <div className="grid grid-cols-2 gap-3">
                <Field label={t("cs.w.model")}><input value={draft.model} onChange={(event) => set("model", event.target.value)} className={inputClass} /></Field>
                <Field label={t("cs.w.year")}><input inputMode="numeric" value={draft.year} onChange={(event) => set("year", event.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="2022" className={inputClass} /></Field>
            </div>
            <Field label={t("cs.w.odometer")}>
                <input type="number" inputMode="numeric" value={draft.odometer} onChange={(event) => set("odometer", event.target.value)} className={inputClass} />
            </Field>
        </>
    );
}

function ServicesStep({ config, draft, set }: StepProps & { config: CarServiceConfig }) {
    const { t } = useI18n();
    const money = useMoney();
    const active = config.services.filter((service) => service.active);
    const selected = (id: string) => draft.services.find((line) => line.serviceId === id);

    function toggle(id: string) {
        const service = active.find((item) => item.id === id);
        if (!service) return;
        set("services", selected(id) ? draft.services.filter((line) => line.serviceId !== id) : [...draft.services, { serviceId: service.id, label: service.label, qty: 1, price: service.price, odooProductId: service.odooProductId }]);
    }

    const update = (id: string, patch: Partial<JobService>) => set("services", draft.services.map((line) => (line.serviceId === id ? { ...line, ...patch } : line)));

    if (active.length === 0) return <p className="text-sm text-(--ink-soft)">{t("cs.w.noServices")}</p>;
    return (
        <>
            <div className="grid grid-cols-2 gap-3">
                {active.map((service) => (
                    <button key={service.id} type="button" onClick={() => toggle(service.id)} className={`flex min-h-20 flex-col items-start justify-between rounded-2xl border-2 p-3 text-start ${selected(service.id) ? "border-(--brand) bg-(--brand-soft)" : "border-(--line) bg-white"}`}>
                        <span className="text-base font-semibold leading-tight">{service.label}</span>
                        <span className={`text-xs ${service.price > 0 ? "text-(--ink-soft)" : "text-amber-700"}`}>{service.price > 0 ? `${t("cs.aed")} ${money(service.price)}` : t("cs.w.noPriceEnter")}</span>
                    </button>
                ))}
            </div>
            {draft.services.length > 0 ? (
                <div className="space-y-2 rounded-2xl border border-(--line) bg-(--card) p-3">
                    {draft.services.map((line) => (
                        <div key={line.serviceId} className="flex flex-wrap items-center justify-between gap-2">
                            <span className="min-w-0 flex-1 text-sm font-medium">{line.label}</span>
                            <QtyStepper value={line.qty} onChange={(qty) => update(line.serviceId, { qty })} />
                            <PriceInput value={line.price} onChange={(price) => update(line.serviceId, { price })} />
                        </div>
                    ))}
                </div>
            ) : null}
        </>
    );
}

function TiresStep({ draft, set, companyId }: StepProps & { companyId: number | null }) {
    const { t, formatNumber } = useI18n();
    const money = useMoney();
    const [query, setQuery] = useState("");
    const [hits, setHits] = useState<StockHit[]>([]);
    const [searching, setSearching] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);
    const [pricelistName, setPricelistName] = useState<string | null>(null);

    useEffect(() => {
        const text = query.trim();
        if (text.length < 3) {
            // Clearing is deferred so the effect itself doesn't set state synchronously.
            const timer = window.setTimeout(() => setHits([]), 0);
            return () => window.clearTimeout(timer);
        }
        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            setSearching(true);
            setSearchError(null);
            searchSalesStock({ query: text, limit: 40, skipCount: true }, controller.signal)
                .then(async (data) => {
                    // Only the Car Service company's own stock.
                    const byProduct = new Map<number, StockHit>();
                    for (const row of data.rows) {
                        if (companyId && row.companyId !== null && row.companyId !== companyId) continue;
                        const hit = byProduct.get(row.productId);
                        if (hit) hit.available += row.availableQty;
                        else byProduct.set(row.productId, { productId: row.productId, name: row.productName, brand: row.brand, sku: row.sku, available: row.availableQty, price: 0, priced: false });
                    }
                    const found = Array.from(byProduct.values()).slice(0, 15);
                    // The price is the company's Retail pricelist, never the product's own sales price.
                    const retail = await getRetailPrices(found.map((hit) => hit.productId)).catch(() => null);
                    if (controller.signal.aborted) return;
                    setPricelistName(retail ? retail.pricelistName || "" : null);
                    for (const hit of found) {
                        const price = retail?.prices[String(hit.productId)];
                        if (price !== undefined) {
                            hit.price = price;
                            hit.priced = true;
                        }
                    }
                    setHits(found);
                })
                .catch((err) => {
                    if (!controller.signal.aborted) setSearchError(err instanceof Error ? err.message : t("cs.w.searchFailed"));
                })
                .finally(() => !controller.signal.aborted && setSearching(false));
        }, 350);
        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [query, companyId, t]);

    function add(hit: StockHit) {
        if (draft.tires.some((line) => line.productId === hit.productId)) return;
        set("tires", [...draft.tires, { productId: hit.productId, name: hit.name, qty: 4, price: hit.price, sku: hit.sku }]);
        setQuery("");
        setHits([]);
    }

    const update = (productId: number, patch: Partial<JobTire>) => set("tires", draft.tires.map((line) => (line.productId === productId ? { ...line, ...patch } : line)));

    return (
        <>
            <div className="relative">
                <Search className="pointer-events-none absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("cs.w.searchTires")} className={`${inputClass} ps-12`} />
                {searching ? <Loader2 className="absolute end-4 top-1/2 h-5 w-5 -translate-y-1/2 animate-spin text-(--ink-soft)" aria-hidden="true" /> : null}
            </div>
            {searchError ? <p className="text-sm text-red-600">{searchError}</p> : null}
            {hits.length > 0 && pricelistName === "" ? <p className="text-sm text-amber-700">{t("cs.w.noRetail")}</p> : null}
            {hits.length > 0 && pricelistName ? <p className="text-xs text-(--ink-soft)">{t("cs.w.pricesFrom", { name: pricelistName })}</p> : null}
            {hits.length > 0 ? (
                <ul className="overflow-hidden rounded-2xl border border-(--line) bg-white">
                    {hits.map((hit) => (
                        <li key={hit.productId}>
                            <button type="button" onClick={() => add(hit)} className="flex w-full items-center justify-between gap-3 border-b border-(--line) px-4 py-3 text-start last:border-b-0 active:bg-(--chip)">
                                <span className="min-w-0">
                                    <span className="block text-sm font-semibold leading-snug">{hit.name}</span>
                                    <span className="text-xs text-(--ink-soft)">{hit.brand} · {t("cs.w.inStock", { count: formatNumber(hit.available) })}</span>
                                </span>
                                <span className={`shrink-0 text-sm font-semibold tabular-nums ${hit.priced ? "" : "text-amber-700"}`}>{hit.priced ? `${t("cs.aed")} ${money(hit.price)}` : t("cs.w.noRetailPrice")}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            ) : query.trim().length >= 3 && !searching ? (
                <p className="text-sm text-(--ink-soft)">{t("cs.w.noProducts")}</p>
            ) : null}

            {draft.tires.length > 0 ? (
                <div className="space-y-3 rounded-2xl border border-(--line) bg-(--card) p-3">
                    {draft.tires.map((line) => (
                        <div key={line.productId} className="space-y-2 border-b border-(--line) pb-3 last:border-b-0 last:pb-0">
                            <div className="flex items-start justify-between gap-2">
                                <span className="text-sm font-semibold leading-snug">{line.name}</span>
                                <button type="button" aria-label={t("cs.remove")} onClick={() => set("tires", draft.tires.filter((item) => item.productId !== line.productId))} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-red-600 active:bg-red-50">
                                    <Trash2 className="h-5 w-5" aria-hidden="true" />
                                </button>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <QtyStepper value={line.qty} onChange={(qty) => update(line.productId, { qty })} />
                                <PriceInput value={line.price} onChange={(price) => update(line.productId, { price })} />
                            </div>
                        </div>
                    ))}
                </div>
            ) : null}
        </>
    );
}

function InspectionStep({ draft, set }: StepProps) {
    const { t } = useI18n();
    const update = (id: string, result: JobCheck["result"]) => set("checks", draft.checks.map((check) => (check.id === id ? { ...check, result } : check)));
    if (draft.checks.length === 0) return <p className="text-sm text-(--ink-soft)">{t("cs.w.noChecks")}</p>;

    const options: Array<{ value: JobCheck["result"]; label: MessageKey; style: string }> = [
        { value: "ok", label: "cs.result.ok", style: "border-emerald-500 bg-emerald-50 text-emerald-900" },
        { value: "attention", label: "cs.result.attention", style: "border-amber-500 bg-amber-50 text-amber-900" },
        { value: "na", label: "cs.result.na", style: "border-neutral-400 bg-neutral-100" },
    ];

    return (
        <>
            <button type="button" onClick={() => set("checks", draft.checks.map((check) => ({ ...check, result: check.result || "ok" })))} className="h-12 w-full rounded-xl border border-emerald-500 bg-emerald-50 text-sm font-semibold text-emerald-900">
                {t("cs.w.markAllOk")}
            </button>
            {draft.checks.map((check) => (
                <div key={check.id} className="rounded-2xl border border-(--line) bg-(--card) p-3">
                    <p className="mb-2 text-sm font-semibold">{check.label}</p>
                    <div className="grid grid-cols-3 gap-2">
                        {options.map((option) => (
                            <button key={option.value} type="button" onClick={() => update(check.id, option.value)} className={`h-12 rounded-xl border-2 text-sm font-semibold ${check.result === option.value ? option.style : "border-(--line) bg-white"}`}>
                                {t(option.label)}
                            </button>
                        ))}
                    </div>
                </div>
            ))}
        </>
    );
}
