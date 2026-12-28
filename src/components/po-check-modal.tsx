"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { OrderModal } from "@/components/my-documents";
import { useI18n } from "@/lib/i18n/provider";
import { fmtDate, fmtNumber } from "@/lib/i18n/format";

type Check = {
    lines: Array<{ productId: number; productName: string; ordered: number; received: number; unitCost: number; soldGross: number; returned: number; sold: number; left: number; other: number }>;
    sales: Array<{ orderId: number; orderName: string; customer: string; date: string; state: string; productName: string; qty: number; unitPrice: number; value: number }>;
};

const number = (value: number) => fmtNumber(value, { maximumFractionDigits: 2 });
const money = (value: number) => fmtNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (value: string) => {
    const date = new Date(`${value.replace(" ", "T")}Z`);
    return Number.isNaN(date.getTime()) ? "-" : fmtDate(date, { day: "numeric", month: "short", year: "numeric" });
};

/** A purchase order checked against its sales: per product what was bought, sold and is left, and the sales orders behind it. */
export function PurchaseOrderCheckModal({ poName, currency, startDate, endDate, check, onClose }: { poName: string; currency: string; startDate: string; endDate: string; check: Check; onClose: () => void }) {
    const { t } = useI18n();
    const [tab, setTab] = useState<"products" | "sales">("products");
    const [openOrder, setOpenOrder] = useState<{ id: number; name: string } | null>(null);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !openOrder) onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose, openOrder]);

    const total = (pick: (line: Check["lines"][number]) => number) => check.lines.reduce((sum, line) => sum + pick(line), 0);
    const salesQty = check.sales.reduce((sum, sale) => sum + sale.qty, 0);
    const salesValue = check.sales.reduce((sum, sale) => sum + sale.value, 0);

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
            <div role="dialog" aria-modal="true" aria-label={t("pocheck.dialog", { po: poName })} className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-(--line) bg-(--card) shadow-2xl">
                <div className="flex items-start justify-between gap-3 border-b border-(--line) px-5 py-4">
                    <div>
                        <h2 className="font-display text-xl">{t("pocheck.title", { po: poName })}</h2>
                        <p className="mt-1 text-sm text-(--ink-soft)">
                            {startDate} → {endDate}. {t("pocheck.intro")}
                        </p>
                    </div>
                    <button type="button" onClick={onClose} aria-label={t("pocheck.close")} className="rounded-lg p-1 text-(--ink-soft) hover:bg-(--chip)">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <div className="flex gap-2 border-b border-(--line) px-5 py-2" role="tablist">
                    {([
                        ["products", t("pocheck.tabProducts", { count: fmtNumber(check.lines.length) })],
                        ["sales", t("pocheck.tabSales", { count: fmtNumber(new Set(check.sales.map((sale) => sale.orderId)).size) })],
                    ] as const).map(([key, label]) => (
                        <button
                            key={key}
                            type="button"
                            role="tab"
                            aria-selected={tab === key}
                            onClick={() => setTab(key)}
                            className={`rounded-full border px-3 py-1 text-sm font-medium ${tab === key ? "border-(--brand) bg-(--brand) text-white" : "border-(--line) bg-white text-(--ink)"}`}
                        >
                            {label}
                        </button>
                    ))}
                </div>

                <div className="overflow-auto px-5 py-4">
                    {tab === "products" ? (
                        <>
                            <div className="overflow-x-auto rounded-xl border border-(--line)">
                                <table className="min-w-full border-collapse text-start text-sm">
                                    <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                                        <tr>
                                            <th className="px-3 py-2 font-medium">{t("pocheck.product")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("pocheck.ordered")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("pocheck.received")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("pocheck.unitCost")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("pocheck.delivered")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("pocheck.returned")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("pocheck.netSold")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("pocheck.left")}</th>
                                            <th className="px-3 py-2 text-end font-medium" title={t("pocheck.receivedButNeitherSold")}>{t("pocheck.other")}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {check.lines.map((line) => (
                                            <tr key={line.productId} className="border-t border-(--line)/70 align-top">
                                                <td className="px-3 py-2 font-medium">{line.productName}</td>
                                                <td className="px-3 py-2 text-end tabular-nums">{number(line.ordered)}</td>
                                                <td className="px-3 py-2 text-end tabular-nums">{number(line.received)}</td>
                                                <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">{money(line.unitCost)}</td>
                                                <td className="px-3 py-2 text-end tabular-nums">{number(line.soldGross)}</td>
                                                <td className="px-3 py-2 text-end tabular-nums">{line.returned ? number(line.returned) : "-"}</td>
                                                <td className="px-3 py-2 text-end font-semibold tabular-nums">{number(line.sold)}</td>
                                                <td className="px-3 py-2 text-end font-semibold tabular-nums">{number(line.left)}</td>
                                                <td className={`px-3 py-2 text-end tabular-nums ${Math.abs(line.other) > 0.005 ? "font-semibold text-amber-700" : "text-(--ink-soft)"}`}>{Math.abs(line.other) > 0.005 ? number(line.other) : "-"}</td>
                                            </tr>
                                        ))}
                                        <tr className="border-t-2 border-(--line) bg-(--chip) font-semibold">
                                            <td className="px-3 py-2">{t("pocheck.total")}</td>
                                            <td className="px-3 py-2 text-end tabular-nums">{number(total((line) => line.ordered))}</td>
                                            <td className="px-3 py-2 text-end tabular-nums">{number(total((line) => line.received))}</td>
                                            <td />
                                            <td className="px-3 py-2 text-end tabular-nums">{number(total((line) => line.soldGross))}</td>
                                            <td className="px-3 py-2 text-end tabular-nums">{number(total((line) => line.returned))}</td>
                                            <td className="px-3 py-2 text-end tabular-nums">{number(total((line) => line.sold))}</td>
                                            <td className="px-3 py-2 text-end tabular-nums">{number(total((line) => line.left))}</td>
                                            <td className="px-3 py-2 text-end tabular-nums">{number(total((line) => line.other))}</td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>
                            <p className="mt-3 text-xs text-(--ink-soft)">
                                {t("pocheck.formula", { currency })}
                            </p>
                        </>
                    ) : (
                        <>
                            <div className="overflow-x-auto rounded-xl border border-(--line)">
                                <table className="min-w-full border-collapse text-start text-sm">
                                    <thead className="bg-(--chip) text-xs text-(--ink-soft)">
                                        <tr>
                                            <th className="px-3 py-2 font-medium">{t("pocheck.salesOrder")}</th>
                                            <th className="px-3 py-2 font-medium">{t("pocheck.customer")}</th>
                                            <th className="px-3 py-2 font-medium">{t("pocheck.date")}</th>
                                            <th className="px-3 py-2 font-medium">{t("pocheck.product")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("pocheck.qtyFromThisPo")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("pocheck.unitPrice")}</th>
                                            <th className="px-3 py-2 text-end font-medium">{t("pocheck.value")}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {check.sales.length === 0 ? (
                                            <tr>
                                                <td colSpan={7} className="px-3 py-6 text-center text-(--ink-soft)">{t("pocheck.noneDelivered")}</td>
                                            </tr>
                                        ) : null}
                                        {check.sales.map((sale) => (
                                            <tr key={`${sale.orderId}|${sale.productName}`} className="border-t border-(--line)/70 align-top">
                                                <td className="whitespace-nowrap px-3 py-2 font-semibold">
                                                    <button type="button" onClick={() => setOpenOrder({ id: sale.orderId, name: sale.orderName })} className="text-(--brand) underline-offset-2 hover:underline" title={t("pocheck.openTheSalesOrder")}>
                                                        {sale.orderName}
                                                    </button>
                                                </td>
                                                <td className="px-3 py-2">{sale.customer || "-"}</td>
                                                <td className="whitespace-nowrap px-3 py-2">{day(sale.date)}</td>
                                                <td className="px-3 py-2">{sale.productName}</td>
                                                <td className="px-3 py-2 text-end tabular-nums">{number(sale.qty)}</td>
                                                <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">{money(sale.unitPrice)}</td>
                                                <td className="whitespace-nowrap px-3 py-2 text-end font-medium tabular-nums">{money(sale.value)}</td>
                                            </tr>
                                        ))}
                                        {check.sales.length > 0 ? (
                                            <tr className="border-t-2 border-(--line) bg-(--chip) font-semibold">
                                                <td className="px-3 py-2" colSpan={4}>{t("pocheck.total")}</td>
                                                <td className="px-3 py-2 text-end tabular-nums">{number(salesQty)}</td>
                                                <td />
                                                <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">{money(salesValue)}</td>
                                            </tr>
                                        ) : null}
                                    </tbody>
                                </table>
                            </div>
                            <p className="mt-3 text-xs text-(--ink-soft)">
                                {t("pocheck.salesNote", { currency })}
                            </p>
                        </>
                    )}
                </div>
            </div>
            {openOrder ? <OrderModal order={openOrder} anyOrder onClose={() => setOpenOrder(null)} /> : null}
        </div>
    );
}
