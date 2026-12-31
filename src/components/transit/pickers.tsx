"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Plus, Search, X } from "lucide-react";
import { useI18n } from "@/lib/i18n/provider";
import {
    importTransitPurchaseOrder,
    searchTransitProducts,
    searchTransitPurchaseOrders,
    type TransitImportedPo,
    type TransitPoOption,
    type TransitProduct,
} from "@/lib/client-transit";

export const fieldClass = "h-11 w-full rounded-xl border border-(--line) bg-white px-3 text-sm outline-none focus:border-(--brand) disabled:bg-(--chip)";

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
    const { t } = useI18n();
    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
            <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-t-3xl bg-(--card) p-5 shadow-xl sm:rounded-3xl">
                <div className="mb-3 flex items-center justify-between gap-3">
                    <h2 className="font-display text-xl">{title}</h2>
                    <button type="button" onClick={onClose} aria-label={t("common.close")} className="flex h-10 w-10 items-center justify-center rounded-xl hover:bg-(--chip)">
                        <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                </div>
                {children}
            </div>
        </div>
    );
}

/** Find a purchase order in Odoo and bring it in exactly as it is (lines, quantities, cost, CBM and weight). */
export function PoImportDialog({ onClose, onImported }: { onClose: () => void; onImported: (po: TransitImportedPo) => void | Promise<void> }) {
    const { t } = useI18n();
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<TransitPoOption[]>([]);
    const [loading, setLoading] = useState(true);
    const [importingId, setImportingId] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            setLoading(true);
            setError(null);
            try {
                const data = await searchTransitPurchaseOrders(query.trim());
                if (!cancelled) setResults(data.purchaseOrders);
            } catch (err) {
                if (!cancelled) setError(err instanceof Error ? err.message : t("tc.po.searchFailed"));
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, 300);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [query, t]);

    async function choose(option: TransitPoOption) {
        setImportingId(option.id);
        setError(null);
        try {
            const data = await importTransitPurchaseOrder(option.id);
            await onImported(data.purchaseOrder);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("tc.po.importFailed"));
            setImportingId(null);
        }
    }

    return (
        <Modal title={t("tc.po.title")} onClose={onClose}>
            <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("tc.po.searchPh")} className={`${fieldClass} ps-9`} />
            </div>
            {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
            <div className="mt-3 min-h-40 flex-1 overflow-y-auto">
                {loading ? (
                    <p className="flex items-center gap-2 py-6 text-sm text-(--ink-soft)">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        {t("common.loading")}
                    </p>
                ) : results.length === 0 ? (
                    <p className="py-6 text-sm text-(--ink-soft)">{t("tc.po.none")}</p>
                ) : (
                    <ul className="divide-y divide-(--line)">
                        {results.map((option) => (
                            <li key={option.id}>
                                <button type="button" disabled={importingId !== null} onClick={() => void choose(option)} className="flex w-full items-center gap-3 px-2 py-3 text-start hover:bg-(--chip) disabled:opacity-60">
                                    <span className="min-w-0 flex-1">
                                        <span className="block text-sm font-semibold">{option.name}</span>
                                        <span className="block truncate text-xs text-(--ink-soft)">{option.vendorName}</span>
                                    </span>
                                    <span className="text-xs tabular-nums text-(--ink-soft)">{option.dateOrder.slice(0, 10)}</span>
                                    {importingId === option.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </Modal>
    );
}

/** Search Odoo products and add one to the order with its cost, CBM and weight filled from Odoo. */
export function ProductPicker({ onPick }: { onPick: (product: TransitProduct) => void }) {
    const { t } = useI18n();
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<TransitProduct[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const trimmed = query.trim();
        if (trimmed.length < 2) return;
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            setLoading(true);
            setError(null);
            try {
                const data = await searchTransitProducts(trimmed);
                if (!cancelled) setResults(data.products);
            } catch (err) {
                if (!cancelled) setError(err instanceof Error ? err.message : t("tc.product.searchFailed"));
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, 350);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [query, t]);

    useEffect(() => {
        function onDown(event: MouseEvent) {
            if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
        }
        document.addEventListener("mousedown", onDown);
        return () => document.removeEventListener("mousedown", onDown);
    }, []);

    const shown = query.trim().length >= 2 ? results : [];
    return (
        <div ref={box} className="relative">
            <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)" aria-hidden="true" />
                <input
                    value={query}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setOpen(true);
                    }}
                    onFocus={() => setOpen(true)}
                    placeholder={t("tc.product.searchPh")}
                    className={`${fieldClass} ps-9`}
                />
                {loading ? <Loader2 className="absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin" aria-hidden="true" /> : null}
            </div>
            {open && query.trim().length >= 2 ? (
                <div className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-(--line) bg-white shadow-lg">
                    {error ? <p className="p-3 text-sm text-red-600">{error}</p> : null}
                    {!loading && !error && shown.length === 0 ? <p className="p-3 text-sm text-(--ink-soft)">{t("select.noMatch")}</p> : null}
                    {shown.map((product) => (
                        <button
                            key={product.productId}
                            type="button"
                            onClick={() => {
                                onPick(product);
                                setQuery("");
                                setResults([]);
                                setOpen(false);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-(--chip)"
                        >
                            <Plus className="h-4 w-4 shrink-0 text-(--brand)" aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate">{product.name}</span>
                            <span className="shrink-0 text-xs tabular-nums text-(--ink-soft)">{product.cbm ? `${product.cbm.toFixed(3)} m³` : t("tc.noCbm")}</span>
                        </button>
                    ))}
                </div>
            ) : null}
        </div>
    );
}
