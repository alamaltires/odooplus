"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Building2, ChevronDown } from "lucide-react";
import { getCompanies } from "@/lib/client-odoo";
import { useAuth } from "@/lib/auth-context";
import { useI18n } from "@/lib/i18n/provider";
import { setCompanyCurrencies } from "@/lib/display-currency";
import {
    getSelectedCompanyIds,
    hasStoredCompanySelection,
    setSelectedCompanyIds,
    subscribeSelectedCompanyIds,
} from "@/lib/company-filter";

type Company = { id: number; name: string };

export function CompanySelector() {
    const { t, tn } = useI18n();
    const { role } = useAuth();
    const isSalesperson = role === "salesperson";
    const [companies, setCompanies] = useState<Company[]>([]);
    const [loading, setLoading] = useState(true);
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    // Snapshot of the selection when the dropdown opened, so closing it can
    // tell whether anything actually changed and is worth a refresh.
    const selectionOnOpenRef = useRef<number[]>([]);

    const selectedIds = useSyncExternalStore(
        subscribeSelectedCompanyIds,
        getSelectedCompanyIds,
        () => []
    );

    useEffect(() => {
        let cancelled = false;

        getCompanies()
            .then((data) => {
                if (cancelled) return;
                setCompanies(data.companies);
                if (data.companies.length === 0) return;
                setCompanyCurrencies(Object.fromEntries(data.companies.filter((company) => company.currency).map((company) => [company.id, company.currency])));

                const allowedIds = data.companies.map((company) => company.id);
                const stored = getSelectedCompanyIds().filter((id) => allowedIds.includes(id));
                const needsReset = !hasStoredCompanySelection() || stored.length === 0;
                if (needsReset) {
                    // Salespeople start on their Odoo default company; everyone
                    // else keeps the existing "all companies" default.
                    setSelectedCompanyIds(
                        isSalesperson && data.defaultCompanyId ? [data.defaultCompanyId] : allowedIds
                    );
                } else if (stored.length !== getSelectedCompanyIds().length) {
                    // Drop any stored company this Odoo user is no longer allowed.
                    setSelectedCompanyIds(stored);
                }
            })
            .catch((error) => {
                // The selector hides itself when there are no companies, so a
                // failure here is invisible — including an Odoo login failure,
                // which breaks every Odoo-backed screen. Log it so the cause is
                // findable instead of only surfacing on whichever page happens
                // to render its own error.
                console.warn("[CompanySelector] Failed to load companies from Odoo:", error);
                if (!cancelled) setCompanies([]);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [isSalesperson]);

    function closeDropdown() {
        setOpen(false);
        const changed =
            selectedIds.length !== selectionOnOpenRef.current.length ||
            selectedIds.some((id) => !selectionOnOpenRef.current.includes(id));
        if (changed) {
            // Every page here is a client component that fetches its own
            // data via manual `fetch` calls (reading the selected company
            // ids at call time), not React Server Components — so
            // `router.refresh()` has nothing to re-run and is a no-op.
            // A real reload is what actually re-fetches every page's data
            // against the new company selection.
            window.location.reload();
        }
    }

    useEffect(() => {
        if (!open) return;

        function handleClickOutside(event: MouseEvent) {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                closeDropdown();
            }
        }

        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, selectedIds]);

    if (loading || companies.length === 0 || (companies.length <= 1 && !isSalesperson)) {
        return null;
    }

    const allSelected = selectedIds.length === companies.length;
    const label = allSelected
        ? t("company.all")
        : selectedIds.length === 0
            ? t("company.none")
            : selectedIds.length === 1
                ? companies.find((company) => company.id === selectedIds[0])?.name ?? t("company.one")
                : tn("company.count", selectedIds.length);

    function toggleCompany(id: number) {
        const next = selectedIds.includes(id)
            ? selectedIds.filter((existing) => existing !== id)
            : [...selectedIds, id];
        setSelectedCompanyIds(next);
    }

    function toggleAll() {
        setSelectedCompanyIds(allSelected ? [] : companies.map((company) => company.id));
    }

    return (
        <div ref={containerRef} className="relative px-3 pb-3">
            <button
                type="button"
                onClick={() => {
                    if (open) {
                        closeDropdown();
                    } else {
                        selectionOnOpenRef.current = selectedIds;
                        setOpen(true);
                    }
                }}
                className="flex w-full items-center gap-2 rounded-xl border border-(--line) bg-white px-3 py-2 text-start text-sm font-medium text-(--ink) shadow-sm transition hover:bg-(--chip)"
            >
                <Building2 className="h-4 w-4 shrink-0 text-(--brand)" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                <ChevronDown className={`h-4 w-4 shrink-0 text-(--ink-soft) transition ${open ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>

            {open ? (
                <div className="absolute inset-x-3 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-(--line) bg-white p-1.5 shadow-lg">
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-semibold text-(--ink) hover:bg-(--chip)">
                        <input
                            type="checkbox"
                            checked={allSelected}
                            onChange={toggleAll}
                            className="h-4 w-4 rounded border-(--line) text-(--brand) focus:ring-(--brand)"
                        />
                        {t("company.selectAll")}
                    </label>
                    <div className="my-1 border-t border-(--line)" />
                    {companies.map((company) => (
                        <label
                            key={company.id}
                            className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-(--ink) hover:bg-(--chip)"
                        >
                            <input
                                type="checkbox"
                                checked={selectedIds.includes(company.id)}
                                onChange={() => toggleCompany(company.id)}
                                className="h-4 w-4 rounded border-(--line) text-(--brand) focus:ring-(--brand)"
                            />
                            <span className="truncate">{company.name}</span>
                        </label>
                    ))}
                </div>
            ) : null}
        </div>
    );
}
