import { JOB_STATUSES, formatMoney, type JobOrder } from "@/lib/car-service-types";

// The job card is drawn straight onto a canvas (not converted from the page), so the file is the same on every phone,
// needs no library, and Arabic names are shaped by the browser's own text engine.

export type CardOrder = Pick<
    JobOrder,
    "shop" | "number" | "createdAt" | "status" | "customer" | "vehicle" | "services" | "tires" | "checks" | "postChecks" | "notes" | "nextServiceDate" | "nextServiceKm" | "totals" | "technician" | "history"
>;

const W = 1240;
const M = 64;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const RESULT = { ok: "OK", attention: "Needs attention", na: "N/A", "": "-" } as const;

export async function renderJobCardImage(order: CardOrder): Promise<Blob> {
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = 6000;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser cannot draw the job card.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, canvas.height);
    ctx.textBaseline = "alphabetic";

    type TextOptions = { size?: number; bold?: boolean; align?: CanvasTextAlign; color?: string };
    const setFont = (size: number, bold: boolean) => (ctx.font = `${bold ? 700 : 400} ${size}px ${FONT}`);
    const text = (value: string, x: number, baseline: number, { size = 26, bold = false, align = "left", color = "#000" }: TextOptions = {}) => {
        setFont(size, bold);
        ctx.fillStyle = color;
        ctx.textAlign = align;
        ctx.fillText(value, x, baseline);
    };
    const wrap = (value: string, maxWidth: number, size: number, bold = false): string[] => {
        setFont(size, bold);
        const lines: string[] = [];
        for (const paragraph of value.split("\n")) {
            let line = "";
            for (const word of paragraph.split(/\s+/).filter(Boolean)) {
                const attempt = line ? `${line} ${word}` : word;
                if (line && ctx.measureText(attempt).width > maxWidth) {
                    lines.push(line);
                    line = word;
                } else line = attempt;
            }
            lines.push(line);
        }
        return lines;
    };
    const rule = (at: number, color = "#000", width = 2) => {
        ctx.fillStyle = color;
        ctx.fillRect(M, at, W - 2 * M, width);
    };
    const heading = (label: string) => {
        text(label.toUpperCase(), M, y, { size: 22, bold: true, color: "#444" });
        y += 14;
    };

    let y = M + 30;

    // header: company and branch on the left, job card number on the right
    const company = order.shop.companyName || order.shop.name;
    const left = wrap(company, 700, 38, true);
    left.forEach((line, index) => text(line, M, y + index * 44, { size: 38, bold: true }));
    let headerBottom = y + (left.length - 1) * 44;
    const details = [
        order.shop.companyName && order.shop.companyName !== order.shop.name ? order.shop.name : "",
        order.shop.address,
        [order.shop.phone && `Tel ${order.shop.phone}`, order.shop.trn && `TRN ${order.shop.trn}`].filter(Boolean).join("   "),
    ].filter(Boolean);
    for (const line of details) {
        headerBottom += 34;
        text(line, M, headerBottom, { size: 25, color: "#222" });
    }
    text("JOB CARD", W - M, y, { size: 44, bold: true, align: "right" });
    text(order.number, W - M, y + 44, { size: 32, bold: true, align: "right" });
    text(new Date(order.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }), W - M, y + 82, { size: 24, align: "right", color: "#222" });
    text(`Status: ${JOB_STATUSES.find((item) => item.value === order.status)?.label ?? order.status}`, W - M, y + 116, { size: 24, align: "right", color: "#222" });
    y = Math.max(headerBottom, y + 116) + 28;
    rule(y, "#000", 4);
    y += 52;

    // customer and vehicle side by side
    heading("Customer");
    const top = y;
    text(order.customer.name, M, y + 28, { size: 32, bold: true });
    text(`+${order.customer.phone}`, M, y + 66, { size: 27 });
    y = top - 14;
    text("VEHICLE", W / 2 + 20, y, { size: 22, bold: true, color: "#444" });
    text(order.vehicle.plate, W / 2 + 20, top + 28, { size: 36, bold: true });
    const car = [order.vehicle.make, order.vehicle.model, order.vehicle.year].filter(Boolean).join(" ");
    text(car || "-", W / 2 + 20, top + 66, { size: 27 });
    let carBottom = top + 66;
    if (order.vehicle.odometer !== null) {
        carBottom += 36;
        text(`Odometer: ${order.vehicle.odometer.toLocaleString("en-US")} km`, W / 2 + 20, carBottom, { size: 25 });
    }
    y = Math.max(top + 66, carBottom) + 50;

    // work table
    heading("Work done");
    const lines = [
        ...order.services.map((line) => ({ label: line.label, qty: line.qty, price: line.price })),
        ...order.tires.map((line) => ({ label: line.name, qty: line.qty, price: line.price })),
    ];
    const qtyX = W - M - 330;
    const priceX = W - M - 170;
    const totalX = W - M;
    y += 22;
    text("Item", M, y, { size: 23, bold: true });
    text("Qty", qtyX, y, { size: 23, bold: true, align: "right" });
    text("Price", priceX, y, { size: 23, bold: true, align: "right" });
    text("Total", totalX, y, { size: 23, bold: true, align: "right" });
    y += 14;
    rule(y, "#000", 2);
    if (lines.length === 0) {
        y += 44;
        text("No lines.", M, y, { size: 26 });
    }
    for (const line of lines) {
        const wrapped = wrap(line.label, qtyX - M - 90, 27);
        y += 42;
        wrapped.forEach((part, index) => text(part, M, y + index * 34, { size: 27 }));
        text(String(line.qty), qtyX, y, { size: 27, align: "right" });
        text(formatMoney(line.price), priceX, y, { size: 27, align: "right" });
        text(formatMoney(line.qty * line.price), totalX, y, { size: 27, align: "right" });
        y += (wrapped.length - 1) * 34 + 16;
        rule(y, "#cfcfcf", 1);
    }

    // totals
    y += 20;
    const totalsLeft = W - M - 460;
    const row = (label: string, value: string, bold = false) => {
        y += 40;
        text(label, totalsLeft, y, { size: bold ? 32 : 27, bold });
        text(value, totalX, y, { size: bold ? 32 : 27, bold, align: "right" });
    };
    row("Subtotal", `AED ${formatMoney(order.totals.subtotal)}`);
    row(`VAT ${order.totals.vatPercent}%`, `AED ${formatMoney(order.totals.vat)}`);
    y += 12;
    rule(y + 6, "#000", 2);
    y += 6;
    row("Total", `AED ${formatMoney(order.totals.total)}`, true);
    y += 48;

    // inspection: before and after the work
    const after = new Map((order.postChecks ?? []).map((check) => [check.id, check.result]));
    const checks = order.checks.length > 0 ? order.checks : (order.postChecks ?? []).map((check) => ({ ...check, result: "" as const }));
    if (checks.length > 0) {
        heading("Inspection");
        y += 22;
        const beforeX = W - M - (after.size > 0 ? 330 : 0) - 260;
        text("Check", M, y, { size: 23, bold: true });
        text("Before", beforeX, y, { size: 23, bold: true });
        if (after.size > 0) text("After", W - M - 260, y, { size: 23, bold: true });
        y += 14;
        rule(y, "#000", 2);
        for (const check of checks) {
            y += 40;
            text(check.label, M, y, { size: 26 });
            text(RESULT[check.result], beforeX, y, { size: 26, bold: check.result === "attention" });
            if (after.size > 0) {
                const result = after.get(check.id) ?? "";
                text(RESULT[result], W - M - 260, y, { size: 26, bold: result === "attention" });
            }
            y += 12;
            rule(y, "#cfcfcf", 1);
        }
        y += 48;
    }

    if (order.notes) {
        heading("Notes");
        for (const part of wrap(order.notes, W - 2 * M, 26)) {
            y += 36;
            text(part, M, y, { size: 26 });
        }
        y += 44;
    }

    if (order.nextServiceDate || order.nextServiceKm) {
        const next = [
            order.nextServiceDate && new Date(`${order.nextServiceDate}T00:00:00`).toLocaleDateString("en-GB", { dateStyle: "medium" }),
            order.nextServiceKm && `at ${order.nextServiceKm.toLocaleString("en-US")} km`,
        ].filter(Boolean).join(" or ");
        ctx.strokeStyle = "#000";
        ctx.lineWidth = 2;
        ctx.strokeRect(M, y, W - 2 * M, 64);
        text(`Next service: ${next}`, M + 20, y + 42, { size: 27 });
        y += 64 + 48;
    }

    // footer
    const completion = [...(order.history ?? [])].reverse().find((entry) => entry.action === "completed");
    y += 40;
    rule(y, "#000", 2);
    rule(y, "#000", 2);
    text(`Opened by: ${order.technician}`, M, y + 36, { size: 25 });
    if (completion && order.status === "completed") text(`Completed by: ${completion.by}`, M, y + 72, { size: 25 });
    text("Customer signature", W / 2 + 40, y + 36, { size: 25, color: "#444" });
    y += 110;

    const out = document.createElement("canvas");
    out.width = W;
    out.height = Math.min(canvas.height, y + M / 2);
    const outCtx = out.getContext("2d");
    if (!outCtx) throw new Error("This browser cannot draw the job card.");
    outCtx.drawImage(canvas, 0, 0);
    return new Promise((resolve, reject) => out.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not create the image."))), "image/png"));
}

export function jobCardFileName(order: Pick<CardOrder, "number" | "vehicle">) {
    return `${order.number} ${order.vehicle.plate}`.replace(/[\\/:*?"<>|]+/g, "-").trim() + ".png";
}

/** Plain-text version of the job card, for when a file cannot be sent. */
export function jobCardSummaryText(order: CardOrder, intro: string): string {
    const lines = [
        ...order.services.map((line) => `${line.qty} x ${line.label}`),
        ...order.tires.map((line) => `${line.qty} x ${line.name}`),
    ];
    return [intro, "", `Job card ${order.number}`, `Vehicle: ${order.vehicle.plate}`, ...lines.map((line) => `- ${line}`), "", `Total incl. ${order.totals.vatPercent}% VAT: AED ${formatMoney(order.totals.total)}`, "", order.shop.companyName || order.shop.name].join("\n");
}

/**
 * Hands the job card image to the phone's share sheet (WhatsApp is one of its choices). Where files cannot be shared
 * (most computers) it saves the image instead, and the caller opens the chat to attach it.
 */
export async function shareJobCard(order: CardOrder, message: string): Promise<"shared" | "saved" | "cancelled"> {
    const blob = await renderJobCardImage(order);
    const file = new File([blob], jobCardFileName(order), { type: "image/png" });
    if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
        try {
            await navigator.share({ files: [file], text: message });
            return "shared";
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
            // any other failure: fall through and save the image instead
        }
    }
    downloadBlob(blob, file.name);
    return "saved";
}

export async function saveJobCardImage(order: CardOrder) {
    downloadBlob(await renderJobCardImage(order), jobCardFileName(order));
}

function downloadBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
