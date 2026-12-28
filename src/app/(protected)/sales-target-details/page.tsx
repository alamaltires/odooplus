"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronDown, Package, Users } from "lucide-react";
import { getSalesTargetDetails } from "@/lib/client-odoo";
import { OdooSalesTargetBrandProduct, OdooSalesTargetDetailsReport } from "@/types/odoo";
import { useI18n } from "@/lib/i18n/provider";
import { getMonths } from "@/lib/i18n/format";


function formatNumber(value: number) {
    return value.toLocaleString(undefined, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    });
}

function formatCurrency(value: number, currencyCode = "AED") {
    return `${currencyCode} ${formatNumber(value)}`;
}

function formatDateTime(value: string) {
    if (!value) {
        return "-";
    }

    return value.replace("T", " ");
}

type SortDirection = "asc" | "desc";

type ProductSortField = "productName" | "quantitySold" | "orderCount" | "totalSales";

type CustomerSortField = "customerName" | "orderCount" | "totalSales" | "lastSaleDate";

function sortDirectionLabel(direction: SortDirection) {
    return direction === "asc" ? "(asc)" : "(desc)";
}

export default function SalesTargetDetailsPage() {
    const { t, tn } = useI18n();
    const searchParams = useSearchParams();
    const [details, setDetails] = useState<OdooSalesTargetDetailsReport | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [productsSearch, setProductsSearch] = useState("");
    const [customersSearch, setCustomersSearch] = useState("");
    const [productsSort, setProductsSort] = useState<{ field: ProductSortField; direction: SortDirection }>({
        field: "totalSales",
        direction: "desc",
    });
    const [customersSort, setCustomersSort] = useState<{ field: CustomerSortField; direction: SortDirection }>({
        field: "totalSales",
        direction: "desc",
    });
    const [expandedProductCategoryKeys, setExpandedProductCategoryKeys] = useState<Set<string>>(new Set());

    function toggleProductCategory(key: string) {
        setExpandedProductCategoryKeys((previous) => {
            const next = new Set(previous);
            if (next.has(key)) {
                next.delete(key);
            } else {
                next.add(key);
            }
            return next;
        });
    }

    const currencyCode = details?.primaryCurrencyCode || "AED";

    const salespersonId = Number(searchParams.get("salespersonId") ?? 0);
    const year = Number(searchParams.get("year") ?? 0);
    const month = Number(searchParams.get("month") ?? 0);
    const brandId = Number(searchParams.get("brandId") ?? 0);

    const monthLabel = getMonths().find((item) => item.value === month)?.label ?? String(month);

    const filteredSortedProducts = useMemo(() => {
        if (!details) {
            return [];
        }

        const normalizedSearch = productsSearch.trim().toLowerCase();

        const filtered = details.products.filter((product) =>
            product.productName.toLowerCase().includes(normalizedSearch)
        );

        const sorted = [...filtered].sort((a, b) => {
            const directionFactor = productsSort.direction === "asc" ? 1 : -1;

            if (productsSort.field === "productName") {
                return a.productName.localeCompare(b.productName) * directionFactor;
            }

            return (Number(a[productsSort.field]) - Number(b[productsSort.field])) * directionFactor;
        });

        return sorted;
    }, [details, productsSearch, productsSort]);

    const productsByCategory = useMemo(() => {
        const groups = new Map<
            string,
            {
                categoryId: number | null;
                categoryName: string;
                products: OdooSalesTargetBrandProduct[];
                quantitySold: number;
                orderCount: number;
                totalSales: number;
            }
        >();

        for (const product of filteredSortedProducts) {
            const key = product.categoryId !== null ? String(product.categoryId) : "none";
            const group = groups.get(key) ?? {
                categoryId: product.categoryId,
                categoryName: product.categoryName,
                products: [],
                quantitySold: 0,
                orderCount: 0,
                totalSales: 0,
            };
            group.products.push(product);
            group.quantitySold += product.quantitySold;
            group.orderCount += product.orderCount;
            group.totalSales += product.totalSales;
            groups.set(key, group);
        }

        return Array.from(groups.values());
    }, [filteredSortedProducts]);

    const filteredSortedCustomers = useMemo(() => {
        if (!details) {
            return [];
        }

        const normalizedSearch = customersSearch.trim().toLowerCase();

        const filtered = details.servedCustomers.filter((customer) => {
            const haystack = `${customer.customerName} ${customer.email} ${customer.phone} ${customer.city}`.toLowerCase();
            return haystack.includes(normalizedSearch);
        });

        const sorted = [...filtered].sort((a, b) => {
            const directionFactor = customersSort.direction === "asc" ? 1 : -1;

            if (customersSort.field === "customerName") {
                return a.customerName.localeCompare(b.customerName) * directionFactor;
            }

            if (customersSort.field === "lastSaleDate") {
                return a.lastSaleDate.localeCompare(b.lastSaleDate) * directionFactor;
            }

            return (Number(a[customersSort.field]) - Number(b[customersSort.field])) * directionFactor;
        });

        return sorted;
    }, [customersSearch, customersSort, details]);

    const productsTotalSales = useMemo(
        () => filteredSortedProducts.reduce((sum, item) => sum + Number(item.totalSales || 0), 0),
        [filteredSortedProducts]
    );

    const customersTotalSales = useMemo(
        () => filteredSortedCustomers.reduce((sum, item) => sum + Number(item.totalSales || 0), 0),
        [filteredSortedCustomers]
    );

    function toggleProductSort(field: ProductSortField) {
        setProductsSort((previous) => ({
            field,
            direction: previous.field === field && previous.direction === "asc" ? "desc" : "asc",
        }));
    }

    function toggleCustomerSort(field: CustomerSortField) {
        setCustomersSort((previous) => ({
            field,
            direction: previous.field === field && previous.direction === "asc" ? "desc" : "asc",
        }));
    }

    useEffect(() => {
        async function load() {
            if (!salespersonId || !year || !month || !brandId) {
                setError(t("std.err.missingParams"));
                setLoading(false);
                return;
            }

            setLoading(true);
            setError(null);

            try {
                const data = await getSalesTargetDetails({
                    salespersonId,
                    year,
                    month,
                    brandId,
                });
                setDetails(data);
            } catch (loadError) {
                setError(loadError instanceof Error ? loadError.message : t("std.failedToLoadSales"));
            } finally {
                setLoading(false);
            }
        }

        void load();
    }, [brandId, month, salespersonId, year, t]);

    return (
        <section>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h1 className="font-display text-3xl">{t("std.salesTargetDetails")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("std.detailedProductAndCustomer")}
                    </p>
                </div>
                <Link
                    href="/sales-targets"
                    className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-3 py-2 text-sm font-medium text-(--ink) hover:bg-(--chip)"
                >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    {t("std.backToSalesTargets")}
                </Link>
            </div>

            {error ? (
                <div className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
                    {error}
                </div>
            ) : null}

            {loading ? (
                <div className="mt-6 rounded-2xl border border-(--line) bg-white p-5 text-sm text-(--ink-soft)">
                    {t("std.loadingDetails")}
                </div>
            ) : null}

            {details && !loading ? (
                <div className="mt-6 space-y-6">
                    <div className="grid gap-4 md:grid-cols-3">
                        <article className="rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)]">
                            <p className="text-sm text-(--ink-soft)">{t("std.salesperson")}</p>
                            <p className="mt-2 text-xl font-semibold text-(--ink)">{details.salesperson.name}</p>
                            <p className="mt-1 text-sm text-(--ink-soft)">{monthLabel} {year}</p>
                        </article>
                        <article className="rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)]">
                            <p className="text-sm text-(--ink-soft)">{t("std.brand")}</p>
                            <p className="mt-2 text-xl font-semibold text-(--ink)">{details.brandName}</p>
                            <p className="mt-1 text-sm text-(--ink-soft)">{t("rx.salestargetdetailspagets261", { p1: details.brandId })}</p>
                        </article>
                        <article className="rounded-2xl border border-(--line) bg-(--card) p-5 shadow-[0_8px_20px_rgba(8,23,41,0.05)]">
                            <p className="text-sm text-(--ink-soft)">{t("std.brandSales", { currency: currencyCode })}</p>
                            <p className="mt-2 text-xl font-semibold text-(--ink)">{formatCurrency(details.totalBrandSales, currencyCode)}</p>
                            <p className="mt-1 text-sm text-(--ink-soft)">{t("std.productsCustomers", { products: tn("std.nProducts", details.products.length), customers: tn("std.nCustomers", details.servedCustomers.length) })}</p>
                        </article>
                    </div>

                    {details.otherCurrencyTotals.length > 0 ? (
                        <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                            <h2 className="font-display text-2xl">{t("std.salesByCurrency")}</h2>
                            <p className="mt-1 text-sm text-(--ink-soft)">{t("rx.salestargetdetailspagets273", { p1: currencyCode })}</p>
                            <div className="mt-4 overflow-x-auto rounded-xl border border-(--line)">
                                <table className="min-w-full divide-y divide-(--line) text-sm">
                                    <thead className="bg-(--chip) text-(--ink-soft)">
                                        <tr>
                                            <th className="px-4 py-2.5 text-start font-medium">{t("std.currency")}</th>
                                            <th className="px-4 py-2.5 text-end font-medium">{t("std.totalSales")}</th>
                                            <th className="px-4 py-2.5 text-end font-medium">{t("std.orders")}</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-(--line) bg-white">
                                        <tr>
                                            <td className="px-4 py-2.5 font-medium">
                                                {currencyCode}
                                                <span className="ms-2 rounded-full bg-(--chip) px-2 py-0.5 text-xs font-normal text-(--ink-soft)">
                                                    {t("std.targetCurrency")}
                                                </span>
                                            </td>
                                            <td className="px-4 py-2.5 text-end">{formatCurrency(details.totalBrandSales, currencyCode)}</td>
                                            <td className="px-4 py-2.5 text-end text-(--ink-soft)">{details.primaryOrderCount}</td>
                                        </tr>
                                        {details.otherCurrencyTotals.map((total) => (
                                            <tr key={total.currencyCode}>
                                                <td className="px-4 py-2.5 font-medium">{total.currencyCode}</td>
                                                <td className="px-4 py-2.5 text-end">{formatCurrency(total.total, total.currencyCode)}</td>
                                                <td className="px-4 py-2.5 text-end text-(--ink-soft)">{total.orderCount}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    ) : null}

                    <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                        <div className="mb-4 flex items-center gap-2">
                            <Package className="h-5 w-5 text-(--brand)" aria-hidden="true" />
                            <h2 className="font-display text-2xl">{t("std.productsSoldInBrand")}</h2>
                        </div>
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <p className="text-sm text-(--ink-soft)">{t("std.totalSales")}</p>
                                <p className="text-lg font-semibold text-(--ink)">{formatCurrency(productsTotalSales, currencyCode)}</p>
                            </div>
                            <label className="w-full sm:w-auto">
                                <span className="sr-only">{t("std.searchProducts")}</span>
                                <input
                                    type="search"
                                    value={productsSearch}
                                    onChange={(event) => setProductsSearch(event.target.value)}
                                    placeholder={t("std.searchProducts2")}
                                    className="w-full rounded-xl border border-(--line) bg-white px-3 py-2 text-sm sm:w-72"
                                />
                            </label>
                        </div>
                        {details.products.length === 0 ? (
                            <p className="text-sm text-(--ink-soft)">{t("std.noSoldProductsFound")}</p>
                        ) : filteredSortedProducts.length === 0 ? (
                            <p className="text-sm text-(--ink-soft)">{t("std.noProductsMatchYour")}</p>
                        ) : (
                            <div className="max-h-[460px] overflow-auto rounded-xl border border-(--line)">
                                <table className="min-w-full divide-y divide-(--line) text-sm">
                                    <thead className="sticky top-0 bg-(--chip)">
                                        <tr>
                                            <th className="px-4 py-3 text-start font-medium">
                                                <button type="button" onClick={() => toggleProductSort("productName")}>
                                                    {t("std.col.product")} {productsSort.field === "productName" ? sortDirectionLabel(productsSort.direction) : ""}
                                                </button>
                                            </th>
                                            <th className="px-4 py-3 text-end font-medium">
                                                <button type="button" onClick={() => toggleProductSort("quantitySold")}>
                                                    {t("std.col.qtySold")} {productsSort.field === "quantitySold" ? sortDirectionLabel(productsSort.direction) : ""}
                                                </button>
                                            </th>
                                            <th className="px-4 py-3 text-end font-medium">
                                                <button type="button" onClick={() => toggleProductSort("orderCount")}>
                                                    {t("std.col.orders")} {productsSort.field === "orderCount" ? sortDirectionLabel(productsSort.direction) : ""}
                                                </button>
                                            </th>
                                            <th className="px-4 py-3 text-end font-medium">
                                                <button type="button" onClick={() => toggleProductSort("totalSales")}>
                                                    {t("std.col.totalSales")} {productsSort.field === "totalSales" ? sortDirectionLabel(productsSort.direction) : ""}
                                                </button>
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-(--line) bg-white">
                                        {productsByCategory.map((group) => {
                                            const key = group.categoryId !== null ? String(group.categoryId) : "none";
                                            const isExpanded = expandedProductCategoryKeys.has(key);
                                            return (
                                                <Fragment key={key}>
                                                    <tr className="bg-(--chip)">
                                                        <td className="px-4 py-3 font-medium">
                                                            <button
                                                                type="button"
                                                                onClick={() => toggleProductCategory(key)}
                                                                className="flex items-center gap-1.5 text-start hover:text-(--brand)"
                                                            >
                                                                <ChevronDown
                                                                    className={`h-3.5 w-3.5 shrink-0 transition ${isExpanded ? "" : "-rotate-90"}`}
                                                                    aria-hidden="true"
                                                                />
                                                                {group.categoryName}
                                                                <span className="font-normal text-(--ink-soft)">
                                                                    ({group.products.length})
                                                                </span>
                                                            </button>
                                                        </td>
                                                        <td className="px-4 py-3 text-end font-medium">{formatNumber(group.quantitySold)}</td>
                                                        <td className="px-4 py-3 text-end font-medium">{group.orderCount}</td>
                                                        <td className="px-4 py-3 text-end font-medium">
                                                            {formatCurrency(group.totalSales, currencyCode)}
                                                        </td>
                                                    </tr>
                                                    {isExpanded
                                                        ? group.products.map((product) => (
                                                            <tr key={product.productId}>
                                                                <td className="py-3 ps-10 pe-4">{product.productName}</td>
                                                                <td className="px-4 py-3 text-end">{formatNumber(product.quantitySold)}</td>
                                                                <td className="px-4 py-3 text-end">{product.orderCount}</td>
                                                                <td className="px-4 py-3 text-end">
                                                                    {formatCurrency(product.totalSales, currencyCode)}
                                                                </td>
                                                            </tr>
                                                        ))
                                                        : null}
                                                </Fragment>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    <div className="rounded-2xl border border-(--line) bg-(--card) p-5">
                        <div className="mb-4 flex items-center gap-2">
                            <Users className="h-5 w-5 text-(--brand)" aria-hidden="true" />
                            <h2 className="font-display text-2xl">{t("std.servedCustomers")}</h2>
                        </div>
                        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                            <div>
                                <p className="text-sm text-(--ink-soft)">{t("std.totalSales")}</p>
                                <p className="text-lg font-semibold text-(--ink)">{formatCurrency(customersTotalSales, currencyCode)}</p>
                            </div>
                            <label className="w-full sm:w-auto">
                                <span className="sr-only">{t("std.searchCustomers")}</span>
                                <input
                                    type="search"
                                    value={customersSearch}
                                    onChange={(event) => setCustomersSearch(event.target.value)}
                                    placeholder={t("std.searchCustomers2")}
                                    className="w-full rounded-xl border border-(--line) bg-white px-3 py-2 text-sm sm:w-72"
                                />
                            </label>
                        </div>
                        {details.servedCustomers.length === 0 ? (
                            <p className="text-sm text-(--ink-soft)">{t("std.noServedCustomersFound")}</p>
                        ) : filteredSortedCustomers.length === 0 ? (
                            <p className="text-sm text-(--ink-soft)">{t("std.noCustomersMatchYour")}</p>
                        ) : (
                            <div className="max-h-[460px] overflow-auto rounded-xl border border-(--line)">
                                <table className="min-w-full divide-y divide-(--line) text-sm">
                                    <thead className="sticky top-0 bg-(--chip)">
                                        <tr>
                                            <th className="px-4 py-3 text-start font-medium">
                                                <button type="button" onClick={() => toggleCustomerSort("customerName")}>
                                                    {t("std.col.customer")} {customersSort.field === "customerName" ? sortDirectionLabel(customersSort.direction) : ""}
                                                </button>
                                            </th>
                                            <th className="px-4 py-3 text-start font-medium">{t("std.contact")}</th>
                                            <th className="px-4 py-3 text-end font-medium">
                                                <button type="button" onClick={() => toggleCustomerSort("orderCount")}>
                                                    {t("std.col.orders")} {customersSort.field === "orderCount" ? sortDirectionLabel(customersSort.direction) : ""}
                                                </button>
                                            </th>
                                            <th className="px-4 py-3 text-end font-medium">
                                                <button type="button" onClick={() => toggleCustomerSort("totalSales")}>
                                                    {t("std.col.totalSales")} {customersSort.field === "totalSales" ? sortDirectionLabel(customersSort.direction) : ""}
                                                </button>
                                            </th>
                                            <th className="px-4 py-3 text-start font-medium">
                                                <button type="button" onClick={() => toggleCustomerSort("lastSaleDate")}>
                                                    {t("std.col.lastSale")} {customersSort.field === "lastSaleDate" ? sortDirectionLabel(customersSort.direction) : ""}
                                                </button>
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-(--line) bg-white">
                                        {filteredSortedCustomers.map((customer) => (
                                            <tr key={customer.customerId}>
                                                <td className="px-4 py-3">{customer.customerName}</td>
                                                <td className="px-4 py-3 text-(--ink-soft)">
                                                    <div>{customer.email || "-"}</div>
                                                    <div>{customer.phone || "-"}</div>
                                                    <div>{customer.city || "-"}</div>
                                                </td>
                                                <td className="px-4 py-3 text-end">{customer.orderCount}</td>
                                                <td className="px-4 py-3 text-end">{formatCurrency(customer.totalSales, currencyCode)}</td>
                                                <td className="px-4 py-3">{formatDateTime(customer.lastSaleDate)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </div>
            ) : null}
        </section>
    );
}
