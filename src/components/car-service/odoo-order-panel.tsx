"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, ExternalLink, Loader2, Plus, Search, UserCheck } from "lucide-react";
import { convertJobOrder, createOdooCustomer, findOdooCustomers, updateJobOrder, type OdooCustomerMatch } from "@/lib/client-car-service";
import { getCustomers } from "@/lib/client-odoo";
import type { JobOrder } from "@/lib/car-service-types";
import { useMoney } from "@/components/car-service/ui";
import { useI18n } from "@/lib/i18n/provider";
import type { OdooCustomerOption } from "@/types/odoo";

/** Turns the job order into an Odoo sales order in three clear steps: customer, check the lines, create. */
export function OdooOrderPanel({ order, onChange }: { order: JobOrder; onChange: (order: JobOrder) => void }) {
    const { t } = useI18n();
    const money = useMoney();
    const [matches, setMatches] = useState<OdooCustomerMatch[] | null>(null);
    const [changing, setChanging] = useState(false);
    const [query, setQuery] = useState("");
    const [customers, setCustomers] = useState<OdooCustomerOption[] | null>(null);
    const [invoicingType, setInvoicingType] = useState<"cash" | "credit">("cash");
    const [busy, setBusy] = useState<"link" | "create" | "convert" | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [warnings, setWarnings] = useState<string[]>([]);

    const converted = Boolean(order.odoo);
    const linked = Boolean(order.customer.odooCustomerId);

    // Look for the customer in Odoo by phone and name as soon as the panel opens, so there is nothing to type.
    useEffect(() => {
        if (converted || linked) return;
        let cancelled = false;
        findOdooCustomers(order.customer.phone, order.customer.name)
            .then((data) => !cancelled && setMatches(data.matches))
            .catch(() => !cancelled && setMatches([]));
        return () => {
            cancelled = true;
        };
    }, [converted, linked, order.customer.phone, order.customer.name]);

    const lines = useMemo(() => {
        const included = [
            ...order.tires.map((line) => ({ label: line.name, qty: line.qty, price: line.price })),
            ...order.services.filter((line) => line.odooProductId).map((line) => ({ label: line.label, qty: line.qty, price: line.price })),
        ];
        const leftOut = order.services.filter((line) => !line.odooProductId).map((line) => line.label);
        return { included, leftOut, total: included.reduce((sum, line) => sum + line.qty * line.price, 0) };
    }, [order.tires, order.services]);

    async function run<T>(kind: NonNullable<typeof busy>, action: () => Promise<T>) {
        setBusy(kind);
        setError(null);
        try {
            return await action();
        } catch (err) {
            setError(err instanceof Error ? err.message : t("cs.o.error"));
            return undefined;
        } finally {
            setBusy(null);
        }
    }

    async function link(id: number, name: string) {
        const result = await run("link", () => updateJobOrder(order.id, { odooCustomerId: id, odooCustomerName: name }));
        if (result) {
            onChange(result.order);
            setChanging(false);
            setQuery("");
        }
    }

    async function createAndLink() {
        const created = await run("create", () => createOdooCustomer(order.customer.name, order.customer.phone));
        if (created) await link(created.customer.id, created.customer.name);
    }

    function openPicker() {
        setChanging(true);
        if (!customers) void getCustomers().then((data) => setCustomers(data.customers)).catch(() => setCustomers([]));
    }

    const found = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!customers || q.length < 2) return [];
        return customers.filter((customer) => customer.name.toLowerCase().includes(q)).slice(0, 6);
    }, [customers, query]);

    async function convert() {
        const result = await run("convert", () => convertJobOrder(order.id, invoicingType));
        if (result) {
            setWarnings(result.warnings);
            onChange(result.order);
        }
    }

    // ---- already in Odoo
    if (order.odoo) {
        return (
            <div className="rounded-2xl border-2 border-emerald-500 bg-emerald-50 p-5">
                <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white"><Check className="h-5 w-5" aria-hidden="true" /></span>
                    <div className="min-w-0">
                        <h2 className="font-display text-xl text-emerald-900">{t("cs.o.inOdoo", { name: order.odoo.name })}</h2>
                        <p className="mt-0.5 text-sm text-emerald-900/80">{t("cs.o.customerLine", { name: order.customer.odooCustomerName || t("cs.o.linked") })}</p>
                    </div>
                </div>
                {order.odoo.url ? (
                    <a href={order.odoo.url} target="_blank" rel="noreferrer" className="mt-4 flex h-14 items-center justify-center gap-2 rounded-2xl bg-emerald-700 text-base font-semibold text-white">
                        <ExternalLink className="h-5 w-5" aria-hidden="true" /> {t("cs.o.open", { name: order.odoo.name })}
                    </a>
                ) : null}
                {warnings.map((warning) => <p key={warning} className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{warning}</p>)}
                <p className="mt-3 text-xs text-emerald-900/70">{t("cs.o.quotationNote")}</p>
            </div>
        );
    }

    const stepBadge = (n: number, done: boolean) => (
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${done ? "bg-emerald-600 text-white" : "bg-(--ink) text-white"}`}>{done ? <Check className="h-4 w-4" aria-hidden="true" /> : n}</span>
    );

    return (
        <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
            <h2 className="font-display text-xl">{t("cs.o.title")}</h2>
            <p className="mt-0.5 text-sm text-(--ink-soft)">{t("cs.o.subtitle", { company: order.shop.companyName || t("cs.o.subtitleDefault") })}</p>

            {/* 1. customer */}
            <div className="mt-5">
                <div className="flex items-center gap-2">{stepBadge(1, linked)}<h3 className="text-base font-semibold">{t("cs.o.s1")}</h3></div>
                <div className="mt-3 space-y-2 ps-9">
                    {linked && !changing ? (
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 p-3">
                            <span className="flex min-w-0 items-center gap-2 text-sm font-semibold"><UserCheck className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" /><span className="truncate">{order.customer.odooCustomerName}</span></span>
                            <button type="button" onClick={openPicker} className="h-10 shrink-0 rounded-lg border border-(--line) bg-white px-3 text-sm font-medium">{t("cs.o.change")}</button>
                        </div>
                    ) : (
                        <>
                            {matches === null && !linked ? <p className="flex items-center gap-2 text-sm text-(--ink-soft)"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t("cs.o.looking", { name: order.customer.name })}</p> : null}
                            {matches?.map((match) => (
                                <button key={match.id} type="button" disabled={busy !== null} onClick={() => void link(match.id, match.name)} className="flex w-full items-center justify-between gap-3 rounded-xl border border-(--line) bg-white p-3 text-start active:bg-(--chip) disabled:opacity-60">
                                    <span className="min-w-0">
                                        <span className="block truncate text-sm font-semibold">{match.name}</span>
                                        <span className="block truncate text-xs text-(--ink-soft)">{match.phone || t("cs.o.noPhone")}</span>
                                    </span>
                                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${match.matchedBy === "phone" ? "bg-emerald-100 text-emerald-800" : "bg-(--chip)"}`}>{match.matchedBy === "phone" ? t("cs.o.samePhone") : t("cs.o.similarName")}</span>
                                </button>
                            ))}
                            {matches && matches.length === 0 ? <p className="text-sm text-(--ink-soft)">{t("cs.o.noMatch")}</p> : null}
                            <button type="button" disabled={busy !== null} onClick={() => void createAndLink()} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-(--ink-soft) text-sm font-semibold disabled:opacity-60">
                                {busy === "create" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />} {t("cs.o.createNew", { name: order.customer.name })}
                            </button>
                            <div className="relative">
                                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                                <input value={query} onFocus={() => !customers && openPicker()} onChange={(event) => setQuery(event.target.value)} placeholder={t("cs.o.searchOther")} className="h-12 w-full rounded-xl border border-(--line) bg-white ps-9 pe-3 text-base outline-none focus:border-(--brand)" />
                            </div>
                            {found.length > 0 ? (
                                <ul className="overflow-hidden rounded-xl border border-(--line) bg-white">
                                    {found.map((customer) => (
                                        <li key={customer.id}><button type="button" onClick={() => void link(customer.id, customer.name)} className="w-full px-3 py-3 text-start text-sm active:bg-(--chip)">{customer.name}</button></li>
                                    ))}
                                </ul>
                            ) : null}
                            {linked ? <button type="button" onClick={() => setChanging(false)} className="text-sm text-(--ink-soft) underline">{t("cs.o.keep", { name: order.customer.odooCustomerName })}</button> : null}
                        </>
                    )}
                </div>
            </div>

            {/* 2. lines */}
            <div className="mt-5">
                <div className="flex items-center gap-2">{stepBadge(2, lines.included.length > 0 && lines.leftOut.length === 0)}<h3 className="text-base font-semibold">{t("cs.o.s2")}</h3></div>
                <div className="mt-3 space-y-2 ps-9">
                    {lines.included.length === 0 ? <p className="text-sm text-red-700">{t("cs.o.nothing")}</p> : (
                        <ul className="divide-y divide-(--line) rounded-xl border border-(--line) bg-white text-sm">
                            {lines.included.map((line, index) => (
                                <li key={index} className="flex justify-between gap-3 px-3 py-2"><span className="min-w-0">{line.qty} × {line.label}</span><span className="shrink-0 tabular-nums">{money(line.qty * line.price)}</span></li>
                            ))}
                            <li className="flex justify-between gap-3 bg-(--chip) px-3 py-2 font-semibold"><span>{t("cs.o.beforeVat")}</span><span className="tabular-nums">{t("cs.aed")} {money(lines.total)}</span></li>
                        </ul>
                    )}
                    {lines.leftOut.length > 0 ? (
                        <div className="flex gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            <p>{t("cs.o.notSent")} <span className="font-semibold">{lines.leftOut.join(t("cs.list.sep"))}</span>. <Link href="/car-service/config" className="underline">{t("cs.o.linkInConfig")}</Link> {t("cs.o.servicesAndPrices")}</p>
                        </div>
                    ) : null}
                </div>
            </div>

            {/* 3. create */}
            <div className="mt-5">
                <div className="flex items-center gap-2">{stepBadge(3, false)}<h3 className="text-base font-semibold">{t("cs.o.s3")}</h3></div>
                <div className="mt-3 space-y-3 ps-9">
                    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("cs.o.invoicingType")}>
                        {(["cash", "credit"] as const).map((type) => (
                            <button key={type} type="button" role="radio" aria-checked={invoicingType === type} onClick={() => setInvoicingType(type)} className={`h-12 rounded-xl border-2 text-sm font-semibold ${invoicingType === type ? "border-(--brand) bg-(--brand-soft)" : "border-(--line) bg-white"}`}>{type === "cash" ? t("cs.o.cash") : t("cs.o.credit")}</button>
                        ))}
                    </div>
                    {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p> : null}
                    <button type="button" disabled={busy !== null || !linked || lines.included.length === 0} onClick={() => void convert()} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-(--brand) text-base font-semibold text-white disabled:opacity-50">
                        {busy === "convert" ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : null}
                        {busy === "convert" ? t("cs.o.creating") : t("cs.o.createBtn")}
                    </button>
                    {!linked ? <p className="text-xs text-(--ink-soft)">{t("cs.o.chooseCustomerFirst")}</p> : null}
                </div>
            </div>
        </div>
    );
}
