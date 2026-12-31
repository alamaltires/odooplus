"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { FileDown, Loader2, PackagePlus, Settings2, Trash2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";
import { createTransitOrder, deleteTransitOrder, getTransitConfig, listTransitOrders, type TransitImportedPo } from "@/lib/client-transit";
import { computeTransit, emptyOrder, uid, type TransitConfig, type TransitOrder } from "@/lib/transit-costing";
import { PoImportDialog } from "@/components/transit/pickers";

export default function TransitOrdersPage() {
    const { t, formatNumber, formatDate } = useI18n();
    const { user, role } = useAuth();
    const router = useRouter();
    const [config, setConfig] = useState<TransitConfig | null>(null);
    const [canEdit, setCanEdit] = useState(false);
    const [orders, setOrders] = useState<TransitOrder[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [importOpen, setImportOpen] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!user) return;
        let cancelled = false;
        Promise.all([getTransitConfig(), listTransitOrders()])
            .then(([cfg, list]) => {
                if (cancelled) return;
                setConfig(cfg.config);
                setCanEdit(cfg.canEdit);
                setOrders(list.orders);
            })
            .catch((err) => !cancelled && setError(err instanceof Error ? err.message : t("tc.loadFailed")))
            .finally(() => !cancelled && setLoading(false));
        return () => {
            cancelled = true;
        };
    }, [user, t]);

    const rows = useMemo(() => (config ? orders.map((order) => ({ order, result: computeTransit(order, config) })) : []), [orders, config]);

    async function startManual() {
        if (!config) return;
        setBusy(true);
        setError(null);
        try {
            const { order } = await createTransitOrder({ ...emptyOrder(config, "manual"), title: t("tc.newOrderTitle") });
            router.push(`/transit-orders/${order.id}`);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("tc.saveFailed"));
            setBusy(false);
        }
    }

    async function startFromPo(po: TransitImportedPo) {
        if (!config) return;
        const base = emptyOrder(config, "odoo");
        const { order } = await createTransitOrder({
            ...base,
            title: po.name,
            odooPoId: po.id,
            odooPoName: po.name,
            vendorName: po.vendorName,
            currency: po.currency || base.currency,
            lines: po.lines.map((line) => ({ id: uid(), ...line })),
        });
        router.push(`/transit-orders/${order.id}`);
    }

    async function remove(order: TransitOrder) {
        if (!window.confirm(t("tc.deleteConfirm", { name: order.title || order.odooPoName || order.id }))) return;
        try {
            await deleteTransitOrder(order.id);
            setOrders((current) => current.filter((item) => item.id !== order.id));
        } catch (err) {
            setError(err instanceof Error ? err.message : t("tc.deleteFailed"));
        }
    }

    const showConfig = canEdit || role === "admin";

    return (
        <section className="mx-auto max-w-6xl">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h1 className="font-display text-3xl">{t("tc.app")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">{t("tc.subtitle")}</p>
                </div>
                {showConfig ? (
                    <Link href="/transit-orders/config" className="inline-flex h-11 items-center gap-2 rounded-xl border border-(--line) bg-white px-4 text-sm font-semibold hover:bg-(--chip)">
                        <Settings2 className="h-4 w-4" aria-hidden="true" />
                        {t("tc.config")}
                    </Link>
                ) : null}
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <button type="button" disabled={!config || busy} onClick={() => setImportOpen(true)} className="flex items-center gap-4 rounded-2xl border border-(--line) bg-(--card) p-5 text-start shadow-[0_8px_20px_rgba(8,23,41,0.05)] transition hover:border-(--brand) disabled:opacity-60">
                    <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-(--brand) text-white">
                        <FileDown className="h-6 w-6" aria-hidden="true" />
                    </span>
                    <span>
                        <span className="block font-display text-xl">{t("tc.importPo")}</span>
                        <span className="block text-sm text-(--ink-soft)">{t("tc.importPoHint")}</span>
                    </span>
                </button>
                <button type="button" disabled={!config || busy} onClick={() => void startManual()} className="flex items-center gap-4 rounded-2xl border border-(--line) bg-(--card) p-5 text-start shadow-[0_8px_20px_rgba(8,23,41,0.05)] transition hover:border-(--brand) disabled:opacity-60">
                    <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-(--accent) text-white">
                        {busy ? <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" /> : <PackagePlus className="h-6 w-6" aria-hidden="true" />}
                    </span>
                    <span>
                        <span className="block font-display text-xl">{t("tc.newManual")}</span>
                        <span className="block text-sm text-(--ink-soft)">{t("tc.newManualHint")}</span>
                    </span>
                </button>
            </div>

            {error ? <p className="mt-4 text-sm text-red-600">{error}</p> : null}

            <h2 className="mt-8 font-display text-xl">{t("tc.savedOrders")}</h2>
            {loading ? (
                <p className="mt-3 flex items-center gap-2 text-sm text-(--ink-soft)">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {t("common.loading")}
                </p>
            ) : rows.length === 0 ? (
                <p className="mt-3 text-sm text-(--ink-soft)">{t("tc.noOrders")}</p>
            ) : (
                <div className="mt-3 overflow-x-auto rounded-2xl border border-(--line) bg-(--card)">
                    <table className="w-full min-w-176 text-sm">
                        <thead>
                            <tr className="border-b border-(--line) text-xs text-(--ink-soft)">
                                <th className="p-3 text-start font-medium">{t("tc.order")}</th>
                                <th className="p-3 text-start font-medium">{t("tc.origin")}</th>
                                <th className="p-3 text-end font-medium">{t("tc.containers")}</th>
                                <th className="p-3 text-end font-medium">{t("tc.totalUnits")}</th>
                                <th className="p-3 text-end font-medium">{t("tc.averageFinal")}</th>
                                <th className="p-3 text-start font-medium">{t("tc.customer")}</th>
                                <th className="p-3 text-start font-medium">{t("tc.updated")}</th>
                                <th className="w-12 p-3" />
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(({ order, result }) => (
                                <tr key={order.id} className="border-b border-(--line) last:border-0 hover:bg-(--chip)">
                                    <td className="p-3">
                                        <Link href={`/transit-orders/${order.id}`} className="font-semibold hover:underline">
                                            {order.title || order.odooPoName || t("tc.untitled")}
                                        </Link>
                                        <span className="mt-0.5 block text-xs text-(--ink-soft)">{order.source === "odoo" ? t("tc.source.odoo", { name: order.odooPoName }) : t("tc.source.manual")}</span>
                                    </td>
                                    <td className="p-3">{order.origin === "free-zone" ? t("tc.origin.freeZone") : t("tc.origin.immediate")}</td>
                                    <td className="p-3 text-end tabular-nums">{result.container ? `${result.container.label} × ${result.containerCount}` : "–"}</td>
                                    <td className="p-3 text-end tabular-nums">{formatNumber(result.totalQty, { maximumFractionDigits: 0 })}</td>
                                    <td className="p-3 text-end font-semibold tabular-nums">
                                        {formatNumber(result.averageFinalUnit, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {order.currency}
                                    </td>
                                    <td className="p-3">{order.stage2.enabled ? order.stage2.customerName || t("tc.stage2Short") : "–"}</td>
                                    <td className="p-3 text-xs text-(--ink-soft)">{order.updatedAt ? formatDate(order.updatedAt) : ""}</td>
                                    <td className="p-3">
                                        <button type="button" onClick={() => void remove(order)} aria-label={t("common.delete")} className="flex h-9 w-9 items-center justify-center rounded-lg text-red-600 hover:bg-red-50">
                                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {importOpen ? <PoImportDialog onClose={() => setImportOpen(false)} onImported={startFromPo} /> : null}
        </section>
    );
}
