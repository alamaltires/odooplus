import { feeLabel, type TransitConfig, type TransitOrder, type TransitResult } from "@/lib/transit-costing";
import type { MessageKey } from "@/lib/i18n/messages/en";

const escapeHtml = (value: unknown) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/**
 * Opens the print dialog on a clean A4 sheet with every step and cost of one transit order
 * (choose "Save as PDF"). Done through the browser, not a PDF library, so Arabic text renders correctly.
 */
export function printTransitPdf(input: {
    order: TransitOrder;
    config: TransitConfig;
    result: TransitResult;
    t: Translate;
    locale: string;
    dir: "ltr" | "rtl";
    formatDate: (value: Date) => string;
}) {
    const { order, config, result, t, locale, dir } = input;
    const n = (value: number, digits = 2) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
    const money = (value: number) => `${n(value)} ${escapeHtml(order.currency)}`;
    const qty = (value: number) => n(value, Number.isInteger(value) ? 0 : 2);
    const originLabel = order.origin === "free-zone" ? t("tc.origin.freeZone") : t("tc.origin.immediate");
    const containerLabel = result.container ? `${result.container.label} × ${result.containerCount}` : "–";
    const stage2On = order.stage2.enabled;

    const feeRows = (fees: TransitResult["stage1Fees"]) =>
        fees.map((fee) => `<tr><td>${escapeHtml(feeLabel(fee, locale))}${fee.note ? ` <span class="muted">(${escapeHtml(fee.note)})</span>` : ""}</td><td class="num">${money(fee.amount)}</td></tr>`).join("");

    const productRows = order.lines
        .map((line, index) => {
            const row = result.lines[index];
            return `<tr>
                <td class="name">${escapeHtml(line.name)}</td>
                <td class="num">${qty(line.qty)}</td>
                <td class="num">${n(line.unitCost)}</td>
                <td class="num">${n(line.cbm, 3)}</td>
                <td class="num">${n(line.weightKg)}</td>
                <td class="num">${n(row.stage1Unit)}</td>
                ${stage2On ? `<td class="num">${n(row.stage2Unit)}</td>` : ""}
                <td class="num strong">${n(row.finalUnit)}</td>
                <td class="num">${n(row.finalTotal)}</td>
            </tr>`;
        })
        .join("");

    const containerRows = result.fills
        .map((fill) => {
            const percent = fill.capacityCbm > 0 ? (fill.usedCbm / fill.capacityCbm) * 100 : 0;
            return `<tr><td>${escapeHtml(t("tc.containerN", { n: fill.index + 1 }))}</td><td class="num">${n(fill.usedCbm, 2)} / ${n(fill.capacityCbm, 0)} m³</td><td class="num">${n(percent, 0)}%</td><td class="num">${n(fill.weightKg, 0)} kg</td></tr>`;
        })
        .join("");

    const shipmentRows = result.shipments
        .map((shipment) => {
            const items = shipment.items.map((item) => `${escapeHtml(item.name)} × ${qty(item.qty)}`).join("، ");
            return `<tr><td>${escapeHtml(t("tc.shipmentN", { n: shipment.index + 1 }))}</td><td>${items}</td><td class="num">${n(shipment.weightKg, 0)} kg</td></tr>`;
        })
        .join("");
    const groupRows = result.groups
        .map((group) => `<tr><td>${escapeHtml(t("tc.truckN", { n: group.index + 1 }))}</td><td>${group.shipments.map((index) => escapeHtml(t("tc.shipmentN", { n: index + 1 }))).join(" + ")}</td><td class="num">${n(group.weightKg, 0)} kg</td></tr>`)
        .join("");

    const html = `<!doctype html><html lang="${locale}" dir="${dir}"><head><meta charset="utf-8"><title>${escapeHtml(order.title || order.odooPoName || t("tc.app"))}</title>
<style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, "Segoe UI", Roboto, "Noto Sans Arabic", "Helvetica Neue", Arial, sans-serif; color: #1c1c1e; font-size: 11px; margin: 0; }
    h1 { font-size: 20px; margin: 0; }
    h2 { font-size: 13px; margin: 16px 0 6px; color: #e51a27; border-bottom: 1px solid #ecd4d6; padding-bottom: 3px; }
    .muted { color: #6b6b70; }
    .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #e51a27; padding-bottom: 8px; }
    .cards { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 10px; }
    .card { border: 1px solid #d9d9de; border-radius: 6px; padding: 6px 8px; }
    .card b { display: block; font-size: 13px; margin-top: 2px; }
    .card.net { border-color: #e51a27; background: #fff4f4; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 4px 6px; border-bottom: 1px solid #e6e6ea; text-align: start; vertical-align: top; }
    th { background: #f3f3f6; font-size: 10px; color: #555; }
    td.num, th.num { text-align: end; white-space: nowrap; font-variant-numeric: tabular-nums; }
    td.name { font-weight: 600; }
    .strong { font-weight: 700; }
    tfoot td { font-weight: 700; background: #f3f3f6; border-top: 2px solid #c9c9d0; }
    tr { break-inside: avoid; }
    thead { display: table-header-group; }
    .step { break-inside: avoid; }
</style></head><body>
    <div class="head">
        <div>
            <h1>${escapeHtml(order.title || order.odooPoName || t("tc.app"))}</h1>
            <div class="muted">${escapeHtml(t("tc.app"))}${order.odooPoName ? ` · ${escapeHtml(order.odooPoName)}` : ""}${order.vendorName ? ` · ${escapeHtml(order.vendorName)}` : ""}</div>
        </div>
        <div class="muted">${escapeHtml(input.formatDate(new Date()))}</div>
    </div>

    <div class="cards">
        <div class="card">${escapeHtml(t("tc.origin"))}<b>${escapeHtml(originLabel)}</b></div>
        <div class="card">${escapeHtml(t("tc.container"))}<b>${escapeHtml(containerLabel)}</b></div>
        <div class="card">${escapeHtml(t("tc.totalUnits"))}<b>${qty(result.totalQty)}</b></div>
        <div class="card">${escapeHtml(t("tc.totalCbm"))}<b>${n(result.totalCbm, 2)} m³</b></div>
        <div class="card">${escapeHtml(t("tc.goodsCost"))}<b>${money(result.totalCost)}</b></div>
        <div class="card">${escapeHtml(t("tc.stage1Fees"))}<b>${money(result.stage1Total)}</b></div>
        ${stage2On ? `<div class="card">${escapeHtml(t("tc.stage2Fees"))}<b>${money(result.stage2Total)}</b></div>` : `<div class="card">${escapeHtml(t("tc.totalWeight"))}<b>${n(result.totalWeightKg, 0)} kg</b></div>`}
        <div class="card net">${escapeHtml(t("tc.averageFinal"))}<b>${money(result.averageFinalUnit)}</b></div>
    </div>

    <div class="step">
        <h2>${escapeHtml(t("tc.pdf.step1"))}</h2>
        ${containerRows ? `<table><thead><tr><th>${escapeHtml(t("tc.container"))}</th><th class="num">${escapeHtml(t("tc.pdf.volume"))}</th><th class="num">${escapeHtml(t("tc.pdf.filled"))}</th><th class="num">${escapeHtml(t("tc.pdf.weight"))}</th></tr></thead><tbody>${containerRows}</tbody></table><br/>` : ""}
        <table><thead><tr><th>${escapeHtml(t("tc.fee"))}</th><th class="num">${escapeHtml(t("tc.amount"))}</th></tr></thead>
        <tbody>${feeRows(result.stage1Fees) || `<tr><td colspan="2" class="muted">${escapeHtml(t("tc.noFees"))}</td></tr>`}</tbody>
        <tfoot><tr><td>${escapeHtml(t("tc.stage1Total"))} (${money(result.stage1PerUnit)} / ${escapeHtml(t("tc.unit"))})</td><td class="num">${money(result.stage1Total)}</td></tr></tfoot></table>
    </div>

    ${
        stage2On
            ? `<div class="step"><h2>${escapeHtml(t("tc.pdf.step2"))}${order.stage2.customerName ? ` — ${escapeHtml(order.stage2.customerName)}` : ""}</h2>
        <table><thead><tr><th>${escapeHtml(t("tc.fee"))}</th><th class="num">${escapeHtml(t("tc.amount"))}</th></tr></thead>
        <tbody>${feeRows(result.stage2Fees)}</tbody>
        <tfoot><tr><td>${escapeHtml(t("tc.stage2Total"))} (${money(result.stage2PerUnit)} / ${escapeHtml(t("tc.unit"))})</td><td class="num">${money(result.stage2Total)}</td></tr></tfoot></table>
        ${
            shipmentRows
                ? `<h2>${escapeHtml(t("tc.pdf.deliveryPlan", { tons: config.borderMaxTons }))}</h2>
        <table><thead><tr><th>${escapeHtml(t("tc.pdf.shipment"))}</th><th>${escapeHtml(t("tc.pdf.contents"))}</th><th class="num">${escapeHtml(t("tc.pdf.weight"))}</th></tr></thead><tbody>${shipmentRows}</tbody></table><br/>
        <table><thead><tr><th>${escapeHtml(t("tc.pdf.deliveryTruck"))}</th><th>${escapeHtml(t("tc.pdf.carries"))}</th><th class="num">${escapeHtml(t("tc.pdf.weight"))}</th></tr></thead><tbody>${groupRows}</tbody></table>`
                : ""
        }</div>`
            : ""
    }

    <div class="step">
        <h2>${escapeHtml(t("tc.pdf.products"))}</h2>
        <table>
            <thead><tr><th>${escapeHtml(t("tc.product"))}</th><th class="num">${escapeHtml(t("tc.qty"))}</th><th class="num">${escapeHtml(t("tc.costPrice"))}</th><th class="num">${escapeHtml(t("tc.cbmUnit"))}</th><th class="num">${escapeHtml(t("tc.weightUnit"))}</th><th class="num">${escapeHtml(t("tc.stage1PerUnit"))}</th>${stage2On ? `<th class="num">${escapeHtml(t("tc.stage2PerUnit"))}</th>` : ""}<th class="num">${escapeHtml(t("tc.finalPrice"))}</th><th class="num">${escapeHtml(t("tc.lineTotal"))}</th></tr></thead>
            <tbody>${productRows}</tbody>
            <tfoot><tr><td>${escapeHtml(t("common.total"))}</td><td class="num">${qty(result.totalQty)}</td><td></td><td class="num">${n(result.totalCbm, 2)}</td><td class="num">${n(result.totalWeightKg, 0)}</td><td></td>${stage2On ? "<td></td>" : ""}<td class="num">${n(result.averageFinalUnit)}</td><td class="num">${n(result.grandTotal)}</td></tr></tfoot>
        </table>
    </div>
    ${order.notes ? `<h2>${escapeHtml(t("tc.notes"))}</h2><p>${escapeHtml(order.notes)}</p>` : ""}
</body></html>`;

    // A hidden iframe keeps the app page untouched while the sheet prints.
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(frame);

    const cleanup = () => window.setTimeout(() => frame.remove(), 1000);
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win) {
        frame.remove();
        throw new Error(t("tc.pdf.openFailed"));
    }
    doc.open();
    doc.write(html);
    doc.close();
    win.addEventListener("afterprint", cleanup);
    window.setTimeout(() => {
        win.focus();
        win.print();
        window.setTimeout(cleanup, 60_000);
    }, 250);
}
