"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Download, Search } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { getPurchaseFromBackorderReport } from "@/lib/client-odoo";
import { PurchaseFromBackorderRow } from "@/types/odoo";
import { writeWorkbook } from "@/lib/client-activity";
import { useI18n } from "@/lib/i18n/provider";

function sanitizeFileName(value: string) {
    return (
        value
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "report"
    );
}

export default function PurchaseFromBackorderPage() {
    const { t, tn } = useI18n();
    const { user } = useAuth();

    const [rows, setRows] = useState<PurchaseFromBackorderRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState("");
    const [exporting, setExporting] = useState(false);

    useEffect(() => {
        async function loadReport() {
            if (!user) {
                setRows([]);
                setLoading(false);
                return;
            }

            setLoading(true);
            setError(null);

            try {
                const data = await getPurchaseFromBackorderReport();
                setRows(data.rows);
            } catch (loadError) {
                setError(
                    loadError instanceof Error
                        ? loadError.message
                        : t("pofb.failedToLoadPurchase")
                );
            } finally {
                setLoading(false);
            }
        }

        void loadReport();
    }, [user, t]);

    const filteredRows = useMemo(() => {
        const query = search.trim().toLowerCase();
        if (!query) {
            return rows;
        }

        return rows.filter((row) => {
            const haystack = [
                row.categoryName,
                row.productName,
                String(row.productId ?? ""),
                String(row.productVariantId ?? ""),
            ]
                .join(" ")
                .toLowerCase();

            return haystack.includes(query);
        });
    }, [rows, search]);

    const sortedRows = useMemo(() => {
        return [...filteredRows].sort((a, b) => {
            const categoryCompare = a.categoryName.localeCompare(b.categoryName);
            if (categoryCompare !== 0) {
                return categoryCompare;
            }

            return a.productName.localeCompare(b.productName);
        });
    }, [filteredRows]);

    async function handleExportExcel() {
        if (sortedRows.length === 0) {
            return;
        }

        setExporting(true);
        setError(null);

        try {
            const XLSX = await import("xlsx");
            const exportData = sortedRows.map((row) => ({
                [t("pofb.category")]: row.categoryName,
                [t("pofb.productName")]: row.productName,
                [t("pofb.templateId")]: row.productId ?? "",
                [t("pofb.variantId")]: row.productVariantId ?? "",
                [t("pofb.pendingQty")]: Math.ceil(row.pendingQuantity),
                [t("pofb.orderedQty")]: Math.ceil(row.orderedQuantity),
                [t("pofb.availableQty")]: Math.ceil(row.availableQuantity),
                [t("pofb.backorders")]: row.backorderCount,
            }));

            const worksheet = XLSX.utils.json_to_sheet(exportData);
            worksheet["!cols"] = [
                { wch: 24 },
                { wch: 40 },
                { wch: 18 },
                { wch: 18 },
                { wch: 18 },
                { wch: 18 },
                { wch: 18 },
                { wch: 16 },
            ];

            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, "Backorder Purchase");

            const dateStamp = new Date().toISOString().slice(0, 10);
            writeWorkbook(XLSX, 
                workbook,
                `purchase-from-backorder-${sanitizeFileName(dateStamp)}.xlsx`
            );
        } catch (exportError) {
            setError(
                exportError instanceof Error
                    ? exportError.message
                    : t("pofb.failedToExportExcel")
            );
        } finally {
            setExporting(false);
        }
    }

    return (
        <section>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <Link
                        href="/purchase-order"
                        className="inline-flex items-center gap-2 text-sm font-medium text-(--ink-soft)"
                    >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        {t("pofb.backToPurchaseOrder")}
                    </Link>
                    <h1 className="mt-3 font-display text-3xl">{t("pofb.purchaseFromBackorder")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("pofb.productsFromSavedBackorders")}
                    </p>
                </div>

                <button
                    type="button"
                    onClick={() => void handleExportExcel()}
                    disabled={exporting || sortedRows.length === 0}
                    className="inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    {exporting ? t("pofb.exportingExcel") : t("pofb.exportExcel")}
                </button>
            </div>

            <div className="mt-5 rounded-2xl border border-(--line) bg-(--card) p-4">
                <label className="relative block">
                    <Search
                        className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                        aria-hidden="true"
                    />
                    <input
                        type="search"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={t("pofb.searchByCategoryProduct")}
                        className="w-full rounded-xl border border-(--line) bg-white py-2 ps-10 pe-4 text-sm"
                    />
                </label>
                <p className="mt-2 text-xs text-(--ink-soft)">
                    {tn("pofb.showing", sortedRows.length)}
                </p>
                {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
            </div>

            {loading ? <p className="mt-4 text-sm">{t("pofb.loadingBackorderReport")}</p> : null}

            {!loading && sortedRows.length === 0 ? (
                <p className="mt-4 text-sm text-(--ink-soft)">
                    {t("pofb.noProductsFoundFor")}
                </p>
            ) : null}

            {!loading && sortedRows.length > 0 ? (
                <div className="mt-4 overflow-x-auto rounded-2xl border border-(--line)">
                    <table className="min-w-full border-collapse text-start text-sm">
                        <thead className="bg-(--chip) text-(--ink-soft)">
                            <tr>
                                <th className="px-4 py-3 font-medium">{t("pofb.category")}</th>
                                <th className="px-4 py-3 font-medium">{t("pofb.productName")}</th>
                                <th className="px-4 py-3 font-medium">{t("pofb.templateId")}</th>
                                <th className="px-4 py-3 font-medium">{t("pofb.variantId")}</th>
                                <th className="px-4 py-3 font-medium">{t("pofb.pendingQty")}</th>
                                <th className="px-4 py-3 font-medium">{t("pofb.orderedQty")}</th>
                                <th className="px-4 py-3 font-medium">{t("pofb.availableQty")}</th>
                                <th className="px-4 py-3 font-medium">{t("pofb.backorders")}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {sortedRows.map((row, index) => (
                                <tr
                                    key={`${row.productId ?? "na"}-${row.productVariantId ?? "na"}-${index}`}
                                    className="border-t border-(--line)"
                                >
                                    <td className="px-4 py-3">{row.categoryName}</td>
                                    <td className="px-4 py-3">{row.productName}</td>
                                    <td className="px-4 py-3">{row.productId ?? "-"}</td>
                                    <td className="px-4 py-3">{row.productVariantId ?? "-"}</td>
                                    <td className="px-4 py-3 font-medium text-amber-700">
                                        {Math.ceil(row.pendingQuantity)}
                                    </td>
                                    <td className="px-4 py-3">{Math.ceil(row.orderedQuantity)}</td>
                                    <td className="px-4 py-3">{Math.ceil(row.availableQuantity)}</td>
                                    <td className="px-4 py-3">{row.backorderCount}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : null}
        </section>
    );
}
