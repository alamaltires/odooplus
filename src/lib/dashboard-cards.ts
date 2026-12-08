import { defaultAppHrefsForRole, type AppUserRole } from "@/lib/app-permissions";

export type DashboardCardId = "today" | "sales" | "receivables" | "pending" | "stock" | "topProducts" | "topBrands";

/** `hrefs`: the card shows when the user can open at least one of these apps (empty = everyone). */
export const DASHBOARD_CARDS: Array<{ id: DashboardCardId; title: string; hrefs: string[]; link?: string }> = [
    { id: "today", title: "Today", hrefs: [], link: "/orders/pending" },
    { id: "receivables", title: "Overdue receivables", hrefs: ["/payment-followup"], link: "/payment-followup" },
    { id: "sales", title: "Sales this month", hrefs: ["/sales-targets", "/salesperson-activity", "/customer-activity", "/margin-analytics"], link: "/salesperson-activity" },
    { id: "pending", title: "Pending orders", hrefs: ["/orders/pending"], link: "/orders/pending" },
    { id: "stock", title: "Stock on hand", hrefs: ["/products-performance", "/purchase-order", "/orders/pending", "/product-scanner"], link: "/product-scanner" },
    { id: "topProducts", title: "Most sold products", hrefs: ["/products-performance", "/sales-targets", "/salesperson-activity", "/margin-analytics"], link: "/products-performance" },
    { id: "topBrands", title: "Most sold brands", hrefs: ["/products-performance", "/sales-targets", "/salesperson-activity", "/margin-analytics"], link: "/products-performance" },
];

export function visibleDashboardCards(role: AppUserRole, enabledApps: string[] | null) {
    const apps = new Set(enabledApps ?? defaultAppHrefsForRole(role));
    return DASHBOARD_CARDS.filter((card) => card.hrefs.length === 0 || card.hrefs.some((href) => apps.has(href)));
}

/** Per-company slice of a figure, so a multi-company total can be read company by company. */
type ByCompany<T> = Array<{ id: number; name: string } & T>;

export type DashboardCardData = {
    today: { pending: number; confirmed: number; invoices: number; prev?: { pending: number; confirmed: number; invoices: number } };
    sales: { mtd: number; prevSamePeriod: number; prevMonthTotal: number; invoices: number; month: string; daysInMonth: number; thisMonth: number[]; lastMonth: number[]; currency?: string; asOf?: string; companies?: ByCompany<{ mtd: number }> };
    receivables: {
        overdue: number;
        overdueInvoices: number;
        overdueCustomers?: number;
        /** Everything still owed, due or not (net of credits). */
        open: number;
        notDue?: number;
        buckets?: { d1_30: number; d31_60: number; d61_90: number; d91_120: number; older: number };
        currency?: string;
        asOf?: string;
        companies?: ByCompany<{ open: number; overdue: number }>;
    };
    pending: { count: number; total: number; currency?: string; companies?: ByCompany<{ count: number; total: number }> };
    stock: { total: number; reserved: number; warehouses: Array<{ name: string; units: number; reserved: number }>; companies?: ByCompany<{ units: number; reserved: number }> };
    topProducts: { rows: Array<{ name: string; quantity: number; amount: number }>; currency?: string };
    topBrands: { rows: Array<{ name: string; quantity: number; amount: number }>; currency?: string };
};
