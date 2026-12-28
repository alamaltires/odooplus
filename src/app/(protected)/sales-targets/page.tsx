"use client";

import Link from "next/link";
import { Fragment, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Banknote, ChevronDown, Gauge, History, ListTree, Mail, Package, Plus, Receipt, Target, Trash2, Wallet } from "lucide-react";
import {
    getAllSalesTargets,
    getSalesTarget,
    markSalesTargetBrandMarketingEmailSent,
    saveSalesTarget,
} from "@/lib/firestore-settings";
import {
    getProductBrands,
    getSalespeople,
    sendSalesTargetEmail,
    sendSalesTargetBrandMarketingEmail,
    getSalespersonMonthlyInvoices,
} from "@/lib/client-odoo";
import { useAuth } from "@/lib/auth-context";
import { Select2 } from "@/components/select2";
import { logActivity } from "@/lib/client-activity";
import {
    OdooSalesperson,
    OdooSalespersonMonthlyInvoices,
    SalesTargetBrand,
    SalesTargetRecord,
} from "@/types/odoo";
import { useI18n } from "@/lib/i18n/provider";
import { fmtNumber, getMonths } from "@/lib/i18n/format";


function formatNumber(value: number) {
    return value.toLocaleString(undefined, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    });
}

function formatCurrency(value: number, currencyCode = "AED") {
    return `${currencyCode} ${formatNumber(value)}`;
}

function currentMonth() {
    return new Date().getMonth() + 1;
}

function currentYear() {
    return new Date().getFullYear();
}

const GENERAL_BRAND_VALUE = "general";
// Bump the "v5" suffix whenever the persisted report shape changes, so a
// stale cached report from an older build (missing newer fields, e.g.
// brandTotals) is discarded instead of silently restored with defaults.
const REPORT_STATE_STORAGE_KEY = "sales-targets:report-state:v5";

type PersistedReportState = {
    selectedSalespersonId: string;
    selectedMonth: string;
    selectedYear: string;
    includeCreditNotes: string;
    creditNotesApplied: string;
    report: OdooSalespersonMonthlyInvoices;
    target: SalesTargetRecord | null;
};

type Brand = {
    id: number;
    name: string;
    type?: string;
};

type TargetEntryInput = {
    brandValue: string;
    targetAmount: string;
};

/**
 * Reports can be restored from sessionStorage (see REPORT_STATE_STORAGE_KEY),
 * including ones cached by an older build that didn't have the currency
 * fields below. Backfill them so rendering never has to assume they exist.
 */
function normalizeReport(report: OdooSalespersonMonthlyInvoices): OdooSalespersonMonthlyInvoices {
    return {
        ...report,
        primaryCurrencyCode: report.primaryCurrencyCode || "AED",
        currencyTotals: Array.isArray(report.currencyTotals) ? report.currencyTotals : [],
        creditNoteCurrencyTotals: Array.isArray(report.creditNoteCurrencyTotals)
            ? report.creditNoteCurrencyTotals
            : [],
        brandTotals: Array.isArray(report.brandTotals) ? report.brandTotals : [],
        creditNoteBrandTotals: Array.isArray(report.creditNoteBrandTotals) ? report.creditNoteBrandTotals : [],
    };
}

const formatQty = (value: number) => fmtNumber(value, { maximumFractionDigits: 2 });

function emptyTargetEntry(): TargetEntryInput {
    return {
        brandValue: GENERAL_BRAND_VALUE,
        targetAmount: "",
    };
}

/** Strips anything but digits and a single decimal point, so typed/pasted
 * text (including an already-formatted "12,000") always reduces to a plain
 * numeric string — what `targetAmount` is actually stored and parsed as. */
function sanitizeNumericInput(value: string): string {
    const cleaned = value.replace(/[^\d.]/g, "");
    const firstDotIndex = cleaned.indexOf(".");
    if (firstDotIndex === -1) {
        return cleaned;
    }
    return cleaned.slice(0, firstDotIndex + 1) + cleaned.slice(firstDotIndex + 1).replace(/\./g, "");
}

/** Adds thousand separators to a plain numeric string for display, keeping
 * a trailing decimal point/zeros intact while the user is still typing. */
function formatThousands(rawValue: string): string {
    if (!rawValue) {
        return "";
    }
    const [integerPart, decimalPart] = rawValue.split(".");
    const groupedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return decimalPart !== undefined ? `${groupedInteger}.${decimalPart}` : groupedInteger;
}

/** Progress colour by how far along the target is: red → amber → green → emerald once reached. */
function progressGradient(percent: number) {
    if (percent >= 100) return "#059669";
    if (percent >= 75) return "#16a34a";
    if (percent >= 50) return "#d97706";
    return "#dc2626";
}

function ProgressBar({
    total,
    target,
    currencyCode,
}: {
    total: number;
    target: number;
    currencyCode: string;
}) {
    const { t } = useI18n();
    const rawPercent = target > 0 ? (total / target) * 100 : 0;
    const progress = Math.min(rawPercent, 100);
    const exceeded = Math.max(0, total - target);
    const tone = rawPercent >= 100 ? "text-emerald-600" : rawPercent >= 50 ? "text-amber-600" : "text-red-600";

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-(--ink-soft)">{t("st.achieved")}</p>
                    <p className="mt-1 font-display text-4xl sm:text-5xl">{formatCurrency(total, currencyCode)}</p>
                    <p className="mt-1 text-sm text-(--ink-soft)">{t("st.ofTarget", { value: formatCurrency(target, currencyCode) })}</p>
                </div>
                <div className="text-end">
                    <p className={`font-display text-5xl sm:text-6xl tabular-nums ${tone}`}>{rawPercent.toFixed(1)}%</p>
                    {exceeded > 0 ? (
                        <p className="mt-1 text-sm font-medium text-emerald-600">{t("st.exceeded", { value: formatCurrency(exceeded, currencyCode) })}</p>
                    ) : (
                        <p className="mt-1 text-sm text-(--ink-soft)">{t("st.remaining", { value: formatCurrency(Math.max(0, target - total), currencyCode) })}</p>
                    )}
                </div>
            </div>

            <div className="relative h-6 overflow-hidden rounded-full bg-slate-200 ring-1 ring-inset ring-slate-300">
                <div
                    className="flex h-full items-center justify-end rounded-full pe-2 transition-[width] duration-700 ease-out"
                    style={{
                        width: `${Math.max(progress, progress > 0 ? 8 : 0)}%`,
                        background: progressGradient(rawPercent),
                    }}
                >
                    {progress >= 8 ? <span className="text-xs font-bold text-white drop-shadow-sm">{rawPercent.toFixed(0)}%</span> : null}
                </div>
            </div>
        </div>
    );
}

function StatCard({
    label,
    value,
    sub,
    Icon,
    progress,
    valueClassName,
}: {
    label: string;
    value: string;
    sub?: string;
    Icon: typeof Gauge;
    progress?: number;
    valueClassName?: string;
}) {
    return (
        <article className="rounded-2xl border border-(--line) bg-(--card) p-4 shadow-[0_8px_20px_rgba(8,23,41,0.05)]">
            <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-(--ink-soft)">{label}</p>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-(--chip) text-(--brand)">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
            </div>
            <p className={`mt-2 font-display text-2xl tabular-nums ${valueClassName ?? ""}`}>{value}</p>
            {progress !== undefined ? (
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200">
                    <div
                        className="h-full rounded-full transition-[width] duration-700 ease-out"
                        style={{ width: `${Math.min(100, progress)}%`, background: progressGradient(progress) }}
                    />
                </div>
            ) : null}
            {sub ? <p className="mt-2 text-xs text-(--ink-soft)">{sub}</p> : null}
        </article>
    );
}

export default function SalesTargetsPage() {
    const { t, tn } = useI18n();
    const { user, role } = useAuth();
    const hideProfit = role === "salesperson";
    // Setting, editing and copying targets is limited to management roles.
    const canManageTargets = role === "admin" || role === "sales_manager" || role === "manager";
    const hasLoadedSalespeopleRef = useRef(false);
    const hasRestoredReportStateRef = useRef(false);

    const [salespeople, setSalespeople] = useState<OdooSalesperson[]>([]);
    const [salespeopleLoading, setSalespeopleLoading] = useState(true);
    const [salespeopleError, setSalespeopleError] = useState<string | null>(null);

    const [brands, setBrands] = useState<Brand[]>([]);
    const [brandsLoading, setBrandsLoading] = useState(false);
    const [brandsError, setBrandsError] = useState<string | null>(null);

    const [selectedSalespersonId, setSelectedSalespersonId] = useState("");
    const [selectedMonth, setSelectedMonth] = useState(String(currentMonth()));
    const [selectedYear, setSelectedYear] = useState(String(currentYear()));
    const [includeCreditNotes, setIncludeCreditNotes] = useState(false);
    const [creditNotesApplied, setCreditNotesApplied] = useState(false);

    const [report, setReport] = useState<OdooSalespersonMonthlyInvoices | null>(null);
    const [target, setTarget] = useState<SalesTargetRecord | null>(null);
    const [reportLoading, setReportLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [setTargetOpen, setSetTargetOpen] = useState(false);
    const [targetEntries, setTargetEntries] = useState<TargetEntryInput[]>([emptyTargetEntry()]);
    const [copyOpen, setCopyOpen] = useState(false);
    const [copySearch, setCopySearch] = useState("");
    const [copySelected, setCopySelected] = useState<Set<number>>(new Set());
    const [copyExisting, setCopyExisting] = useState<Set<string>>(new Set());
    const [copyYear, setCopyYear] = useState(String(currentYear()));
    const [copyMonths, setCopyMonths] = useState<Set<number>>(new Set());
    const [copying, setCopying] = useState(false);
    const [copyError, setCopyError] = useState<string | null>(null);
    const [cashPercentInput, setCashPercentInput] = useState("");
    const [volumeTargetInput, setVolumeTargetInput] = useState("");
    const [savingTarget, setSavingTarget] = useState(false);
    const [emailModalOpen, setEmailModalOpen] = useState(false);
    const [recipientEmail, setRecipientEmail] = useState("");
    const [sendingEmail, setSendingEmail] = useState(false);
    const [sendingBrandEmailId, setSendingBrandEmailId] = useState<number | null>(null);
    const [generalBreakdownOpen, setGeneralBreakdownOpen] = useState(false);
    const [expandedBreakdownBrandIds, setExpandedBreakdownBrandIds] = useState<Set<number>>(new Set());
    const [message, setMessage] = useState<string | null>(null);
    const [prevMonth, setPrevMonth] = useState<{
        status: "idle" | "loading" | "error" | "ready";
        error?: string;
        year: number;
        month: number;
        report?: OdooSalespersonMonthlyInvoices;
        target?: SalesTargetRecord | null;
    }>({ status: "idle", year: 0, month: 0 });

    function toggleBreakdownBrand(brandId: number) {
        setExpandedBreakdownBrandIds((previous) => {
            const next = new Set(previous);
            if (next.has(brandId)) {
                next.delete(brandId);
            } else {
                next.add(brandId);
            }
            return next;
        });
    }

    const yearOptions = useMemo(() => {
        const now = currentYear();
        return Array.from({ length: 7 }, (_, index) => String(now - 3 + index));
    }, []);

    useEffect(() => {
        async function loadSalespeople() {
            if (!user) {
                hasLoadedSalespeopleRef.current = false;
                setSalespeopleLoading(false);
                return;
            }

            if (hasLoadedSalespeopleRef.current) {
                setSalespeopleLoading(false);
                return;
            }

            hasLoadedSalespeopleRef.current = true;

            try {
                const data = await getSalespeople();
                setSalespeople(data.salespeople);
                if (data.salespeople.length > 0) {
                    setSelectedSalespersonId((previous) => previous || String(data.salespeople[0].id));
                }
            } catch (loadError) {
                setSalespeopleError(
                    loadError instanceof Error ? loadError.message : t("st.failedToLoadSalespeople")
                );
            } finally {
                setSalespeopleLoading(false);
            }
        }

        void loadSalespeople();
    }, [user, t]);

    useEffect(() => {
        if (!user) {
            hasRestoredReportStateRef.current = false;
            setBrands([]);
            setBrandsLoading(false);
            setBrandsError(null);

            if (typeof window !== "undefined") {
                window.sessionStorage.removeItem(REPORT_STATE_STORAGE_KEY);
            }
        }
    }, [user]);

    useEffect(() => {
        if (!user || hasRestoredReportStateRef.current || typeof window === "undefined") {
            return;
        }

        hasRestoredReportStateRef.current = true;

        try {
            const rawValue = window.sessionStorage.getItem(REPORT_STATE_STORAGE_KEY);
            if (!rawValue) {
                return;
            }

            const parsed = JSON.parse(rawValue) as Partial<PersistedReportState>;
            if (!parsed.report || !parsed.selectedSalespersonId || !parsed.selectedMonth || !parsed.selectedYear) {
                return;
            }

            setSelectedSalespersonId(String(parsed.selectedSalespersonId));
            setSelectedMonth(String(parsed.selectedMonth));
            setSelectedYear(String(parsed.selectedYear));
            setIncludeCreditNotes(parsed.includeCreditNotes === "true");
            setCreditNotesApplied(parsed.creditNotesApplied === "true");
            setReport(normalizeReport(parsed.report as OdooSalespersonMonthlyInvoices));
            setTarget((parsed.target as SalesTargetRecord | null) ?? null);
        } catch {
            window.sessionStorage.removeItem(REPORT_STATE_STORAGE_KEY);
        }
    }, [user]);

    useEffect(() => {
        if (!user || !report || typeof window === "undefined") {
            return;
        }

        const payload: PersistedReportState = {
            selectedSalespersonId,
            selectedMonth,
            selectedYear,
            includeCreditNotes: String(includeCreditNotes),
            creditNotesApplied: String(creditNotesApplied),
            report,
            target,
        };

        window.sessionStorage.setItem(REPORT_STATE_STORAGE_KEY, JSON.stringify(payload));
    }, [report, selectedMonth, selectedSalespersonId, selectedYear, includeCreditNotes, creditNotesApplied, target, user]);

    async function ensureBrandsLoaded() {
        if (!user || brands.length > 0 || brandsLoading) {
            return;
        }

        setBrandsLoading(true);
        setBrandsError(null);

        try {
            const data = await getProductBrands();
            setBrands(data.brands);
        } catch (loadError) {
            setBrandsError(
                loadError instanceof Error
                    ? loadError.message
                    : t("st.failedToLoadProduct")
            );
        } finally {
            setBrandsLoading(false);
        }
    }

    const savedTargets = useMemo(() => {
        if (!target) {
            return [] as SalesTargetBrand[];
        }

        if (target.targets.length > 0) {
            return target.targets;
        }

        if (Number.isFinite(target.targetAmount) && Number(target.targetAmount) > 0) {
            return [
                {
                    brandId: null,
                    brandName: "General",
                    targetAmount: Number(target.targetAmount),
                    isGeneral: true,
                },
            ];
        }

        return [];
    }, [target]);

    const totalTargetAmount = useMemo(
        () => savedTargets.reduce((sum, item) => sum + Number(item.targetAmount || 0), 0),
        [savedTargets]
    );

    // Cash target = the chosen % of the whole target; collected = this month posted Cash-term invoices (paid part) minus Cash-term credit notes.
    const savedCashPercent = Number(target?.cashPercent ?? 0);
    const cashTarget = Number(((totalTargetAmount * savedCashPercent) / 100).toFixed(2));
    const cashCollected = report?.paidInvoiced ?? 0;

    useEffect(() => {
        if (!setTargetOpen) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !savingTarget) setSetTargetOpen(false);
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [setTargetOpen, savingTarget]);

    // Volume (pieces) target of the whole month and what has been sold against it.
    const totalTargetQty = Number(target?.volumeTarget ?? 0);
    const soldQty = report ? Math.max(0, Number(report.totalQuantity ?? 0) - (creditNotesApplied ? Number(report.creditNoteQuantity ?? 0) : 0)) : 0;

    // Live totals shown in the target editor.
    const editorTotal = targetEntries.reduce((sum, entry) => sum + (Number(entry.targetAmount) || 0), 0);
    const editorQty = Number(volumeTargetInput) || 0;
    const editorCash = Number(((editorTotal * (Number(cashPercentInput) || 0)) / 100).toFixed(2));

    const effectiveSales = useMemo(
        () => (report ? Number((report.totalInvoiced - (report.creditNoteTotal ?? 0)).toFixed(2)) : 0),
        [report]
    );

    const currencyCode = report?.primaryCurrencyCode || "AED";

    const unconvertedCurrencyTotals = useMemo(() => {
        if (!report) {
            return [];
        }

        return (report.currencyTotals ?? []).filter((total) => !total.includedInTotal);
    }, [report]);

    const marketingEmailsSentAt = useMemo(() => target?.marketingEmailsSentAt ?? {}, [target]);

    const brandNameById = useMemo(() => {
        const lookup = new Map<number, string>();
        for (const brand of brands) {
            lookup.set(brand.id, brand.name);
        }
        return lookup;
    }, [brands]);

    const targetedBrandIds = useMemo(() => {
        const covered = new Set<number>();
        for (const item of savedTargets) {
            if (!item.isGeneral && typeof item.brandId === "number") {
                covered.add(item.brandId);
            }
        }
        return covered;
    }, [savedTargets]);

    const targetProgressRows = useMemo(() => {
        if (!report) {
            return [];
        }

        const creditNoteBrandTotals = creditNotesApplied ? (report.creditNoteBrandTotals ?? []) : [];

        const achievedByTargetBrandId = new Map<number, number>();
        const grossProfitByTargetBrandId = new Map<number, number>();
        for (const item of savedTargets) {
            if (item.isGeneral || typeof item.brandId !== "number") {
                continue;
            }

            const achieved = report.brandTotals
                .filter((brandTotal) => brandTotal.brandId === item.brandId)
                .reduce((sum, brandTotal) => sum + Number(brandTotal.totalInvoiced || 0), 0);

            const creditNoteDeduction = creditNoteBrandTotals
                .filter((cnBrandTotal) => cnBrandTotal.brandId === item.brandId)
                .reduce((sum, cnBrandTotal) => sum + Number(cnBrandTotal.totalInvoiced || 0), 0);

            achievedByTargetBrandId.set(item.brandId, Number(Math.max(0, achieved - creditNoteDeduction).toFixed(2)));


            // Estimated using Odoo's live product Cost (standard_price), so
            // — unlike revenue — this can legitimately go negative and isn't
            // clamped at 0.
            const grossProfit = report.brandTotals
                .filter((brandTotal) => brandTotal.brandId === item.brandId)
                .reduce((sum, brandTotal) => sum + Number(brandTotal.grossProfit || 0), 0);

            const creditNoteGrossProfitDeduction = creditNoteBrandTotals
                .filter((cnBrandTotal) => cnBrandTotal.brandId === item.brandId)
                .reduce((sum, cnBrandTotal) => sum + Number(cnBrandTotal.grossProfit || 0), 0);

            grossProfitByTargetBrandId.set(item.brandId, Number((grossProfit - creditNoteGrossProfitDeduction).toFixed(2)));
        }

        const targetedAchieved = report.brandTotals.reduce((sum, brandTotal) => {
            if (targetedBrandIds.has(brandTotal.brandId)) {
                return sum + Number(brandTotal.totalInvoiced || 0);
            }

            return sum;
        }, 0);

        const targetedCreditNoteDeduction = creditNoteBrandTotals.reduce((sum, cnBrandTotal) => {
            if (targetedBrandIds.has(cnBrandTotal.brandId)) {
                return sum + Number(cnBrandTotal.totalInvoiced || 0);
            }

            return sum;
        }, 0);

        const baseTotal = creditNotesApplied ? effectiveSales : report.totalInvoiced;


        return savedTargets.map((item) => {
            const achieved = item.isGeneral
                ? Math.max(0, baseTotal - Math.max(0, targetedAchieved - targetedCreditNoteDeduction))
                : achievedByTargetBrandId.get(Number(item.brandId)) ?? 0;
            const progress = item.targetAmount > 0
                ? Math.min((achieved / item.targetAmount) * 100, 100)
                : 0;
            const grossProfit = item.isGeneral
                ? null
                : grossProfitByTargetBrandId.get(Number(item.brandId)) ?? 0;

            return {
                ...item,
                achieved: Number(achieved.toFixed(2)),
                progress,
                grossProfit,
            };
        });
    }, [creditNotesApplied, effectiveSales, report, savedTargets, targetedBrandIds]);

    const generalBreakdown = useMemo(() => {
        if (!report) {
            return null;
        }

        const generalRow = targetProgressRows.find((item) => item.isGeneral);
        if (!generalRow) {
            return null;
        }

        const creditNoteByBrandId = new Map<number, number>();
        const creditNoteGrossProfitByBrandId = new Map<number, number>();
        if (creditNotesApplied) {
            for (const cnBrandTotal of report.creditNoteBrandTotals ?? []) {
                creditNoteByBrandId.set(
                    cnBrandTotal.brandId,
                    (creditNoteByBrandId.get(cnBrandTotal.brandId) ?? 0) +
                        Number(cnBrandTotal.totalInvoiced || 0)
                );
                creditNoteGrossProfitByBrandId.set(
                    cnBrandTotal.brandId,
                    (creditNoteGrossProfitByBrandId.get(cnBrandTotal.brandId) ?? 0) +
                        Number(cnBrandTotal.grossProfit || 0)
                );
            }
        }

        const netByBrandId = new Map<number, number>();
        const netGrossProfitByBrandId = new Map<number, number>();
        for (const brandTotal of report.brandTotals) {
            if (targetedBrandIds.has(brandTotal.brandId)) {
                continue;
            }

            netByBrandId.set(
                brandTotal.brandId,
                (netByBrandId.get(brandTotal.brandId) ?? 0) + Number(brandTotal.totalInvoiced || 0)
            );
            netGrossProfitByBrandId.set(
                brandTotal.brandId,
                (netGrossProfitByBrandId.get(brandTotal.brandId) ?? 0) + Number(brandTotal.grossProfit || 0)
            );
        }

        // Same net-of-credit-notes treatment, one level down: each brand's
        // total further split by product category, for the collapsible
        // breakdown under each brand row.
        const creditNoteByBrandCategory = new Map<string, number>();
        const creditNoteGrossProfitByBrandCategory = new Map<string, number>();
        if (creditNotesApplied) {
            for (const cnCategory of report.creditNoteBrandCategoryTotals ?? []) {
                const key = `${cnCategory.brandId}::${cnCategory.categoryId}`;
                creditNoteByBrandCategory.set(
                    key,
                    (creditNoteByBrandCategory.get(key) ?? 0) + Number(cnCategory.totalInvoiced || 0)
                );
                creditNoteGrossProfitByBrandCategory.set(
                    key,
                    (creditNoteGrossProfitByBrandCategory.get(key) ?? 0) + Number(cnCategory.grossProfit || 0)
                );
            }
        }

        const categoriesByBrandId = new Map<
            number,
            Array<{ categoryId: number; categoryName: string; amount: number; grossProfit: number }>
        >();
        for (const bCategory of report.brandCategoryTotals ?? []) {
            if (targetedBrandIds.has(bCategory.brandId)) {
                continue;
            }

            const key = `${bCategory.brandId}::${bCategory.categoryId}`;
            const amount = Number(
                (Number(bCategory.totalInvoiced || 0) - (creditNoteByBrandCategory.get(key) ?? 0)).toFixed(2)
            );
            if (amount === 0) {
                continue;
            }

            const grossProfit = Number(
                (Number(bCategory.grossProfit || 0) - (creditNoteGrossProfitByBrandCategory.get(key) ?? 0)).toFixed(2)
            );

            const list = categoriesByBrandId.get(bCategory.brandId) ?? [];
            list.push({ categoryId: bCategory.categoryId, categoryName: bCategory.categoryName, amount, grossProfit });
            categoriesByBrandId.set(bCategory.brandId, list);
        }

        let categorizedTotal = 0;
        let categorizedGrossProfitTotal = 0;
        const rows: Array<{
            brandId: number | null;
            brandName: string;
            amount: number;
            grossProfit: number | null;
            categories: Array<{ categoryId: number; categoryName: string; amount: number; grossProfit: number }>;
        }> = [];

        for (const [brandId, grossAmount] of netByBrandId) {
            const amount = Number((grossAmount - (creditNoteByBrandId.get(brandId) ?? 0)).toFixed(2));
            if (amount === 0) {
                continue;
            }

            // Estimated using Odoo's live product Cost, same as the brand
            // target cards — can legitimately go negative.
            const grossProfit = Number(
                ((netGrossProfitByBrandId.get(brandId) ?? 0) - (creditNoteGrossProfitByBrandId.get(brandId) ?? 0)).toFixed(2)
            );

            categorizedTotal += amount;
            categorizedGrossProfitTotal += grossProfit;
            rows.push({
                brandId,
                brandName: brandNameById.get(brandId) ?? `Brand #${brandId}`,
                amount,
                grossProfit,
                categories: (categoriesByBrandId.get(brandId) ?? []).sort((a, b) => b.amount - a.amount),
            });
        }

        rows.sort((a, b) => b.amount - a.amount);

        const residual = Number((generalRow.achieved - categorizedTotal).toFixed(2));
        if (Math.abs(residual) >= 0.01) {
            // No cost data exists for whatever this residual represents
            // (sales not attributable to any brand), so its gross profit
            // can't be estimated.
            rows.push({ brandId: null, brandName: "No Brand", amount: residual, grossProfit: null, categories: [] });
        }

        return { rows, total: generalRow.achieved, totalGrossProfit: categorizedGrossProfitTotal };
    }, [brandNameById, creditNotesApplied, report, targetProgressRows, targetedBrandIds]);

    const brandOptions = useMemo(() => {
        const anyTyped = brands.some((brand) => brand.type);
        return [...brands]
            .sort((a, b) => {
                const typeA = a.type ?? "\uffff";
                const typeB = b.type ?? "\uffff";
                return typeA.localeCompare(typeB) || a.name.localeCompare(b.name);
            })
            .map((brand) => ({ brand, group: brand.type || (anyTyped ? "Other" : undefined) }));
    }, [brands]);

    const prevBreakdown = useMemo(() => {
        if (prevMonth.status !== "ready" || !prevMonth.report) {
            return null;
        }
        const prevReport = prevMonth.report;
        const prevTargets = prevMonth.target?.targets ?? [];
        const totalTarget = prevTargets.reduce((sum, item) => sum + Number(item.targetAmount || 0), 0);
        const soldByBrand = new Map<number, number>();
        for (const brandTotal of prevReport.brandTotals) {
            soldByBrand.set(brandTotal.brandId, (soldByBrand.get(brandTotal.brandId) ?? 0) + Number(brandTotal.totalInvoiced || 0));
        }
        const targetedIds = new Set(prevTargets.filter((item) => !item.isGeneral && typeof item.brandId === "number").map((item) => item.brandId as number));
        let targetedSold = 0;
        for (const id of targetedIds) targetedSold += soldByBrand.get(id) ?? 0;

        const targetRows = prevTargets.map((item) => {
            const achieved = item.isGeneral
                ? Math.max(0, Number(prevReport.totalInvoiced || 0) - targetedSold)
                : soldByBrand.get(Number(item.brandId)) ?? 0;
            return {
                key: item.isGeneral ? "general" : String(item.brandId),
                name: item.brandName,
                target: Number(item.targetAmount || 0),
                achieved,
            };
        });
        const topBrands = Array.from(soldByBrand.entries())
            .filter(([, amount]) => amount > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([id, amount]) => ({ id, name: brandNameById.get(id) ?? `Brand #${id}`, amount }));
        const sold = Number(prevReport.totalInvoiced || 0);
        const prevQtyTarget = Number(prevMonth.target?.volumeTarget ?? 0);
        const prevCashPercent = Number(prevMonth.target?.cashPercent ?? 0);
        return {
            sold,
            totalTarget,
            percent: totalTarget > 0 ? (sold / totalTarget) * 100 : null,
            qtySold: Number(prevReport.totalQuantity ?? 0),
            qtyTarget: prevQtyTarget,
            cashCollected: Number(prevReport.paidInvoiced ?? 0),
            cashTarget: Number(((totalTarget * prevCashPercent) / 100).toFixed(2)),
            invoiceCount: prevReport.invoiceCount,
            targetRows,
            topBrands,
        };
    }, [brandNameById, prevMonth]);

    async function loadSavedTarget(salespersonId: number, year: number, month: number) {
        if (!user) {
            return null;
        }

        return getSalesTarget(salespersonId, year, month);
    }

    async function handleGenerate(event: FormEvent) {
        event.preventDefault();
        if (!selectedSalespersonId) {
            return;
        }

        setReportLoading(true);
        setError(null);
        setMessage(null);
        setSetTargetOpen(false);
        setTargetEntries([emptyTargetEntry()]);
        setGeneralBreakdownOpen(false);

        try {
            const salespersonId = Number(selectedSalespersonId);
            const year = Number(selectedYear);
            const month = Number(selectedMonth);

            await ensureBrandsLoaded();

            const [reportData, savedTarget] = await Promise.all([
                getSalespersonMonthlyInvoices({ salespersonId, year, month, includeCreditNotes }),
                loadSavedTarget(salespersonId, year, month),
            ]);

            setReport(normalizeReport(reportData));
            setTarget(savedTarget);
            setCreditNotesApplied(includeCreditNotes);
        } catch (loadError) {
            setError(
                loadError instanceof Error
                    ? loadError.message
                    : t("st.failedToGenerateSales")
            );
        } finally {
            setReportLoading(false);
        }
    }

    async function handleSaveTarget() {
        if (!user || !report || !canManageTargets) {
            return;
        }

        if (targetEntries.length === 0) {
            setError(t("st.err.addOne"));
            return;
        }

        const selectedValues = new Set<string>();
        const normalizedTargets: SalesTargetBrand[] = [];

        for (const entry of targetEntries) {
            if (!entry.brandValue) {
                setError(t("st.err.pickBrand"));
                return;
            }

            if (selectedValues.has(entry.brandValue)) {
                setError(t("st.err.brandOnce"));
                return;
            }

            selectedValues.add(entry.brandValue);

            const targetAmount = Number(entry.targetAmount);
            if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
                setError(t("st.err.validAmount"));
                return;
            }

            if (entry.brandValue === GENERAL_BRAND_VALUE) {
                normalizedTargets.push({
                    brandId: null,
                    brandName: "General",
                    targetAmount,
                    isGeneral: true,
                });
                continue;
            }

            const brandId = Number(entry.brandValue);
            const brand = brands.find((item) => item.id === brandId);
            if (!brand) {
                setError(t("st.err.invalidBrands"));
                return;
            }

            normalizedTargets.push({
                brandId: brand.id,
                brandName: brand.name,
                targetAmount,
                isGeneral: false,
            });
        }

        const volumeTarget = volumeTargetInput.trim() === "" ? null : Number(volumeTargetInput);
        if (volumeTarget !== null && (!Number.isFinite(volumeTarget) || volumeTarget < 0)) {
            setError(t("st.err.volume"));
            return;
        }
        const cashPercent = cashPercentInput.trim() === "" ? null : Number(cashPercentInput);
        if (cashPercent !== null && (!Number.isFinite(cashPercent) || cashPercent < 0 || cashPercent > 100)) {
            setError(t("st.err.cash"));
            return;
        }

        setSavingTarget(true);
        setError(null);
        setMessage(null);

        try {
            await saveSalesTarget({
                salespersonId: report.salesperson.id,
                salespersonName: report.salesperson.name,
                year: report.year,
                month: report.month,
                targets: normalizedTargets,
                cashPercent,
                volumeTarget: volumeTarget || null,
            });

            const savedTarget = await loadSavedTarget(report.salesperson.id, report.year, report.month);
            setTarget(savedTarget);
            setSetTargetOpen(false);
            setTargetEntries([emptyTargetEntry()]);
            setMessage(t("st.msg.saved"));
            void logActivity({ action: "Saved a sales target", category: "write", target: report.salesperson.name, detail: `${report.year}-${String(report.month).padStart(2, "0")}` });
        } catch (saveError) {
            setError(
                saveError instanceof Error ? saveError.message : t("st.failedToSaveSales")
            );
        } finally {
            setSavingTarget(false);
        }
    }

    async function openTargetEditor() {
        if (!canManageTargets || !report) return;
        await ensureBrandsLoaded();

        // Load the previous month for this salesperson, shown beside the editor.
        const prevMonthNumber = report.month === 1 ? 12 : report.month - 1;
        const prevYearNumber = report.month === 1 ? report.year - 1 : report.year;
        setPrevMonth({ status: "loading", year: prevYearNumber, month: prevMonthNumber });
        const salespersonId = report.salesperson.id;
        void Promise.all([
            getSalespersonMonthlyInvoices({ salespersonId, year: prevYearNumber, month: prevMonthNumber, includeCreditNotes: false }),
            getSalesTarget(salespersonId, prevYearNumber, prevMonthNumber),
        ])
            .then(([prevReport, prevTarget]) =>
                setPrevMonth({ status: "ready", year: prevYearNumber, month: prevMonthNumber, report: normalizeReport(prevReport), target: prevTarget })
            )
            .catch((loadError) =>
                setPrevMonth({
                    status: "error",
                    year: prevYearNumber,
                    month: prevMonthNumber,
                    error: loadError instanceof Error ? loadError.message : t("st.failedToLoadThe"),
                })
            );

        const existingEntries = savedTargets.map((item) => ({
            brandValue: item.isGeneral ? GENERAL_BRAND_VALUE : String(item.brandId),
            targetAmount: String(item.targetAmount),
        }));

        setTargetEntries(existingEntries.length > 0 ? existingEntries : [emptyTargetEntry()]);
        setCashPercentInput(target?.cashPercent != null ? String(target.cashPercent) : "");
        setVolumeTargetInput(target?.volumeTarget ? String(target.volumeTarget) : "");
        setSetTargetOpen(true);
        setError(null);
        setMessage(null);
    }

    async function toggleGeneralBreakdown() {
        if (generalBreakdownOpen) {
            setGeneralBreakdownOpen(false);
            return;
        }

        // Report state can be restored from sessionStorage without brands being fetched,
        // and the breakdown needs them to resolve brand names.
        await ensureBrandsLoaded();
        setGeneralBreakdownOpen(true);
    }

    function addTargetRow() {
        setTargetEntries((previous) => [...previous, emptyTargetEntry()]);
    }

    function updateTargetRow(index: number, value: Partial<TargetEntryInput>) {
        setTargetEntries((previous) =>
            previous.map((entry, entryIndex) =>
                entryIndex === index ? { ...entry, ...value } : entry
            )
        );
    }

    function removeTargetRow(index: number) {
        setTargetEntries((previous) => {
            if (previous.length <= 1) {
                return previous;
            }

            return previous.filter((_, entryIndex) => entryIndex !== index);
        });
    }

    // Copy this month's targets (brand targets, cash % and volume target) to other salespeople.
    async function openCopyModal() {
        if (!report || !canManageTargets) return;
        setCopySearch("");
        setCopySelected(new Set());
        setCopyYear(String(report.year));
        setCopyMonths(new Set([report.month]));
        setCopyError(null);
        setCopyOpen(true);
        try {
            const all = await getAllSalesTargets();
            setCopyExisting(new Set(all.filter((item) => item.targets.length > 0).map((item) => `${item.salespersonId}_${item.year}_${item.month}`)));
        } catch {
            setCopyExisting(new Set());
        }
    }

    async function handleCopyTargets() {
        if (!report || !canManageTargets || copySelected.size === 0 || copyMonths.size === 0) return;
        setCopying(true);
        setCopyError(null);
        try {
            const recipients = salespeople.filter((person) => copySelected.has(person.id));
            const year = Number(copyYear);
            let copied = 0;
            for (const person of recipients) {
                for (const month of copyMonths) {
                    // Never overwrite the source with itself.
                    if (person.id === report.salesperson.id && year === report.year && month === report.month) continue;
                    await saveSalesTarget({
                        salespersonId: person.id,
                        salespersonName: person.name,
                        year,
                        month,
                        targets: savedTargets,
                        cashPercent: target?.cashPercent ?? null,
                        volumeTarget: target?.volumeTarget ?? null,
                    });
                    copied += 1;
                }
            }
            setCopyOpen(false);
            void logActivity({
                action: "Copied sales targets",
                category: "write",
                target: `from ${report.salesperson.name}`,
                detail: `to ${recipients.length} salesperson(s), ${copyMonths.size} month(s) of ${year}`,
            });
            setMessage(t("st.msg.copied", { salespeople: tn("st.copiedSp", recipients.length), months: tn("st.copiedMonths", copyMonths.size), saved: copied }));
        } catch (copyFailure) {
            setCopyError(copyFailure instanceof Error ? copyFailure.message : t("st.failedToCopyThe"));
        } finally {
            setCopying(false);
        }
    }

    function openEmailModal() {
        setEmailModalOpen(true);
        setError(null);
        setMessage(null);
    }

    async function handleSendEmail() {
        if (!report || savedTargets.length === 0) {
            setError(t("st.err.generateFirst"));
            return;
        }

        const normalizedEmail = recipientEmail.trim();
        if (!normalizedEmail || !/^\S+@\S+\.\S+$/.test(normalizedEmail)) {
            setError(t("st.err.receiver"));
            return;
        }

        setSendingEmail(true);
        setError(null);
        setMessage(null);

        try {
            await sendSalesTargetEmail({
                toEmail: normalizedEmail,
                salespersonName: report.salesperson.name,
                monthLabel: getMonths().find((month) => month.value === report.month)?.label ?? String(report.month),
                year: report.year,
                totalInvoiced: creditNotesApplied ? effectiveSales : report.totalInvoiced,
                totalTargetAmount,
                rows: targetProgressRows.map((item) => ({
                    brandName: item.brandName,
                    targetAmount: item.targetAmount,
                    achieved: item.achieved,
                    progress: item.progress,
                    remaining: Math.max(0, item.targetAmount - item.achieved),
                })),
            });

            setEmailModalOpen(false);
            setRecipientEmail("");
            setMessage(t("st.msg.emailSent"));
        } catch (sendError) {
            setError(sendError instanceof Error ? sendError.message : t("st.failedToSendSales"));
        } finally {
            setSendingEmail(false);
        }
    }

    async function handleSendBrandMarketingRequest(item: {
        brandId: number | null;
        brandName: string;
        targetAmount: number;
        achieved: number;
    }) {
        if (!report || typeof item.brandId !== "number") {
            return;
        }

        if (marketingEmailsSentAt[String(item.brandId)]) {
            setMessage(t("st.msg.mktAlready", { brand: item.brandName }));
            return;
        }

        const monthLabel = getMonths().find((month) => month.value === report.month)?.label ?? String(report.month);

        setSendingBrandEmailId(item.brandId);
        setError(null);
        setMessage(null);

        try {
            await sendSalesTargetBrandMarketingEmail({
                salespersonName: report.salesperson.name,
                monthLabel,
                year: report.year,
                brandName: item.brandName,
                targetAmount: item.targetAmount,
                achieved: item.achieved,
                remaining: Math.max(0, item.targetAmount - item.achieved),
            });

            if (user) {
                await markSalesTargetBrandMarketingEmailSent({
                    salespersonId: report.salesperson.id,
                    year: report.year,
                    month: report.month,
                    brandId: item.brandId,
                });
            }

            setTarget((previous) => {
                if (!previous || typeof item.brandId !== "number") {
                    return previous;
                }

                return {
                    ...previous,
                    marketingEmailsSentAt: {
                        ...(previous.marketingEmailsSentAt ?? {}),
                        [String(item.brandId)]: new Date().toISOString(),
                    },
                };
            });

            setMessage(t("st.msg.mktSent", { brand: item.brandName }));
        } catch (sendError) {
            setError(sendError instanceof Error ? sendError.message : t("st.failedToSendMarketing"));
        } finally {
            setSendingBrandEmailId(null);
        }
    }

    return (
        <section>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("st.salespersonSalesTarget")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("st.trackPostedInvoiceTotals")}
                    </p>
                </div>
                <div className="flex items-center gap-3">
                    {role === "admin" || role === "sales_manager" ? (
                    <Link
                        href="/sales-targets/summary"
                        className="inline-flex items-center rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink)"
                    >
                        {t("st.targetsSummary")}
                    </Link>
                    ) : null}
                    <Target className="h-8 w-8 text-(--brand)" aria-hidden="true" />
                </div>
            </div>

            <form onSubmit={handleGenerate} className="mt-6 rounded-2xl border border-(--line) bg-(--card) p-5">
                <div className="grid gap-4 md:grid-cols-4">
                    <label className="block md:col-span-2">
                        <span className="mb-2 block text-sm font-medium">{t("st.salesperson")}</span>
                        <Select2
                            value={selectedSalespersonId}
                            onChange={setSelectedSalespersonId}
                            loading={salespeopleLoading}
                            loadingText={t("st.loadingSalespeople")}
                            emptyText={t("st.noSalespeopleFound2")}
                            disabled={Boolean(salespeopleError)}
                            options={salespeople.map((salesperson) => ({
                                value: String(salesperson.id),
                                label: salesperson.name,
                                description: salesperson.email || undefined,
                            }))}
                        />
                    </label>

                    <label className="block">
                        <span className="mb-2 block text-sm font-medium">{t("st.month")}</span>
                        <Select2
                            value={selectedMonth}
                            onChange={setSelectedMonth}
                            options={getMonths().map((month) => ({ value: String(month.value), label: month.label }))}
                        />
                    </label>

                    <label className="block">
                        <span className="mb-2 block text-sm font-medium">{t("st.year")}</span>
                        <Select2
                            value={selectedYear}
                            onChange={setSelectedYear}
                            options={yearOptions.map((year) => ({ value: String(year), label: String(year) }))}
                        />
                    </label>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-3">
                    <button
                        type="submit"
                        disabled={reportLoading || !selectedSalespersonId || salespeopleLoading}
                        className="rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                    >
                        {reportLoading ? t("st.generating") : t("custact.generate")}
                    </button>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={includeCreditNotes}
                            onChange={(event) => setIncludeCreditNotes(event.target.checked)}
                            className="h-4 w-4 rounded border-(--line) text-(--brand) focus:ring-(--brand)"
                        />
                        <span className="text-sm font-medium">{t("st.includeCreditNotes")}</span>
                    </label>
                    {salespeopleError ? <p className="text-sm text-red-600">{salespeopleError}</p> : null}
                    {error ? <p className="text-sm text-red-600">{error}</p> : null}
                    {message ? <p className="text-sm text-(--accent)">{message}</p> : null}
                </div>
            </form>

            {report ? (
                <div className="mt-6 space-y-6">
                    <article className="rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)] sm:p-6">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <p className="text-xs font-medium uppercase tracking-wide text-(--ink-soft)">{t("st.performanceAgainstTarget")}</p>
                                <h2 className="mt-1 font-display text-2xl sm:text-3xl">{report.salesperson.name}</h2>
                                <p className="mt-0.5 text-sm text-(--ink-soft)">
                                    {getMonths().find((month) => month.value === report.month)?.label} {report.year}
                                    {savedTargets.length > 0
                                        ? tn("st.brandTargetsCount", savedTargets.length)
                                        : ""}
                                </p>
                            </div>
                            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-(--chip) text-(--brand)">
                                <Target className="h-5 w-5" aria-hidden="true" />
                            </span>
                        </div>
                        <div className="mt-5">
                            {savedTargets.length > 0 ? (
                                <ProgressBar
                                    total={creditNotesApplied ? effectiveSales : report.totalInvoiced}
                                    target={totalTargetAmount}
                                    currencyCode={currencyCode}
                                />
                            ) : (
                                <div>
                                    <p className="font-display text-4xl">{formatCurrency(creditNotesApplied ? effectiveSales : report.totalInvoiced, currencyCode)}</p>
                                    <p className="mt-1 text-sm text-(--ink-soft)">{t("st.invoicedThisPeriodNo")}</p>
                                </div>
                            )}
                        </div>
                    </article>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                        <StatCard
                            label={t("st.postedInvoices", { currency: currencyCode })}
                            value={formatCurrency(report.totalInvoiced, currencyCode)}
                            sub={t("st.invoicesPosted", { count: report.invoiceCount, currency: currencyCode })}
                            Icon={Receipt}
                        />
                        {creditNotesApplied ? (
                            <StatCard
                                label={t("st.creditNotes")}
                                value={`-${formatCurrency(report.creditNoteTotal ?? 0, currencyCode)}`}
                                sub={t("st.refundsIssued")}
                                Icon={Wallet}
                                valueClassName="text-red-500"
                            />
                        ) : null}
                        {creditNotesApplied ? (
                            <StatCard
                                label={t("st.effectiveSales")}
                                value={formatCurrency(effectiveSales, currencyCode)}
                                sub={t("st.invoicedMinusCredit")}
                                Icon={Gauge}
                            />
                        ) : null}
                        <StatCard
                            label={t("st.target")}
                            value={savedTargets.length > 0 ? formatCurrency(totalTargetAmount, currencyCode) : t("st.notSet")}
                            sub={savedTargets.length > 0 ? t("st.sumOfAllBrand") : t("st.noTargetSaved")}
                            Icon={Target}
                        />
                        {totalTargetQty > 0 ? (
                            <StatCard
                                label={t("st.volumePcs")}
                                value={`${formatQty(soldQty)} / ${formatQty(totalTargetQty)}`}
                                progress={(soldQty / totalTargetQty) * 100}
                                sub={t("st.volumeSub", { percent: fmtNumber((soldQty / totalTargetQty) * 100, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), status: soldQty >= totalTargetQty ? t("st.targetReached") : t("st.pcsRemaining", { value: formatQty(totalTargetQty - soldQty) }) })}
                                Icon={Package}
                            />
                        ) : null}
                        {cashTarget > 0 ? (
                            <StatCard
                                label={t("st.cashLabel", { percent: savedCashPercent })}
                                value={`${formatCurrency(cashCollected, currencyCode)}`}
                                progress={(cashCollected / cashTarget) * 100}
                                sub={t("st.cashSub", { percent: fmtNumber((cashCollected / cashTarget) * 100, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), target: formatCurrency(cashTarget, currencyCode), status: cashCollected >= cashTarget ? t("st.targetReached") : t("st.remaining", { value: formatCurrency(cashTarget - cashCollected, currencyCode) }) })}
                                Icon={Banknote}
                            />
                        ) : null}
                    </div>

                    {report.currencyTotals.length > 0 ? (
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                            <h2 className="font-display text-2xl">{t("st.salesByCurrency")}</h2>
                            <p className="mt-1 text-sm text-(--ink-soft)">{t("rx.salestargetspagetsx1324", { p1: currencyCode })}</p>
                            <div className="mt-4 overflow-x-auto rounded-xl border border-(--line)">
                                <table className="min-w-full divide-y divide-(--line) text-sm">
                                    <thead className="bg-(--chip) text-(--ink-soft)">
                                        <tr>
                                            <th className="px-4 py-2.5 text-start font-medium">{t("st.currency")}</th>
                                            <th className="px-4 py-2.5 text-end font-medium">{t("st.totalSales")}</th>
                                            <th className="px-4 py-2.5 text-end font-medium">{t("st.invoices")}</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-(--line) bg-white">
                                        {report.currencyTotals.map((total) => (
                                            <tr key={total.currencyId}>
                                                <td className="px-4 py-2.5 font-medium">
                                                    {total.currencyCode}
                                                    {total.currencyCode === currencyCode ? (
                                                        <span className="ms-2 rounded-full bg-(--chip) px-2 py-0.5 text-xs font-normal text-(--ink-soft)">
                                                            {t("st.targetCurrency")}
                                                        </span>
                                                    ) : null}
                                                </td>
                                                <td className="px-4 py-2.5 text-end">{formatCurrency(total.total, total.currencyCode)}</td>
                                                <td className="px-4 py-2.5 text-end text-(--ink-soft)">{total.invoiceCount}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                            {unconvertedCurrencyTotals.length > 0 ? (
                                <p className="mt-3 text-sm text-red-600">{t("rx.salestargetspagetsx1357", { p1: unconvertedCurrencyTotals.map((total) => total.currencyCode).join(", ") })}</p>
                            ) : null}
                        </div>
                    ) : null}

                    <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                            <div>
                                <h2 className="font-display text-2xl">{t("st.setMonthlyTargets")}</h2>
                                <p className="text-sm text-(--ink-soft)">
                                    {t("st.addOneOrMore")}
                                </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-3">
                                {canManageTargets ? (
                                <button
                                    type="button"
                                    onClick={() => void openTargetEditor()}
                                    className="rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white"
                                >
                                    {savedTargets.length > 0 ? t("st.editTargets") : t("st.setTargets")}
                                </button>
                                ) : null}
                                {canManageTargets && savedTargets.length > 0 ? (
                                    <button
                                        type="button"
                                        onClick={() => void openCopyModal()}
                                        className="rounded-xl border border-(--line) bg-white px-4 py-2.5 font-medium text-(--ink)"
                                    >
                                        {t("st.copyTargets")}
                                    </button>
                                ) : null}
                                {savedTargets.length > 0 ? (
                                    <button
                                        type="button"
                                        onClick={openEmailModal}
                                        className="rounded-xl border border-(--line) bg-white px-4 py-2.5 font-medium text-(--ink)"
                                    >
                                        {t("st.emailTargets")}
                                    </button>
                                ) : null}
                            </div>
                        </div>

                        {savedTargets.length > 0 ? (
                            <div className="mt-4 rounded-xl border border-(--line) bg-white p-4">
                                <p className="text-sm font-medium text-(--ink)">{t("st.savedBrandTargets")}</p>
                                <div className="mt-3 space-y-3">
                                    {targetProgressRows.map((item, index) => (
                                        <div
                                            key={`${item.isGeneral ? "general" : item.brandId}-${index}`}
                                            className="space-y-2 rounded-lg bg-(--chip) px-3 py-3 text-sm"
                                        >
                                            <div className="flex items-center justify-between gap-3">
                                                <span className="font-medium">{item.brandName}</span>
                                                <span>
                                                    {formatCurrency(item.achieved, currencyCode)} / {formatCurrency(item.targetAmount, currencyCode)}
                                                </span>
                                            </div>
                                            <div className="h-2.5 overflow-hidden rounded-full bg-slate-200">
                                                <div
                                                    className="h-full rounded-full transition-[width] duration-700 ease-out"
                                                    style={{
                                                        width: `${item.progress}%`,
                                                        background: progressGradient(item.progress),
                                                    }}
                                                />
                                            </div>
                                            <div className="flex items-center justify-between text-xs text-(--ink-soft)">
                                                <span>{t("st.pctAchieved", { percent: fmtNumber(item.progress, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })}</span>
                                                <span>
                                                    {t("st.remaining", { value: formatCurrency(Math.max(0, item.targetAmount - item.achieved), currencyCode) })}
                                                </span>
                                            </div>
                                            {!hideProfit && !item.isGeneral && item.grossProfit !== null ? (
                                                <div className="flex items-center justify-between text-xs">
                                                    <span className="text-(--ink-soft)">{t("st.grossProfitEst")}</span>
                                                    <span className={`font-medium ${item.grossProfit < 0 ? "text-red-600" : "text-(--ink)"}`}>
                                                        {formatCurrency(item.grossProfit, currencyCode)}
                                                    </span>
                                                </div>
                                            ) : null}
                                            {!hideProfit && item.isGeneral && generalBreakdown ? (
                                                <div className="flex items-center justify-between text-xs">
                                                    <span className="text-(--ink-soft)">{t("st.grossProfitEst")}</span>
                                                    <span
                                                        className={`font-medium ${generalBreakdown.totalGrossProfit < 0 ? "text-red-600" : "text-(--ink)"}`}
                                                    >
                                                        {formatCurrency(generalBreakdown.totalGrossProfit, currencyCode)}
                                                    </span>
                                                </div>
                                            ) : null}
                                            {!item.isGeneral && typeof item.brandId === "number" ? (
                                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                                    <button
                                                        type="button"
                                                        onClick={() => void handleSendBrandMarketingRequest(item)}
                                                        disabled={
                                                            sendingBrandEmailId === item.brandId ||
                                                            Boolean(marketingEmailsSentAt[String(item.brandId)])
                                                        }
                                                        className="inline-flex items-center gap-1.5 rounded-lg border border-(--line) bg-white px-3 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--chip) disabled:cursor-not-allowed disabled:opacity-70"
                                                    >
                                                        <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                                                        {sendingBrandEmailId === item.brandId
                                                            ? t("st.sending")
                                                            : marketingEmailsSentAt[String(item.brandId)]
                                                                ? t("st.emailSent")
                                                                : t("st.emailMarketing")}
                                                    </button>
                                                    <Link
                                                        href={`/sales-target-details?salespersonId=${report.salesperson.id}&year=${report.year}&month=${report.month}&brandId=${item.brandId}`}
                                                        className="inline-flex items-center gap-1.5 rounded-lg border border-(--line) bg-white px-3 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--chip)"
                                                    >
                                                        {t("st.details")}
                                                    </Link>
                                                </div>
                                            ) : null}
                                            {item.isGeneral ? (
                                                <div className="pt-1">
                                                    <button
                                                        type="button"
                                                        onClick={() => void toggleGeneralBreakdown()}
                                                        disabled={brandsLoading}
                                                        className="inline-flex items-center gap-1.5 rounded-lg border border-(--line) bg-white px-3 py-1.5 text-xs font-medium text-(--ink) hover:bg-(--chip) disabled:cursor-not-allowed disabled:opacity-70"
                                                    >
                                                        <ListTree className="h-3.5 w-3.5" aria-hidden="true" />
                                                        {brandsLoading
                                                            ? t("st.loading")
                                                            : generalBreakdownOpen
                                                                ? t("st.hideBreakdown")
                                                                : t("st.breakdown")}
                                                    </button>

                                                    {generalBreakdownOpen && generalBreakdown ? (
                                                        <div className="mt-3 rounded-lg border border-(--line) bg-white p-3">
                                                            <p className="text-xs font-medium text-(--ink)">
                                                                {t("st.salesByBrand")}
                                                            </p>
                                                            <p className="mt-0.5 text-xs text-(--ink-soft)">
                                                                {t("st.brandsCountedTowardThe")}
                                                            </p>

                                                            {generalBreakdown.rows.length === 0 ? (
                                                                <p className="mt-3 text-xs text-(--ink-soft)">
                                                                    {t("st.noBrandSalesFound")}
                                                                </p>
                                                            ) : (
                                                                <div className="mt-3 max-h-72 overflow-auto">
                                                                    <table className="min-w-full divide-y divide-(--line) text-xs">
                                                                        <thead className="sticky top-0 bg-(--chip)">
                                                                            <tr>
                                                                                <th className="px-3 py-2 text-start font-medium">{t("st.brand")}</th>
                                                                                <th className="px-3 py-2 text-end font-medium">{t("st.sales")}</th>
                                                                                {!hideProfit ? <th className="px-3 py-2 text-end font-medium">{t("st.grossProfitEst")}</th> : null}
                                                                                <th className="px-3 py-2 text-end font-medium">{t("st.share")}</th>
                                                                            </tr>
                                                                        </thead>
                                                                        <tbody className="divide-y divide-(--line)">
                                                                            {generalBreakdown.rows.map((row) => {
                                                                                const canExpand = row.brandId !== null && row.categories.length > 0;
                                                                                const isExpanded = row.brandId !== null && expandedBreakdownBrandIds.has(row.brandId);
                                                                                return (
                                                                                    <Fragment key={row.brandId ?? "no-brand"}>
                                                                                        <tr>
                                                                                            <td className="px-3 py-2">
                                                                                                {canExpand ? (
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        onClick={() => toggleBreakdownBrand(row.brandId as number)}
                                                                                                        className="flex items-center gap-1.5 text-start hover:text-(--brand)"
                                                                                                    >
                                                                                                        <ChevronDown
                                                                                                            className={`h-3.5 w-3.5 shrink-0 transition ${isExpanded ? "" : "-rotate-90"}`}
                                                                                                            aria-hidden="true"
                                                                                                        />
                                                                                                        {row.brandName}
                                                                                                    </button>
                                                                                                ) : (
                                                                                                    <span className="ps-5">{row.brandName}</span>
                                                                                                )}
                                                                                            </td>
                                                                                            <td className="px-3 py-2 text-end">
                                                                                                {formatCurrency(row.amount, currencyCode)}
                                                                                            </td>
                                                                                            {!hideProfit ? (
                                                                                            <td
                                                                                                className={`px-3 py-2 text-end ${row.grossProfit !== null && row.grossProfit < 0 ? "text-red-600" : ""}`}
                                                                                            >
                                                                                                {row.grossProfit !== null
                                                                                                    ? formatCurrency(row.grossProfit, currencyCode)
                                                                                                    : "-"}
                                                                                            </td>
                                                                                            ) : null}
                                                                                            <td className="px-3 py-2 text-end text-(--ink-soft)">
                                                                                                {generalBreakdown.total > 0
                                                                                                    ? `${((row.amount / generalBreakdown.total) * 100).toFixed(1)}%`
                                                                                                    : "-"}
                                                                                            </td>
                                                                                        </tr>
                                                                                        {isExpanded
                                                                                            ? row.categories.map((category) => (
                                                                                                <tr
                                                                                                    key={`${row.brandId}-${category.categoryId}`}
                                                                                                    className="bg-(--chip)/60"
                                                                                                >
                                                                                                    <td className="py-1.5 ps-9 pe-3 text-(--ink-soft)">
                                                                                                        {category.categoryName}
                                                                                                    </td>
                                                                                                    <td className="py-1.5 pe-3 text-end text-(--ink-soft)">
                                                                                                        {formatCurrency(category.amount, currencyCode)}
                                                                                                    </td>
                                                                                                    {!hideProfit ? (
                                                                                                    <td
                                                                                                        className={`py-1.5 pe-3 text-end ${category.grossProfit < 0 ? "text-red-600" : "text-(--ink-soft)"}`}
                                                                                                    >
                                                                                                        {formatCurrency(category.grossProfit, currencyCode)}
                                                                                                    </td>
                                                                                                    ) : null}
                                                                                                    <td className="py-1.5 pe-3 text-end text-(--ink-soft)">
                                                                                                        {row.amount !== 0
                                                                                                            ? `${((category.amount / row.amount) * 100).toFixed(1)}%`
                                                                                                            : "-"}
                                                                                                    </td>
                                                                                                </tr>
                                                                                            ))
                                                                                            : null}
                                                                                    </Fragment>
                                                                                );
                                                                            })}
                                                                        </tbody>
                                                                        <tfoot>
                                                                            <tr className="border-t border-(--line) font-medium">
                                                                                <td className="px-3 py-2">{t("st.total")}</td>
                                                                                <td className="px-3 py-2 text-end">
                                                                                    {formatCurrency(generalBreakdown.total, currencyCode)}
                                                                                </td>
                                                                                {!hideProfit ? (
                                                                                <td
                                                                                    className={`px-3 py-2 text-end ${generalBreakdown.totalGrossProfit < 0 ? "text-red-600" : ""}`}
                                                                                >
                                                                                    {formatCurrency(generalBreakdown.totalGrossProfit, currencyCode)}
                                                                                </td>
                                                                                ) : null}
                                                                                <td className="px-3 py-2" />
                                                                            </tr>
                                                                        </tfoot>
                                                                    </table>
                                                                </div>
                                                            )}
                                                        </div>
                                                    ) : null}
                                                </div>
                                            ) : null}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : null}

                    </div>

                    {copyOpen ? (
                        <div
                            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
                            onMouseDown={(event) => event.target === event.currentTarget && !copying && setCopyOpen(false)}
                        >
                            <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-(--line) bg-(--card) shadow-[0_20px_40px_rgba(8,23,41,0.25)]">
                                <div className="border-b border-(--line) p-5">
                                    <h2 className="font-display text-2xl">{t("st.copyTargets")}</h2>
                                    <p className="mt-1 text-sm text-(--ink-soft)">
                                        {t("st.copyIntro", { name: report.salesperson.name, month: report.month, year: report.year, amount: formatCurrency(totalTargetAmount, currencyCode), qty: totalTargetQty > 0 ? t("st.copyQty", { value: formatQty(totalTargetQty) }) : "", cash: savedCashPercent > 0 ? t("st.copyCash", { percent: savedCashPercent }) : "" })}
                                    </p>
                                </div>
                                <div className="space-y-3 overflow-y-auto p-5">
                                    <div>
                                        <div className="mb-2 flex items-center justify-between gap-3">
                                            <span className="text-sm font-medium">{t("st.copyToMonthS")}</span>
                                            <select
                                                value={copyYear}
                                                onChange={(event) => setCopyYear(event.target.value)}
                                                className="rounded-lg border border-(--line) bg-white px-2.5 py-1.5 text-sm"
                                            >
                                                {yearOptions.map((year) => (
                                                    <option key={year} value={year}>
                                                        {year}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                        <div className="grid grid-cols-4 gap-1.5">
                                            {getMonths().map((month) => {
                                                const on = copyMonths.has(month.value);
                                                return (
                                                    <button
                                                        key={month.value}
                                                        type="button"
                                                        onClick={() =>
                                                            setCopyMonths((current) => {
                                                                const next = new Set(current);
                                                                if (next.has(month.value)) next.delete(month.value);
                                                                else next.add(month.value);
                                                                return next;
                                                            })
                                                        }
                                                        className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition ${on ? "border-(--brand) bg-(--brand) text-white" : "border-(--line) bg-white hover:bg-(--chip)"}`}
                                                    >
                                                        {month.label.slice(0, 3)}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        <div className="mt-1.5 flex gap-3 text-xs">
                                            <button type="button" onClick={() => setCopyMonths(new Set(getMonths().map((month) => month.value)))} className="text-(--brand) hover:underline">
                                                {t("st.allMonths")}
                                            </button>
                                            <button type="button" onClick={() => setCopyMonths(new Set())} className="text-(--ink-soft) hover:underline">
                                                {t("st.clear")}
                                            </button>
                                        </div>
                                    </div>
                                    <input
                                        value={copySearch}
                                        onChange={(event) => setCopySearch(event.target.value)}
                                        placeholder={t("st.searchSalespeople")}
                                        className="w-full rounded-xl border border-(--line) bg-white px-4 py-2 text-sm"
                                    />
                                    {(() => {
                                        const query = copySearch.trim().toLowerCase();
                                        const visible = salespeople.filter(
                                            (person) => !query || person.name.toLowerCase().includes(query)
                                        );
                                        const allOn = visible.length > 0 && visible.every((person) => copySelected.has(person.id));
                                        return (
                                            <>
                                                <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                                                    <input
                                                        type="checkbox"
                                                        checked={allOn}
                                                        onChange={(event) =>
                                                            setCopySelected((current) => {
                                                                const next = new Set(current);
                                                                for (const person of visible) {
                                                                    if (event.target.checked) next.add(person.id);
                                                                    else next.delete(person.id);
                                                                }
                                                                return next;
                                                            })
                                                        }
                                                        className="h-4 w-4 rounded border-(--line)"
                                                    />
                                                    {t("st.allSelected", { matching: query ? t("st.matching") : "", n: copySelected.size })}
                                                </label>
                                                <ul className="max-h-72 overflow-y-auto rounded-xl border border-(--line)">
                                                    {visible.length === 0 ? <li className="px-3 py-3 text-sm text-(--ink-soft)">{t("st.noSalespeopleFound")}</li> : null}
                                                    {visible.map((person) => (
                                                        <li key={person.id} className="border-b border-(--line)/60 last:border-b-0">
                                                            <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-(--chip)">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={copySelected.has(person.id)}
                                                                    onChange={() =>
                                                                        setCopySelected((current) => {
                                                                            const next = new Set(current);
                                                                            if (next.has(person.id)) next.delete(person.id);
                                                                            else next.add(person.id);
                                                                            return next;
                                                                        })
                                                                    }
                                                                    className="h-4 w-4 rounded border-(--line)"
                                                                />
                                                                <span className="min-w-0 flex-1 truncate">{person.name}</span>
                                                                {(() => {
                                                                    const clashes = Array.from(copyMonths).filter(
                                                                        (month) =>
                                                                            copyExisting.has(`${person.id}_${copyYear}_${month}`) &&
                                                                            !(person.id === report.salesperson.id && Number(copyYear) === report.year && month === report.month)
                                                                    ).length;
                                                                    return clashes > 0 ? (
                                                                        <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                                                                            {tn("st.monthsReplaced", clashes)}
                                                                        </span>
                                                                    ) : null;
                                                                })()}
                                                            </label>
                                                        </li>
                                                    ))}
                                                </ul>
                                            </>
                                        );
                                    })()}
                                    {copyError ? <p className="text-sm text-red-600">{copyError}</p> : null}
                                </div>
                                <div className="flex items-center justify-end gap-3 border-t border-(--line) bg-(--chip)/40 p-4">
                                    <button
                                        type="button"
                                        onClick={() => setCopyOpen(false)}
                                        disabled={copying}
                                        className="rounded-xl border border-(--line) bg-white px-4 py-2.5 font-medium text-(--ink)"
                                    >
                                        {t("st.cancel")}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void handleCopyTargets()}
                                        disabled={copying || copySelected.size === 0 || copyMonths.size === 0}
                                        className="rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                                    >
                                        {copying ? t("st.copying") : (copySelected.size > 0 ? tn("st.copyToN", copySelected.size) : t("st.copyToNone"))}
                                    </button>
                                </div>
                            </div>
                        </div>
                    ) : null}

                    {setTargetOpen ? (
                        <div
                            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
                            onMouseDown={(event) => event.target === event.currentTarget && !savingTarget && setSetTargetOpen(false)}
                        >
                            <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-(--line) bg-(--card) shadow-[0_20px_40px_rgba(8,23,41,0.25)]">
                                <div className="border-b border-(--line) p-5">
                                    <h2 className="font-display text-2xl">{t("rx.salestargetspagetsx1785", { p1: getMonths().find((m) => m.value === report.month)?.label ?? "", p2: report.year })}</h2>
                                    <p className="mt-1 text-sm text-(--ink-soft)">{t("rx.salestargetspagetsx1788", { p1: report.salesperson.name, p2: getMonths().find((m) => m.value === report.month)?.label ?? report.month, p3: report.year })}</p>
                                </div>

                                <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_20rem]">
                                <div className="space-y-4 p-5">
                                {brandsError ? <p className="text-sm text-red-600">{brandsError}</p> : null}

                                {targetEntries.map((entry, index) => {
                                    const selectedValues = new Set(
                                        targetEntries
                                            .map((item, itemIndex) => (itemIndex === index ? "" : item.brandValue))
                                            .filter(Boolean)
                                    );

                                    return (
                                        <div key={`target-entry-${index}`} className="grid gap-3 rounded-xl border border-(--line) bg-white p-4 md:grid-cols-[1.2fr_1fr_auto] md:items-end">
                                            <label className="block">
                                                <span className="mb-2 block text-sm font-medium">{t("st.productBrand")}</span>
                                                <Select2
                                                    value={entry.brandValue}
                                                    onChange={(next) => updateTargetRow(index, { brandValue: next })}
                                                    loading={brandsLoading}
                                                    disabled={Boolean(brandsError)}
                                                    options={[
                                                        {
                                                            value: GENERAL_BRAND_VALUE,
                                                            label: t("st.general"),
                                                            disabled: selectedValues.has(GENERAL_BRAND_VALUE),
                                                        },
                                                        ...brandOptions.map(({ brand, group }) => ({
                                                            value: String(brand.id),
                                                            label: brand.name,
                                                            group,
                                                            disabled: selectedValues.has(String(brand.id)),
                                                        })),
                                                    ]}
                                                />
                                            </label>

                                            <label className="block">
                                                <span className="mb-2 block text-sm font-medium">{t("st.salesTarget")}</span>
                                                <input
                                                    type="text"
                                                    inputMode="decimal"
                                                    value={formatThousands(entry.targetAmount)}
                                                    onChange={(event) =>
                                                        updateTargetRow(index, {
                                                            targetAmount: sanitizeNumericInput(event.target.value),
                                                        })
                                                    }
                                                    placeholder={t("st.enterTargetAmount")}
                                                    className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                                                />
                                            </label>

                                            <button
                                                type="button"
                                                onClick={() => removeTargetRow(index)}
                                                disabled={targetEntries.length === 1}
                                                className="inline-flex h-11 items-center justify-center rounded-xl border border-(--line) px-3 text-sm font-medium text-(--ink) disabled:cursor-not-allowed disabled:opacity-60"
                                            >
                                                <Trash2 className="me-2 h-4 w-4" aria-hidden="true" />
                                                {t("st.remove")}
                                            </button>
                                        </div>
                                    );
                                })}

                                    <div>
                                        <button
                                            type="button"
                                            onClick={addTargetRow}
                                            className="inline-flex items-center rounded-xl border border-dashed border-(--brand) bg-white px-4 py-2.5 font-medium text-(--brand) hover:bg-(--chip)"
                                        >
                                            <Plus className="me-2 h-4 w-4" aria-hidden="true" />
                                            {t("st.addMoreTarget")}
                                        </button>
                                    </div>

                                <div className="grid gap-4 sm:grid-cols-2">
                                <label className="block">
                                    <span className="mb-2 block text-sm font-medium">{t("st.volumeTargetPiecesFor")}</span>
                                    <input
                                        type="text"
                                        inputMode="decimal"
                                        value={formatThousands(volumeTargetInput)}
                                        onChange={(event) => setVolumeTargetInput(sanitizeNumericInput(event.target.value))}
                                        placeholder={t("st.eG5000")}
                                        className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                                    />
                                </label>
                                <label className="block">
                                    <span className="mb-2 block text-sm font-medium">{t("st.cashTargetOfThe")}</span>
                                    <input
                                        type="text"
                                        inputMode="decimal"
                                        value={cashPercentInput}
                                        onChange={(event) => setCashPercentInput(sanitizeNumericInput(event.target.value))}
                                        placeholder={t("st.eG40Leave")}
                                        className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                                    />
                                </label>
                                </div>
                                </div>

                                <aside className="border-t border-(--line) bg-(--chip)/40 p-5 lg:border-l lg:border-t-0">
                                    <div className="flex items-center gap-2">
                                        <History className="h-4 w-4 text-(--brand)" aria-hidden="true" />
                                        <h3 className="text-sm font-semibold">{t("rx.salestargetspagetsx1898", { p1: prevMonth.month ? ` · ${getMonths().find((m) => m.value === prevMonth.month)?.label} ${prevMonth.year}` : "" })}</h3>
                                    </div>
                                    {prevMonth.status === "loading" ? (
                                        <div className="mt-4 space-y-3" aria-busy="true">
                                            <div className="h-20 animate-pulse rounded-xl bg-white/80" />
                                            <div className="h-16 animate-pulse rounded-xl bg-white/80" />
                                            <div className="h-24 animate-pulse rounded-xl bg-white/80" />
                                        </div>
                                    ) : null}
                                    {prevMonth.status === "error" ? (
                                        <p className="mt-3 text-sm text-red-600">{prevMonth.error}</p>
                                    ) : null}
                                    {prevMonth.status === "ready" && prevBreakdown ? (
                                        <div className="mt-4 space-y-4">
                                            <div className="rounded-xl border border-(--line) bg-white p-4">
                                                <p className="text-xs text-(--ink-soft)">{t("st.invoicedCount", { count: prevBreakdown.invoiceCount })}</p>
                                                <p className="mt-1 font-display text-2xl tabular-nums">{formatCurrency(prevBreakdown.sold, currencyCode)}</p>
                                                {prevBreakdown.totalTarget > 0 ? (
                                                    <>
                                                        <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-200">
                                                            <div
                                                                className="h-full rounded-full"
                                                                style={{ width: `${Math.min(100, prevBreakdown.percent ?? 0)}%`, background: progressGradient(prevBreakdown.percent ?? 0) }}
                                                            />
                                                        </div>
                                                        <p className="mt-1.5 flex items-center justify-between text-xs text-(--ink-soft)">
                                                            <span>{t("st.targetValue", { value: formatCurrency(prevBreakdown.totalTarget, currencyCode) })}</span>
                                                            <span className="font-semibold text-(--ink)">{(prevBreakdown.percent ?? 0).toFixed(1)}%</span>
                                                        </p>
                                                    </>
                                                ) : (
                                                    <p className="mt-1.5 text-xs text-(--ink-soft)">{t("st.noTargetWasSet")}</p>
                                                )}
                                            </div>

                                            {prevBreakdown.qtySold > 0 || prevBreakdown.qtyTarget > 0 || prevBreakdown.cashTarget > 0 ? (
                                                <div className="grid grid-cols-2 gap-2 text-xs">
                                                    <div className="rounded-xl border border-(--line) bg-white p-3">
                                                        <p className="text-(--ink-soft)">{t("st.volume")}</p>
                                                        <p className="mt-0.5 text-sm font-semibold tabular-nums">{t("st.pcs", { count: formatQty(prevBreakdown.qtySold) })}</p>
                                                        {prevBreakdown.qtyTarget > 0 ? (
                                                            <p className="text-(--ink-soft)">{t("st.ofValue", { value: formatQty(prevBreakdown.qtyTarget) })}</p>
                                                        ) : null}
                                                    </div>
                                                    <div className="rounded-xl border border-(--line) bg-white p-3">
                                                        <p className="text-(--ink-soft)">{t("st.cash")}</p>
                                                        <p className="mt-0.5 text-sm font-semibold tabular-nums">{formatCurrency(prevBreakdown.cashCollected, currencyCode)}</p>
                                                        {prevBreakdown.cashTarget > 0 ? (
                                                            <p className="text-(--ink-soft)">{t("rx.salestargetspagetsx1948", { p1: formatCurrency(prevBreakdown.cashTarget, currencyCode) })}</p>
                                                        ) : null}
                                                    </div>
                                                </div>
                                            ) : null}

                                            {prevBreakdown.targetRows.length > 0 ? (
                                                <div>
                                                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-(--ink-soft)">{t("st.brandTargets")}</p>
                                                    <ul className="space-y-2.5">
                                                        {prevBreakdown.targetRows.map((row) => {
                                                            const pct = row.target > 0 ? (row.achieved / row.target) * 100 : 0;
                                                            return (
                                                                <li key={row.key} className="text-xs">
                                                                    <div className="flex items-center justify-between gap-2">
                                                                        <span className="truncate font-medium">{row.name}</span>
                                                                        <span className={`shrink-0 font-semibold tabular-nums ${pct >= 100 ? "text-emerald-600" : pct >= 50 ? "text-amber-600" : "text-red-600"}`}>
                                                                            {pct.toFixed(0)}%
                                                                        </span>
                                                                    </div>
                                                                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-200">
                                                                        <div
                                                                            className="h-full rounded-full"
                                                                            style={{ width: `${Math.min(100, pct)}%`, background: progressGradient(pct) }}
                                                                        />
                                                                    </div>
                                                                    <p className="mt-0.5 text-(--ink-soft) tabular-nums">
                                                                        {formatCurrency(row.achieved, currencyCode)} / {formatCurrency(row.target, currencyCode)}
                                                                    </p>
                                                                </li>
                                                            );
                                                        })}
                                                    </ul>
                                                </div>
                                            ) : null}

                                            {prevBreakdown.topBrands.length > 0 ? (
                                                <div>
                                                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-(--ink-soft)">{t("st.topBrandsSold")}</p>
                                                    <ul className="space-y-1.5 text-xs">
                                                        {prevBreakdown.topBrands.map((brand) => (
                                                            <li key={brand.id} className="flex items-center justify-between gap-2">
                                                                <span className="truncate">{brand.name}</span>
                                                                <span className="shrink-0 tabular-nums text-(--ink-soft)">{formatCurrency(brand.amount, currencyCode)}</span>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            ) : null}
                                        </div>
                                    ) : null}
                                </aside>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--line) bg-(--chip)/40 p-4">
                                    <div className="text-sm">
                                        <p>
                                            {t("st.totalTarget")} <span className="font-semibold tabular-nums">{formatCurrency(editorTotal, currencyCode)}</span>
                                        </p>
                                        {editorQty > 0 ? (
                                            <p className="text-(--ink-soft)">
                                                {t("st.volumeTarget")} <span className="font-semibold tabular-nums">{t("st.pcs", { count: formatQty(editorQty) })}</span>
                                            </p>
                                        ) : null}
                                        {editorCash > 0 ? (
                                            <p className="text-(--ink-soft)">
                                                {t("st.cashTarget")} <span className="font-semibold tabular-nums">{formatCurrency(editorCash, currencyCode)}</span>
                                            </p>
                                        ) : null}
                                        {error ? <p className="mt-1 text-red-600">{error}</p> : null}
                                    </div>
                                    <div className="flex items-center gap-3">
                                        <button
                                            type="button"
                                            onClick={() => setSetTargetOpen(false)}
                                            disabled={savingTarget}
                                            className="rounded-xl border border-(--line) bg-white px-4 py-2.5 font-medium text-(--ink)"
                                        >
                                            {t("st.cancel")}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void handleSaveTarget()}
                                            disabled={savingTarget}
                                            className="rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                                        >
                                            {savingTarget ? t("st.saving") : t("st.saveTargets")}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    ) : null}

                </div>
            ) : null}

            {emailModalOpen ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
                    <div className="w-full max-w-lg rounded-2xl border border-(--line) bg-white p-5 shadow-[0_20px_40px_rgba(8,23,41,0.25)]">
                        <h2 className="font-display text-2xl">{t("st.sendSalesTargetEmail")}</h2>
                        <p className="mt-1 text-sm text-(--ink-soft)">
                            {t("st.thisSendsTheMonthly")}
                        </p>

                        <label className="mt-4 block">
                            <span className="mb-2 block text-sm font-medium">{t("st.receiverEmail")}</span>
                            <input
                                type="email"
                                value={recipientEmail}
                                onChange={(event) => setRecipientEmail(event.target.value)}
                                placeholder="name@company.com"
                                className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                            />
                        </label>

                        <div className="mt-5 flex flex-wrap items-center gap-3">
                            <button
                                type="button"
                                onClick={() => void handleSendEmail()}
                                disabled={sendingEmail}
                                className="rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                            >
                                {sendingEmail ? t("st.sending") : t("st.sendEmail")}
                            </button>
                            <button
                                type="button"
                                onClick={() => setEmailModalOpen(false)}
                                disabled={sendingEmail}
                                className="rounded-xl border border-(--line) bg-white px-4 py-2.5 font-medium text-(--ink)"
                            >
                                {t("st.cancel")}
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
        </section>
    );
}
