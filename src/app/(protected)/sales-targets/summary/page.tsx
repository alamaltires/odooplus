"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, Search, Target } from "lucide-react";
import { getSalespeople, getSalespersonMonthlyInvoices } from "@/lib/client-odoo";
import { getAllSalesTargets } from "@/lib/firestore-settings";
import { useAuth } from "@/lib/auth-context";
import { SalesTargetRecord } from "@/types/odoo";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { getMonths } from "@/lib/i18n/format";

// Each achieved lookup is a heavy Odoo invoice report, so run at most a few at a time
// instead of firing one per salesperson at once (that froze the page and the server).
const MAX_PARALLEL_REPORTS = 3;
let activeReports = 0;
const reportQueue: Array<() => void> = [];
function runLimited<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const start = () => {
            activeReports += 1;
            task()
                .then(resolve, reject)
                .finally(() => {
                    activeReports -= 1;
                    reportQueue.shift()?.();
                });
        };
        if (activeReports < MAX_PARALLEL_REPORTS) start();
        else reportQueue.push(start);
    });
}
import { getDisplayCurrency } from "@/lib/display-currency";


type SummaryRow = {
    id: string;
    salespersonId: number;
    salespersonName: string;
    year: number;
    month: number;
    brandId: number | null;
    brandName: string;
    targetAmount: number;
    isGeneral: boolean;
};

function formatCurrency(value: number) {
    return `${getDisplayCurrency()} ${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function achievementTone(achievedAmount: number, targetAmount: number, t: (key: MessageKey) => string) {
    const ratio = targetAmount > 0 ? achievedAmount / targetAmount : 0;
    if (ratio >= 1) {
        return { className: "text-emerald-600", Icon: ArrowUp, label: t("sts.tone.met") };
    }
    if (ratio >= 0.5) {
        return { className: "text-amber-600", Icon: ArrowRight, label: t("sts.tone.onWay") };
    }
    return { className: "text-red-600", Icon: ArrowDown, label: t("sts.tone.behind") };
}

function percentTone(percent: number) {
    return percent >= 100 ? "text-emerald-600" : percent >= 50 ? "text-amber-600" : "text-red-600";
}

function PercentBadge({ percent }: { percent: number }) {
    return (
        <span className={`rounded-full bg-(--card) px-2 py-0.5 text-xs font-semibold tabular-nums ${percentTone(percent)}`}>
            {percent.toFixed(1)}%
        </span>
    );
}

function monthLabel(monthValue: number) {
    return getMonths().find((month) => month.value === monthValue)?.label ?? String(monthValue);
}

function buildRows(records: SalesTargetRecord[]) {
    const rows: SummaryRow[] = [];

    for (const record of records) {
        const targets = Array.isArray(record.targets) ? record.targets : [];

        for (const target of targets) {
            rows.push({
                id: `${record.id}-${String(target.brandId ?? "general")}`,
                salespersonId: record.salespersonId,
                salespersonName: record.salespersonName,
                year: record.year,
                month: record.month,
                brandId: target.brandId ?? null,
                brandName: target.brandName || "General",
                targetAmount: Number(target.targetAmount ?? 0),
                isGeneral: Boolean(target.isGeneral),
            });
        }
    }

    return rows;
}

export default function SalesTargetsSummaryPage() {
    const { t, tn } = useI18n();
    const { user, role, loading: authLoading } = useAuth();
    const canView = role === "admin" || role === "sales_manager";
    const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
    // Achieved amounts per "<year>-<month>|<salespersonId>" group, fetched the
    // first time that salesperson row is expanded (one Odoo call per group).
    const [achieved, setAchieved] = useState<
        Record<string, { status: "loading" | "error"; error?: string } | { status: "ready"; byRowId: Record<string, number> }>
    >({});
    const requestedRef = useRef<Set<string>>(new Set());
    const [records, setRecords] = useState<SalesTargetRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [search, setSearch] = useState("");

    useEffect(() => {
        async function loadTargets() {
            if (!user || !canView) {
                setRecords([]);
                setLoading(false);
                return;
            }

            setLoading(true);
            setError(null);

            try {
                const items = await getAllSalesTargets();
                // Targets of users who were deleted or deactivated in Odoo are
                // skipped, so they don't show up as failed. If the active list
                // can't be loaded, show everything rather than hide data.
                let activeIds: Set<number> | null = null;
                try {
                    const { salespeople } = await getSalespeople();
                    activeIds = new Set(salespeople.map((person) => person.id));
                } catch {
                    activeIds = null;
                }
                setRecords(activeIds ? items.filter((item) => activeIds.has(item.salespersonId)) : items);
            } catch (loadError) {
                setError(loadError instanceof Error ? loadError.message : t("sts.failedToLoadSales"));
            } finally {
                setLoading(false);
            }
        }

        void loadTargets();
    }, [user, canView, t]);

    const rows = useMemo(() => buildRows(records), [records]);

    const filteredRows = useMemo(() => {
        const query = search.trim().toLowerCase();
        if (!query) {
            return rows;
        }

        return rows.filter((row) => {
            const haystack = [
                row.salespersonName,
                row.brandName,
                String(row.salespersonId),
                String(row.brandId ?? ""),
                String(row.month),
                String(row.year),
            ]
                .join(" ")
                .toLowerCase();

            return haystack.includes(query);
        });
    }, [rows, search]);

    const sortedRows = useMemo(() => {
        return [...filteredRows].sort((a, b) => {
            if (a.year !== b.year) {
                return b.year - a.year;
            }

            if (a.month !== b.month) {
                return b.month - a.month;
            }

            const salespersonCompare = a.salespersonName.localeCompare(b.salespersonName);
            if (salespersonCompare !== 0) {
                return salespersonCompare;
            }

            return a.brandName.localeCompare(b.brandName);
        });
    }, [filteredRows]);

    const totalTargetAmount = useMemo(
        () => filteredRows.reduce((sum, row) => sum + Number(row.targetAmount || 0), 0),
        [filteredRows]
    );

    const totalSalespeople = useMemo(() => {
        return new Set(filteredRows.map((row) => row.salespersonId)).size;
    }, [filteredRows]);

    const totalBrands = useMemo(() => {
        return new Set(filteredRows.map((row) => `${String(row.brandId ?? "general")}:${row.brandName}`)).size;
    }, [filteredRows]);

    const monthGroups = useMemo(() => {
        type PersonGroup = { salespersonId: number; salespersonName: string; rows: SummaryRow[]; total: number };
        type MonthGroup = {
            key: string;
            year: number;
            month: number;
            rows: SummaryRow[];
            total: number;
            salespeople: PersonGroup[];
        };
        const groups = new Map<string, MonthGroup>();
        for (const row of sortedRows) {
            const key = `${row.year}-${row.month}`;
            let group = groups.get(key);
            if (!group) {
                group = { key, year: row.year, month: row.month, rows: [], total: 0, salespeople: [] };
                groups.set(key, group);
            }
            group.rows.push(row);
            group.total += Number(row.targetAmount || 0);

            // sortedRows is ordered by salesperson name within a month, so rows
            // for one salesperson are contiguous.
            let person = group.salespeople.find((item) => item.salespersonId === row.salespersonId);
            if (!person) {
                person = { salespersonId: row.salespersonId, salespersonName: row.salespersonName, rows: [], total: 0 };
                group.salespeople.push(person);
            }
            person.rows.push(row);
            person.total += Number(row.targetAmount || 0);
        }
        return Array.from(groups.values());
    }, [sortedRows]);

    const isSearching = search.trim().length > 0;

    useEffect(() => {
        for (const group of monthGroups) {
            for (const person of group.salespeople) {
                const personKey = `${group.key}|${person.salespersonId}`;
                // Searching only filters the list; it must not fire a report per person for every month.
                const monthOpen = expandedKeys.has(group.key);
                if (!(monthOpen || expandedKeys.has(personKey)) || requestedRef.current.has(personKey)) {
                    continue;
                }
                requestedRef.current.add(personKey);
                setAchieved((previous) => ({ ...previous, [personKey]: { status: "loading" } }));

                runLimited(() => getSalespersonMonthlyInvoices({
                    salespersonId: person.salespersonId,
                    year: group.year,
                    month: group.month,
                    includeCreditNotes: false,
                }))
                    .then((report) => {
                        const brandInvoiced = new Map<number, number>();
                        for (const brandTotal of report.brandTotals) {
                            brandInvoiced.set(
                                brandTotal.brandId,
                                (brandInvoiced.get(brandTotal.brandId) ?? 0) + Number(brandTotal.totalInvoiced || 0)
                            );
                        }
                        const targetedBrandIds = new Set(
                            person.rows.filter((row) => !row.isGeneral && row.brandId !== null).map((row) => row.brandId as number)
                        );
                        let targetedAchieved = 0;
                        for (const brandId of targetedBrandIds) {
                            targetedAchieved += brandInvoiced.get(brandId) ?? 0;
                        }

                        const byRowId: Record<string, number> = {};
                        for (const row of person.rows) {
                            byRowId[row.id] = row.isGeneral
                                ? Math.max(0, Number(report.totalInvoiced || 0) - targetedAchieved)
                                : brandInvoiced.get(row.brandId as number) ?? 0;
                        }
                        setAchieved((previous) => ({ ...previous, [personKey]: { status: "ready", byRowId } }));
                    })
                    .catch((fetchError) => {
                        requestedRef.current.delete(personKey);
                        setAchieved((previous) => ({
                            ...previous,
                            [personKey]: {
                                status: "error",
                                error: fetchError instanceof Error ? fetchError.message : t("sts.failedToLoadAchieved"),
                            },
                        }));
                    });
            }
        }
    }, [expandedKeys, monthGroups, t]);

    function toggleGroup(key: string) {
        setExpandedKeys((previous) => {
            const next = new Set(previous);
            if (next.has(key)) {
                next.delete(key);
            } else {
                next.add(key);
            }
            return next;
        });
    }

    if (authLoading) {
        return <p className="text-sm">{t("sts.loading")}</p>;
    }

    if (!canView) {
        return (
            <section>
                <h1 className="font-display text-3xl">{t("sts.salesTargetsSummary")}</h1>
                <p className="mt-2 text-sm text-(--ink-soft)">
                    {t("sts.thisPageIsOnly")}
                </p>
                <Link href="/sales-targets" className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-(--ink-soft)">
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    {t("sts.backToSalesTargets")}
                </Link>
            </section>
        );
    }

    return (
        <section>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <Link
                        href="/sales-targets"
                        className="inline-flex items-center gap-2 text-sm font-medium text-(--ink-soft)"
                    >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        {t("sts.backToSalesTargets")}
                    </Link>
                    <h1 className="mt-3 font-display text-3xl">{t("sts.salesTargetsSummary")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("sts.overviewOfAllBrand")}
                    </p>
                </div>
                <Target className="h-8 w-8 text-(--brand)" aria-hidden="true" />
            </div>

            <div className="mt-5 grid gap-4 md:grid-cols-3">
                <article className="rounded-2xl border border-(--line) bg-(--card) p-4">
                    <p className="text-sm text-(--ink-soft)">{t("sts.totalTargetSum")}</p>
                    <p className="mt-2 font-display text-3xl">{formatCurrency(totalTargetAmount)}</p>
                </article>
                <article className="rounded-2xl border border-(--line) bg-(--card) p-4">
                    <p className="text-sm text-(--ink-soft)">{t("sts.salespeople")}</p>
                    <p className="mt-2 font-display text-3xl">{totalSalespeople}</p>
                </article>
                <article className="rounded-2xl border border-(--line) bg-(--card) p-4">
                    <p className="text-sm text-(--ink-soft)">{t("sts.targetBrands")}</p>
                    <p className="mt-2 font-display text-3xl">{totalBrands}</p>
                </article>
            </div>

            <div className="mt-4 rounded-2xl border border-(--line) bg-(--card) p-4">
                <label className="relative block">
                    <Search
                        className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)"
                        aria-hidden="true"
                    />
                    <input
                        type="search"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={t("sts.searchSalespersonBrandMonth")}
                        className="w-full rounded-xl border border-(--line) bg-white py-2 ps-10 pe-4 text-sm"
                    />
                </label>
                {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
                <p className="mt-2 text-xs text-(--ink-soft)">
                    {tn("sts.showingRows", sortedRows.length)}
                </p>
            </div>

            {loading ? <p className="mt-4 text-sm">{t("sts.loadingSalesTargetsSummary")}</p> : null}

            {!loading && sortedRows.length === 0 ? (
                <p className="mt-4 text-sm text-(--ink-soft)">{t("sts.noSavedBrandTargets")}</p>
            ) : null}

            {!loading && monthGroups.length > 0 ? (
                <div className="mt-4 space-y-3">
                    {monthGroups.map((group) => {
                        const isOpen = isSearching || expandedKeys.has(group.key);
                        // Month achieved % is only known once every salesperson in it has loaded.
                        const personAchieved = group.salespeople.map((person) => {
                            const state = achieved[`${group.key}|${person.salespersonId}`];
                            return state?.status === "ready"
                                ? Object.values(state.byRowId).reduce((sum, value) => sum + value, 0)
                                : null;
                        });
                        const monthAchieved = personAchieved.every((value) => value !== null)
                            ? (() => {
                                  const total = (personAchieved as number[]).reduce((sum, value) => sum + value, 0);
                                  return { achieved: total, percent: group.total > 0 ? (total / group.total) * 100 : 0 };
                              })()
                            : null;
                        return (
                            <div key={group.key} className="overflow-hidden rounded-2xl border border-(--line)">
                                <button
                                    type="button"
                                    onClick={() => toggleGroup(group.key)}
                                    className="flex w-full items-center justify-between gap-3 bg-(--chip) px-4 py-3 text-start"
                                    aria-expanded={isOpen}
                                >
                                    <span className="flex items-center gap-2 font-medium">
                                        <ChevronDown
                                            className={`h-4 w-4 transition ${isOpen ? "" : "-rotate-90"}`}
                                            aria-hidden="true"
                                        />
                                        {monthLabel(group.month)} {group.year}
                                    </span>
                                    <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 text-sm text-(--ink-soft)">
                                        <span>
                                            {tn("sts.nTargets", group.rows.length)} ·{" "}
                                            <span className="font-medium text-(--ink)">{formatCurrency(group.total)}</span>
                                        </span>
                                        {monthAchieved ? (
                                            <>
                                                <span>{t("sts.achieved")} <span className="font-medium text-(--ink)">{formatCurrency(monthAchieved.achieved)}</span></span>
                                                <PercentBadge percent={monthAchieved.percent} />
                                            </>
                                        ) : isOpen ? (
                                            <span className="text-xs">{t("sts.calculatingAchieved")}</span>
                                        ) : null}
                                    </span>
                                </button>
                                {isOpen ? (
                                    <div className="divide-y divide-(--line) border-t border-(--line)">
                                        {group.salespeople.map((person) => {
                                            const personKey = `${group.key}|${person.salespersonId}`;
                                            const personOpen = isSearching || expandedKeys.has(personKey);
                                            const achievedState = achieved[personKey];
                                            const personAchievedTotal =
                                                achievedState?.status === "ready"
                                                    ? Object.values(achievedState.byRowId).reduce((sum, value) => sum + value, 0)
                                                    : 0;
                                            return (
                                                <div key={personKey}>
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleGroup(personKey)}
                                                        className="flex w-full items-center justify-between gap-3 px-4 py-2.5 ps-8 text-start hover:bg-(--chip)/60"
                                                        aria-expanded={personOpen}
                                                    >
                                                        <span className="flex items-center gap-2 text-sm font-medium">
                                                            <ChevronDown
                                                                className={`h-4 w-4 transition ${personOpen ? "" : "-rotate-90"}`}
                                                                aria-hidden="true"
                                                            />
                                                            {person.salespersonName}
                                                        </span>
                                                        <span className="text-sm text-(--ink-soft)">
                                                            {tn("sts.nTargets", person.rows.length)} ·{" "}
                                                            <span className="font-medium text-(--ink)">{formatCurrency(person.total)}</span>
                                                            {achievedState?.status === "ready" ? (
                                                                <>
                                                                    {" · achieved "}
                                                                    <span className="font-medium text-(--ink)">
                                                                        {formatCurrency(personAchievedTotal)}
                                                                    </span>{" "}
                                                                    <PercentBadge percent={person.total > 0 ? (personAchievedTotal / person.total) * 100 : 0} />
                                                                </>
                                                            ) : achievedState?.status === "loading" ? (
                                                                " · loading…"
                                                            ) : null}
                                                        </span>
                                                    </button>
                                                    {personOpen ? (
                                                        <div className="overflow-x-auto">
                                                            <table className="min-w-full border-collapse text-start text-sm">
                                                                <thead className="text-(--ink-soft)">
                                                                    <tr>
                                                                        <th className="py-2 ps-14 pe-4 font-medium">{t("sts.brand")}</th>
                                                                        <th className="px-4 py-2 font-medium">{t("sts.targetType")}</th>
                                                                        <th className="px-4 py-2 font-medium">{t("sts.targetAmount")}</th>
                                                                        <th className="px-4 py-2 font-medium">{t("sts.achieved2")}</th>
                                                                        <th className="px-4 py-2 font-medium">{t("sts.progress")}</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody>
                                                                    {person.rows.map((row) => (
                                                                        <tr key={row.id} className="border-t border-(--line)">
                                                                            <td className="py-2 ps-14 pe-4">{row.brandName}</td>
                                                                            <td className="px-4 py-2">{row.isGeneral ? "General" : "Brand"}</td>
                                                                            <td className="px-4 py-2 font-medium text-(--ink)">{formatCurrency(row.targetAmount)}</td>
                                                                            {(() => {
                                                                                if (achievedState?.status !== "ready") {
                                                                                    return (
                                                                                        <>
                                                                                            <td className="px-4 py-2">
                                                                                                {achievedState?.status === "loading" ? (
                                                                                                    "Loading..."
                                                                                                ) : achievedState?.status === "error" ? (
                                                                                                    <span className="text-red-600" title={achievedState.error}>{t("sts.failed")}</span>
                                                                                                ) : (
                                                                                                    "-"
                                                                                                )}
                                                                                            </td>
                                                                                            <td className="px-4 py-2 text-(--ink-soft)">-</td>
                                                                                        </>
                                                                                    );
                                                                                }
                                                                                const value = achievedState.byRowId[row.id] ?? 0;
                                                                                const tone = achievementTone(value, row.targetAmount, t);
                                                                                return (
                                                                                    <>
                                                                                        <td className={`px-4 py-2 font-medium ${tone.className}`} title={tone.label}>
                                                                                            <span className="inline-flex items-center gap-1.5">
                                                                                                <tone.Icon className="h-4 w-4" aria-hidden="true" />
                                                                                                {formatCurrency(value)}
                                                                                                <span className="sr-only">{tone.label}</span>
                                                                                            </span>
                                                                                        </td>
                                                                                        <td className={`px-4 py-2 ${tone.className}`}>
                                                                                            {row.targetAmount > 0 ? `${((value / row.targetAmount) * 100).toFixed(1)}%` : "-"}
                                                                                        </td>
                                                                                    </>
                                                                                );
                                                                            })()}
                                                                        </tr>
                                                                    ))}
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                    ) : null}
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : null}
                            </div>
                        );
                    })}
                </div>
            ) : null}
        </section>
    );
}
