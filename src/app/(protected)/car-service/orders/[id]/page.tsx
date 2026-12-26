"use client";

import Link from "next/link";
import { use, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Check, Download, MessageCircle, Pencil, Phone, Printer } from "lucide-react";
import { getCarServiceConfig, getJobOrder, updateJobOrder } from "@/lib/client-car-service";
import { JOB_STATUSES, fillMessage, formatMoney, normalizePhone, whatsappLink, type CarServiceConfig, type JobCheck, type JobOrder, type JobStatus } from "@/lib/car-service-types";
import { STATUS_STYLES } from "@/components/car-service/ui";
import { PhotoManager } from "@/components/car-service/photos";
import { jobCardSummaryText, saveJobCardImage, shareJobCard } from "@/lib/job-card-image";
import { OdooOrderPanel } from "@/components/car-service/odoo-order-panel";
import { FinalInspectionSheet } from "@/components/car-service/final-inspection";

const PROGRESS: JobStatus[] = ["open", "in_progress", "completed"];

/** The next thing to do for each status: one big obvious button instead of a row of status chips. */
const NEXT_STEP: Record<JobStatus, { label: string; to: JobStatus } | null> = {
    open: { label: "Start work", to: "in_progress" },
    in_progress: { label: "Mark completed", to: "completed" },
    completed: { label: "Reopen job", to: "in_progress" },
    cancelled: { label: "Reopen job", to: "open" },
};

const ACTION_LABELS: Record<string, string> = {
    created: "Job opened",
    edited: "Job edited",
    converted: "Sent to Odoo",
    open: "Reopened",
    in_progress: "Work started",
    completed: "Marked completed",
    cancelled: "Cancelled",
};

function ResultBadge({ result }: { result: string }) {
    const style = result === "ok" ? "bg-emerald-100 text-emerald-800" : result === "attention" ? "bg-amber-100 text-amber-900" : "bg-(--chip) text-(--ink-soft)";
    return <span className={`justify-self-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${style}`}>{result === "ok" ? "OK" : result === "attention" ? "Attention" : result === "na" ? "N/A" : "-"}</span>;
}

const card = "rounded-2xl border border-(--line) bg-(--card) p-5";

export default function JobOrderDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ photoErrors?: string }> }) {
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
            .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Failed to load the job order."));
        return () => {
            cancelled = true;
        };
    }, [id]);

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
            setError(err instanceof Error ? err.message : "Could not change the status.");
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
            setFinishError(err instanceof Error ? err.message : "Could not complete the job.");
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
                flash("The job card image was saved. Attach it in the WhatsApp chat that just opened.");
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not prepare the job card.");
        } finally {
            setSharing(false);
        }
    }

    async function saveImage() {
        if (!order) return;
        try {
            await saveJobCardImage(order);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not save the image.");
        }
    }

    if (error && !order) return <p className="text-sm text-red-600">{error}</p>;
    if (!order) {
        return (
            <div className="mx-auto max-w-2xl animate-pulse space-y-4" aria-busy="true" aria-label="Loading">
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
                <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Job orders
            </Link>

            {/* who and what */}
            <div className={card}>
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <p className="text-xs text-(--ink-soft)">{order.number} · {new Date(order.createdAt).toLocaleDateString("en-GB", { dateStyle: "medium" })}</p>
                        <p className="mt-1 inline-block rounded-lg border-2 border-(--ink) bg-white px-3 py-1 text-2xl font-extrabold tracking-wide">{order.vehicle.plate}</p>
                        <p className="mt-1.5 text-sm">{[order.vehicle.make, order.vehicle.model, order.vehicle.year].filter(Boolean).join(" ") || "Vehicle details not entered"}{order.vehicle.odometer !== null ? ` · ${order.vehicle.odometer.toLocaleString()} km` : ""}</p>
                    </div>
                    <div className="shrink-0 text-right">
                        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_STYLES[order.status]}`}>{JOB_STATUSES.find((item) => item.value === order.status)?.label}</span>
                        <p className="mt-2 font-display text-2xl tabular-nums">AED {formatMoney(order.totals.total)}</p>
                        <p className="text-xs text-(--ink-soft)">incl. {order.totals.vatPercent}% VAT</p>
                    </div>
                </div>

                <p className="mt-3 text-xs text-(--ink-soft)">
                    Opened by <span className="font-semibold text-(--ink)">{order.technician}</span>
                    {completion && order.status === "completed" ? <> · Completed by <span className="font-semibold text-(--ink)">{completion.by}</span> on {new Date(completion.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</> : null}
                </p>

                <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-(--chip) p-3">
                    <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{order.customer.name}</p>
                        <p className="text-xs text-(--ink-soft)">+{order.customer.phone}</p>
                    </div>
                    <a href={`tel:+${order.customer.phone}`} aria-label="Call the customer" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-(--line) bg-white"><Phone className="h-4 w-4" aria-hidden="true" /></a>
                </div>

                {/* progress */}
                {order.status !== "cancelled" ? (
                    <ol className="mt-4 flex items-center gap-2" aria-label="Job progress">
                        {PROGRESS.map((status, index) => (
                            <li key={status} className="flex flex-1 flex-col items-center gap-1">
                                <span className={`h-2 w-full rounded-full ${index <= progressIndex ? "bg-(--brand)" : "bg-(--chip)"}`} />
                                <span className={`text-xs ${index === progressIndex ? "font-semibold" : "text-(--ink-soft)"}`}>{JOB_STATUSES.find((item) => item.value === status)?.label}</span>
                            </li>
                        ))}
                    </ol>
                ) : <p className="mt-4 rounded-xl bg-neutral-100 p-3 text-sm">This job was cancelled.</p>}

                {next ? (
                    <button type="button" disabled={busy} onClick={() => (next.to === "completed" ? (setFinishError(null), setFinishing(true)) : void setStatus(next.to))} className="mt-4 flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-(--brand) text-base font-semibold text-white disabled:opacity-60">
                        <Check className="h-5 w-5" aria-hidden="true" /> {next.label}
                    </button>
                ) : null}
            </div>

            {photoErrors ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The job order is saved, but {photoErrors} photo(s) could not be uploaded. Add them again in Car photos below.</p> : null}
            {notice ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800" role="status">{notice}</p> : null}
            {error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p> : null}

            {/* share and print */}
            <button type="button" disabled={sharing} onClick={() => void sendOnWhatsApp()} className="flex h-16 w-full items-center justify-center gap-2 rounded-2xl bg-[#25D366] text-base font-semibold text-white disabled:opacity-60">
                <MessageCircle className="h-5 w-5" aria-hidden="true" /> {sharing ? "Preparing the job card..." : "Send job card on WhatsApp"}
            </button>
            <a href={whatsappLink(order.customer.phone, jobCardSummaryText(order, message))} target="_blank" rel="noreferrer" className="-mt-2 block text-center text-sm text-(--ink-soft) underline">
                Or send it as a text message to +{normalizePhone(order.customer.phone)}
            </a>
            <div className="flex gap-2">
                <a href={`/jobcard/${order.shareToken}?print=1`} target="_blank" rel="noreferrer" className={secondary}><Printer className="h-4 w-4" aria-hidden="true" /> Print</a>
                {editable ? <Link href={`/car-service/orders/${order.id}/edit`} className={secondary}><Pencil className="h-4 w-4" aria-hidden="true" /> Edit</Link> : null}
                <button type="button" onClick={() => void saveImage()} className={secondary}><Download className="h-4 w-4" aria-hidden="true" /> Save image</button>
            </div>

            {/* work */}
            <div className={card}>
                <div className="flex items-center justify-between gap-3">
                    <h2 className="font-display text-xl">Work</h2>
                    {editable ? <Link href={`/car-service/orders/${order.id}/edit`} className="text-sm font-medium underline">Edit</Link> : null}
                </div>
                {lines.length === 0 ? <p className="mt-2 text-sm text-(--ink-soft)">No services or tires on this job.</p> : (
                    <ul className="mt-2 divide-y divide-(--line)">
                        {lines.map((line) => (
                            <li key={line.key} className="flex items-start justify-between gap-3 py-3">
                                <div className="min-w-0">
                                    <p className="text-sm font-medium leading-snug">{line.label}</p>
                                    <p className="text-xs text-(--ink-soft)">{line.qty} × {line.price > 0 ? formatMoney(line.price) : "no price"}</p>
                                </div>
                                {line.price > 0 || !editable ? (
                                    <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(line.qty * line.price)}</span>
                                ) : (
                                    <Link href={`/car-service/orders/${order.id}/edit`} className="shrink-0 rounded-lg bg-amber-100 px-3 py-1.5 text-sm font-semibold text-amber-900">Set price</Link>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
                {unpriced > 0 && editable ? <p className="mt-2 flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> {unpriced} line(s) have no price.</p> : null}
                <dl className="mt-3 space-y-1 border-t border-(--line) pt-3 text-sm">
                    <div className="flex justify-between"><dt className="text-(--ink-soft)">Subtotal</dt><dd className="tabular-nums">AED {formatMoney(order.totals.subtotal)}</dd></div>
                    <div className="flex justify-between"><dt className="text-(--ink-soft)">VAT {order.totals.vatPercent}%</dt><dd className="tabular-nums">AED {formatMoney(order.totals.vat)}</dd></div>
                    <div className="flex justify-between text-base font-bold"><dt>Total</dt><dd className="tabular-nums">AED {formatMoney(order.totals.total)}</dd></div>
                </dl>
            </div>

            <OdooOrderPanel order={order} onChange={setOrder} />

            {/* photos */}
            <div className={card}>
                <h2 className="font-display text-xl">Car photos</h2>
                <div className="mt-3"><PhotoManager orderId={order.id} /></div>
            </div>

            {/* inspection */}
            {order.checks.length > 0 || after ? (
                <div className={card}>
                    <h2 className="font-display text-xl">Inspection</h2>
                    {attention.length > 0 && !after ? <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900">Needs attention: {attention.map((check) => check.label).join(", ")}</p> : null}
                    <div className="mt-3 grid grid-cols-[1fr_5.5rem_5.5rem] items-center gap-x-2 text-xs font-semibold uppercase tracking-wide text-(--ink-soft)">
                        <span />
                        <span className="text-center">Before</span>
                        <span className="text-center">{after ? "After" : "After work"}</span>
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
                    {!after ? <p className="mt-2 text-xs text-(--ink-soft)">The inspection after the work is filled in when you mark the job completed.</p> : null}
                </div>
            ) : null}

            {/* notes and reminder */}
            {order.notes || order.nextServiceDate || order.nextServiceKm ? (
                <div className={card}>
                    <h2 className="font-display text-xl">Notes</h2>
                    {order.notes ? <p className="mt-2 whitespace-pre-wrap text-sm">{order.notes}</p> : null}
                    {order.nextServiceDate || order.nextServiceKm ? (
                        <p className="mt-3 rounded-xl bg-(--chip) p-3 text-sm">
                            Next service: {[order.nextServiceDate && new Date(`${order.nextServiceDate}T00:00:00`).toLocaleDateString("en-GB", { dateStyle: "medium" }), order.nextServiceKm && `at ${order.nextServiceKm.toLocaleString()} km`].filter(Boolean).join(" or ")}
                        </p>
                    ) : null}
                </div>
            ) : null}

            <div className={card}>
                <h2 className="font-display text-xl">Activity</h2>
                <ol className="mt-3 space-y-3 border-l-2 border-(--line) pl-4">
                    {[...history].reverse().map((entry, index) => (
                        <li key={`${entry.at}-${index}`} className="relative text-sm">
                            <span className="absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full bg-(--brand)" aria-hidden="true" />
                            <p className="font-medium">{ACTION_LABELS[entry.action]} <span className="font-normal text-(--ink-soft)">by</span> {entry.by}</p>
                            <p className="text-xs text-(--ink-soft)">{new Date(entry.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</p>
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
                            <span>Cancel this job?</span>
                            <button type="button" disabled={busy} onClick={() => void setStatus("cancelled")} className="h-11 rounded-xl bg-red-600 px-4 font-semibold text-white disabled:opacity-60">Yes, cancel it</button>
                            <button type="button" onClick={() => setConfirmCancel(false)} className="h-11 rounded-xl border border-(--line) px-4 font-medium">No</button>
                        </div>
                    ) : (
                        <button type="button" onClick={() => setConfirmCancel(true)} className="text-sm text-red-700 underline">Cancel this job</button>
                    )}
                </div>
            ) : null}
        </section>
    );
}
