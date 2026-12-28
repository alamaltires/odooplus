"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { listJobOrders } from "@/lib/client-car-service";
import { JOB_STATUSES, type JobOrder } from "@/lib/car-service-types";
import { STATUS_KEYS, STATUS_STYLES, useMoney } from "@/components/car-service/ui";
import { useI18n } from "@/lib/i18n/provider";

export default function JobOrdersPage() {
    const { t, formatDate } = useI18n();
    const money = useMoney();
    const [query, setQuery] = useState("");
    const [status, setStatus] = useState("");
    const [orders, setOrders] = useState<JobOrder[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        const timer = window.setTimeout(() => {
            listJobOrders({ q: query, status })
                .then((data) => !cancelled && (setOrders(data.orders), setError(null)))
                .catch((err) => !cancelled && setError(err instanceof Error ? err.message : t("cs.list.loadFailed")));
        }, 250);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [query, status, t]);

    return (
        <section className="mx-auto max-w-4xl">
            <Link href="/car-service" className="inline-flex items-center gap-1 text-sm text-(--ink-soft)">
                <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" /> {t("cs.app")}
            </Link>
            <div className="mt-2 flex items-center justify-between gap-3">
                <h1 className="font-display text-3xl">{t("cs.list.title")}</h1>
                <Link href="/car-service/new" className="rounded-xl bg-(--brand) px-4 py-3 text-sm font-semibold text-white">{t("cs.list.new")}</Link>
            </div>

            <div className="relative mt-4">
                <Search className="pointer-events-none absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t("cs.list.search")}
                    className="h-14 w-full rounded-xl border border-(--line) bg-white ps-12 pe-4 text-base outline-none focus:border-(--brand)"
                />
            </div>
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {[{ value: "", label: t("common.all") }, ...JOB_STATUSES.map((item) => ({ value: item.value as string, label: t(STATUS_KEYS[item.value]) }))].map((item) => (
                    <button
                        key={item.value}
                        type="button"
                        onClick={() => setStatus(item.value)}
                        className={`h-11 shrink-0 rounded-full border px-4 text-sm font-medium ${status === item.value ? "border-(--ink) bg-(--ink) text-white" : "border-(--line) bg-white"}`}
                    >
                        {item.label}
                    </button>
                ))}
            </div>

            {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}
            {orders === null && !error ? <p className="mt-6 text-sm text-(--ink-soft)">{t("common.loading")}</p> : null}
            {orders && orders.length === 0 ? <p className="mt-6 text-sm text-(--ink-soft)">{t("cs.list.empty")}</p> : null}

            <ul className="mt-4 space-y-3">
                {orders?.map((order) => (
                    <li key={order.id}>
                        <Link href={`/car-service/orders/${order.id}`} className="block rounded-2xl border border-(--line) bg-(--card) p-4 active:bg-(--chip)">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <p className="text-lg font-bold">{order.vehicle.plate}</p>
                                    <p className="truncate text-sm">{order.customer.name} · +{order.customer.phone}</p>
                                    <p className="truncate text-xs text-(--ink-soft)">
                                        {order.number} · {[order.vehicle.make, order.vehicle.model].filter(Boolean).join(" ")} · {formatDate(order.createdAt, { dateStyle: "medium" })}
                                    </p>
                                </div>
                                <div className="shrink-0 text-end">
                                    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_STYLES[order.status] ?? ""}`}>
                                        {STATUS_KEYS[order.status] ? t(STATUS_KEYS[order.status]) : order.status}
                                    </span>
                                    <p className="mt-2 text-sm font-semibold tabular-nums">{t("cs.aed")} {money(order.totals.total)}</p>
                                    {order.odoo ? <p className="text-xs text-emerald-700">{order.odoo.name}</p> : null}
                                </div>
                            </div>
                        </Link>
                    </li>
                ))}
            </ul>
        </section>
    );
}
