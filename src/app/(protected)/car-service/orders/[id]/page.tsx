"use client";

import Link from "next/link";
import { use, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Check, Download, MessageCircle, Pencil, Phone, Printer } from "lucide-react";
import { getCarServiceConfig, getJobOrder, updateJobOrder } from "@/lib/client-car-service";
import { fillMessage, normalizePhone, whatsappLink, type CarServiceConfig, type JobCheck, type JobOrder, type JobStatus } from "@/lib/car-service-types";
import { STATUS_KEYS, STATUS_STYLES, useMoney } from "@/components/car-service/ui";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { PhotoManager } from "@/components/car-service/photos";
import { jobCardSummaryText, saveJobCardImage, shareJobCard } from "@/lib/job-card-image";
import { OdooOrderPanel } from "@/components/car-service/odoo-order-panel";
import { FinalInspectionSheet } from "@/components/car-service/final-inspection";

const PROGRESS: JobStatus[] = ["open", "in_progress", "completed"];

/** The next thing to do for each status: one big obvious button instead of a row of status chips. */
const NEXT_STEP: Record<JobStatus, { label: MessageKey; to: JobStatus } | null> = {
    open: { label: "cs.d.next.open", to: "in_progress" },
    in_progress: { label: "cs.d.next.in_progress", to: "completed" },
    completed: { label: "cs.d.next.completed", to: "in_progress" },
    cancelled: { label: "cs.d.next.cancelled", to: "open" },
};

const ACTION_LABELS: Record<string, MessageKey> = {
    created: "cs.d.act.created",
    edited: "cs.d.act.edited",
    converted: "cs.d.act.converted",
    open: "cs.d.act.open",
    in_progress: "cs.d.act.in_progress",
    completed: "cs.d.act.completed",
    cancelled: "cs.d.act.cancelled",
};

function ResultBadge({ result }: { result: string }) {
    const { t } = useI18n();
    const style = result === "ok" ? "bg-emerald-100 text-emerald-800" : result === "attention" ? "bg-amber-100 text-amber-900" : "bg-(--chip) text-(--ink-soft)";
    return <span className={`justify-self-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${style}`}>{result === "ok" ? t("cs.result.ok") : result === "attention" ? t("cs.result.attention") : result === "na" ? t("cs.result.na") : "-"}</span>;
}

const card = "rounded-2xl border border-(--line) bg-(--card) p-5";

export default function JobOrderDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ photoErrors?: string }> }) {
    const { t, tn, formatNumber, formatDate, formatDateTime } = useI18n();
    const money = useMoney();
    const { id } = use(params);
    const { photoErrors } = use(searchParams);
    const [order, setOrder] = useState<JobOrder | null>(null);
    const [config, setConfig] = useState<CarServiceConfig | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [confirmCancel, setConfirmCancel] = useState(false);
    const [sharing, setSharing] = useState(false);
    const [finishing, setFinishing] = useState(false);
    const [finishError, setFinishError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        Promise.all([getJobOrder(id), getCarServiceConfig()])
            .then(([orderData, configData]) => {
                if (cancelled) return;
                setOrder(orderData.order);
                setConfig(configData.config);
            })
            .catch((err) => !cancelled && setError(err instanceof Error ? err.message : t("cs.d.loadFailed")));
        return () => {
            cancelled = true;
        };
    }, [id, t]);

    // The message has no link: the job card goes as an image, so no internal address reaches the customer.
    const message = useMemo(() => {
        if (!order || !config) return "";
        return fillMessage(config.whatsappMessage, { customer: order.customer.name, plate: order.vehicle.plate, number: order.number, shop: order.shop.companyName || order.shop.name });
    }, [order, config]);

    async function setStatus(status: JobStatus) {
        if (!order) return;
        setBusy(true);
        setError(null);
        try {
            setOrder((await updateJobOrder(order.id, { status })).order);
            setConfirmCancel(false);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("cs.d.statusFailed"));
        } finally {
            setBusy(false);
        }
    }

    async function complete(postChecks: JobCheck[]) {
        if (!order) return;
        setBusy(true);
        setFinishError(null);
        try {
            setOrder((await updateJobOrder(order.id, { status: "completed", postChecks })).order);
            setFinishing(false);
        } catch (err) {
            setFinishError(err instanceof Error ? err.message : t("cs.d.completeFailed"));
        } finally {
            setBusy(false);
        }
    }

    function flash(text: string) {
        setNotice(text);
        window.setTimeout(() => setNotice(null), 6000);
    }

    // Phones and tablets: the share sheet opens with the job card image, pick WhatsApp and the customer.
    // Computers: the image is saved and the customer's chat opens, so the image is dropped into it.
    async function sendOnWhatsApp() {
        if (!order) return;
        setSharing(true);
        setError(null);
        try {
            const outcome = await shareJobCard(order, message);
            if (outcome === "saved") {
                window.open(whatsappLink(order.customer.phone, message), "_blank", "noopener");
                flash(t("cs.d.whatsappSaved"));
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : t("cs.d.prepareFailed"));
        } finally {
            setSharing(false);
        }
    }

    async function saveImage() {
        if (!order) return;
        try {
            await saveJobCardImage(order);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("cs.d.imageFailed"));
        }
    }

    if (error && !order) return <p className="text-sm text-red-600">{error}</p>;
    if (!order) {
        return (
            <div className="mx-auto max-w-2xl animate-pulse space-y-4" aria-busy="true" aria-label={t("common.loading")}>
                <div className="h-40 rounded-2xl bg-(--chip)" />
                <div className="h-16 rounded-2xl bg-(--chip)" />
                <div className="h-48 rounded-2xl bg-(--chip)" />
            </div>
        );
    }

    const next = NEXT_STEP[order.status];
    const progressIndex = PROGRESS.indexOf(order.status);
    const lines = [
        ...order.services.map((line) => ({ key: `s-${line.serviceId}`, label: line.label, qty: line.qty, price: line.price })),
        ...order.tires.map((line, index) => ({ key: `t-${line.productId}-${index}`, label: line.name, qty: line.qty, price: line.price })),
    ];
    const unpriced = lines.filter((line) => line.price <= 0).length;
    const after = order.postChecks && order.postChecks.length > 0 ? new Map(order.postChecks.map((check) => [check.id, check.result])) : null;
    const attention = order.checks.filter((check) => check.result === "attention");
    const editable = !order.odoo;
    const completion = [...(order.history ?? [])].reverse().find((entry) => entry.action === "completed");
    // Older job orders have no history: their opening is the creator and the creation time.
    const history = order.history && order.history.length > 0 ? order.history : [{ action: "created" as const, by: order.technician, at: order.createdAt }];
    const secondary = "flex h-14 flex-1 items-center justify-center gap-2 rounded-2xl border border-(--line) bg-(--card) px-3 text-sm font-semibold active:bg-(--chip)";

    return (
        <section className="mx-auto max-w-2xl space-y-4 pb-10">
            <Link href="/car-service/orders" className="inline-flex items-center gap-1 text-sm text-(--ink-soft)">
                <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" /> {t("cs.d.jobOrders")}
            </Link>

            {/* who and what */}
            <div className={card}>
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <p className="text-xs text-(--ink-soft)">{order.number} · {formatDate(order.createdAt, { dateStyle: "medium" })}</p>
                        <p className="mt-1 inline-block rounded-lg border-2 border-(--ink) bg-white px-3 py-1 text-2xl font-extrabold tracking-wide">{order.vehicle.plate}</p>
                        <p className="mt-1.5 text-sm">{[order.vehicle.make, order.vehicle.model, order.vehicle.year].filter(Boolean).join(" ") || t("cs.d.vehicleMissing")}{order.vehicle.odometer !== null ? ` · ${formatNumber(order.vehicle.odometer)} km` : ""}</p>
                    </div>
                    <div className="shrink-0 text-end">
                        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_STYLES[order.status]}`}>{t(STATUS_KEYS[order.status])}</span>
                        <p className="mt-2 font-display text-2xl tabular-nums">{t("cs.aed")} {money(order.totals.total)}</p>
                        <p className="text-xs text-(--ink-soft)">{t("cs.d.inclVat", { percent: formatNumber(order.totals.vatPercent) })}</p>
                    </div>
                </div>

                <p className="mt-3 text-xs text-(--ink-soft)">
                    {t("cs.d.openedBy")} <span className="font-semibold text-(--ink)">{order.technician}</span>
                    {completion && order.status === "completed" ? <> · {t("cs.d.completedBy")} <span className="font-semibold text-(--ink)">{completion.by}</span> {t("cs.d.on")} {formatDateTime(completion.at)}</> : null}
                </p>

                <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-(--chip) p-3">
                    <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{order.customer.name}</p>
                        <p className="text-xs text-(--ink-soft)">+{order.customer.phone}</p>
                    </div>
                    <a href={`tel:+${order.customer.phone}`} aria-label={t("cs.d.callCustomer")} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-(--line) bg-white"><Phone className="h-4 w-4" aria-hidden="true" /></a>
                </div>

                {/* progress */}
                {order.status !== "cancelled" ? (
                    <ol className="mt-4 flex items-center gap-2" aria-label={t("cs.d.progress")}>
                        {PROGRESS.map((status, index) => (
                            <li key={status} className="flex flex-1 flex-col items-center gap-1">
                                <span className={`h-2 w-full rounded-full ${index <= progressIndex ? "bg-(--brand)" : "bg-(--chip)"}`} />
                                <span className={`text-xs ${index === progressIndex ? "font-semibold" : "text-(--ink-soft)"}`}>{t(STATUS_KEYS[status])}</span>
                            </li>
                        ))}
                    </ol>
                ) : <p className="mt-4 rounded-xl bg-neutral-100 p-3 text-sm">{t("cs.d.wasCancelled")}</p>}

                {next ? (
                    <button type="button" disabled={busy} onClick={() => (next.to === "completed" ? (setFinishError(null), setFinishing(true)) : void setStatus(next.to))} className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-(--brand) text-base font-semibold text-white disabled:opacity-60">
                        <Check className="h-5 w-5" aria-hidden="true" /> {t(next.label)}
                    </button>
                ) : null}
            </div>

            {photoErrors ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{tn("cs.d.photoErrors", Number(photoErrors) || 0)}</p> : null}
            {notice ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800" role="status">{notice}</p> : null}
            {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p> : null}

            {/* share and print */}
            <button type="button" disabled={sharing} onClick={() => void sendOnWhatsApp()} className="flex h-16 w-full items-center justify-center gap-2 rounded-2xl bg-[#25D366] text-base font-semibold text-white disabled:opacity-60">
                <MessageCircle className="h-5 w-5" aria-hidden="true" /> {sharing ? t("cs.d.preparing") : t("cs.d.sendWhatsapp")}
            </button>
            <a href={whatsappLink(order.customer.phone, jobCardSummaryText(order, message))} target="_blank" rel="noreferrer" className="-mt-2 block text-center text-sm text-(--ink-soft) underline">
                {t("cs.d.sendText", { phone: normalizePhone(order.customer.phone) })}
            </a>
            <div className="flex gap-2">
                <a href={`/jobcard/${order.shareToken}?print=1`} target="_blank" rel="noreferrer" className={secondary}><Printer className="h-4 w-4" aria-hidden="true" /> {t("cs.d.print")}</a>
                {editable ? <Link href={`/car-service/orders/${order.id}/edit`} className={secondary}><Pencil className="h-4 w-4" aria-hidden="true" /> {t("cs.d.edit")}</Link> : null}
                <button type="button" onClick={() => void saveImage()} className={secondary}><Download className="h-4 w-4" aria-hidden="true" /> {t("cs.d.saveImage")}</button>
            </div>

            {/* work */}
            <div className={card}>
                <div className="flex items-center justify-between gap-3">
                    <h2 className="font-display text-xl">{t("cs.d.work")}</h2>
                    {editable ? <Link href={`/car-service/orders/${order.id}/edit`} className="text-sm font-medium underline">{t("cs.d.edit")}</Link> : null}
                </div>
                {lines.length === 0 ? <p className="mt-2 text-sm text-(--ink-soft)">{t("cs.d.noLines")}</p> : (
                    <ul className="mt-2 divide-y divide-(--line)">
                        {lines.map((line) => (
                            <li key={line.key} className="flex items-start justify-between gap-3 py-3">
                                <div className="min-w-0">
                                    <p className="text-sm font-medium leading-snug">{line.label}</p>
                                    <p className="text-xs text-(--ink-soft)">{line.qty} × {line.price > 0 ? money(line.price) : t("cs.d.noPrice")}</p>
                                </div>
                                {line.price > 0 || !editable ? (
                                    <span className="shrink-0 text-sm font-semibold tabular-nums">{money(line.qty * line.price)}</span>
                                ) : (
                                    <Link href={`/car-service/orders/${order.id}/edit`} className="shrink-0 rounded-lg bg-amber-100 px-3 py-1.5 text-sm font-semibold text-amber-900">{t("cs.d.setPrice")}</Link>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
                {unpriced > 0 && editable ? <p className="mt-2 flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> {tn("cs.d.unpriced", unpriced)}</p> : null}
                <dl className="mt-3 space-y-1 border-t border-(--line) pt-3 text-sm">
                    <div className="flex justify-between"><dt className="text-(--ink-soft)">{t("cs.w.subtotal")}</dt><dd className="tabular-nums">{t("cs.aed")} {money(order.totals.subtotal)}</dd></div>
                    <div className="flex justify-between"><dt className="text-(--ink-soft)">{t("cs.w.vat", { percent: formatNumber(order.totals.vatPercent) })}</dt><dd className="tabular-nums">{t("cs.aed")} {money(order.totals.vat)}</dd></div>
                    <div className="flex justify-between text-base font-bold"><dt>{t("cs.w.total")}</dt><dd className="tabular-nums">{t("cs.aed")} {money(order.totals.total)}</dd></div>
                </dl>
            </div>

            <OdooOrderPanel order={order} onChange={setOrder} />

            {/* photos */}
            <div className={card}>
                <h2 className="font-display text-xl">{t("cs.d.photos")}</h2>
                <div className="mt-3"><PhotoManager orderId={order.id} /></div>
            </div>

            {/* inspection */}
            {order.checks.length > 0 || after ? (
                <div className={card}>
                    <h2 className="font-display text-xl">{t("cs.d.inspection")}</h2>
                    {attention.length > 0 && !after ? <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900">{t("cs.w.needsAttention", { items: attention.map((check) => check.label).join(t("cs.list.sep")) })}</p> : null}
                    <div className="mt-3 grid grid-cols-[1fr_5.5rem_5.5rem] items-center gap-x-2 text-xs font-semibold uppercase tracking-wide text-(--ink-soft)">
                        <span />
                        <span className="text-center">{t("cs.d.before")}</span>
                        <span className="text-center">{after ? t("cs.d.after") : t("cs.d.afterWork")}</span>
                    </div>
                    <ul className="mt-1 divide-y divide-(--line) text-sm">
                        {(order.checks.length > 0 ? order.checks : (order.postChecks ?? []).map((check) => ({ ...check, result: "" as const }))).map((check) => (
                            <li key={check.id} className="grid grid-cols-[1fr_5.5rem_5.5rem] items-center gap-x-2 py-2.5">
                                <span>{check.label}</span>
                                <ResultBadge result={check.result} />
                                {after ? <ResultBadge result={after.get(check.id) ?? ""} /> : <span className="text-center text-xs text-(--ink-soft)">-</span>}
                            </li>
                        ))}
                    </ul>
                    {!after ? <p className="mt-2 text-xs text-(--ink-soft)">{t("cs.d.inspectionHint")}</p> : null}
                </div>
            ) : null}

            {/* notes and reminder */}
            {order.notes || order.nextServiceDate || order.nextServiceKm ? (
                <div className={card}>
                    <h2 className="font-display text-xl">{t("cs.d.notes")}</h2>
                    {order.notes ? <p className="mt-2 whitespace-pre-wrap text-sm">{order.notes}</p> : null}
                    {order.nextServiceDate || order.nextServiceKm ? (
                        <p className="mt-3 rounded-xl bg-(--chip) p-3 text-sm">
                            {t("cs.d.nextService", { value: [order.nextServiceDate && formatDate(new Date(`${order.nextServiceDate}T00:00:00`), { dateStyle: "medium" }), order.nextServiceKm && t("cs.d.atKm", { km: formatNumber(order.nextServiceKm) })].filter(Boolean).join(t("cs.d.or")) })}
                        </p>
                    ) : null}
                </div>
            ) : null}

            <div className={card}>
                <h2 className="font-display text-xl">{t("cs.d.activity")}</h2>
                <ol className="mt-3 space-y-3 border-s-2 border-(--line) ps-4">
                    {[...history].reverse().map((entry, index) => (
                        <li key={`${entry.at}-${index}`} className="relative text-sm">
                            <span className="absolute -start-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full bg-(--brand)" aria-hidden="true" />
                            <p className="font-medium">{ACTION_LABELS[entry.action] ? t(ACTION_LABELS[entry.action]) : entry.action} <span className="font-normal text-(--ink-soft)">{t("cs.d.by")}</span> {entry.by}</p>
                            <p className="text-xs text-(--ink-soft)">{formatDateTime(entry.at)}</p>
                        </li>
                    ))}
                </ol>
            </div>

            {finishing ? (
                <FinalInspectionSheet
                    order={order}
                    fallbackItems={(config?.checklist ?? []).filter((item) => item.active).map((item) => ({ id: item.id, label: item.label }))}
                    busy={busy}
                    error={finishError}
                    onCancel={() => setFinishing(false)}
                    onComplete={(checks) => void complete(checks)}
                />
            ) : null}

            {/* cancel lives at the bottom, away from the main buttons */}
            {order.status !== "cancelled" && !order.odoo ? (
                <div className="pt-2 text-center">
                    {confirmCancel ? (
                        <div className="flex items-center justify-center gap-3 text-sm">
                            <span>{t("cs.d.cancelAsk")}</span>
                            <button type="button" disabled={busy} onClick={() => void setStatus("cancelled")} className="h-11 rounded-xl bg-red-600 px-4 font-semibold text-white disabled:opacity-60">{t("cs.d.cancelYes")}</button>
                            <button type="button" onClick={() => setConfirmCancel(false)} className="h-11 rounded-xl border border-(--line) px-4 font-medium">{t("cs.d.cancelNo")}</button>
                        </div>
                    ) : (
                        <button type="button" onClick={() => setConfirmCancel(true)} className="text-sm text-red-700 underline">{t("cs.d.cancelJob")}</button>
                    )}
                </div>
            ) : null}
        </section>
    );
}
