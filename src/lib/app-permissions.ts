export type AppUserRole = "admin" | "purchase" | "salesperson" | "sales_manager" | "accountant" | "manager" | "store" | "customer_service" | "user";

/**
 * Every sidebar destination the app can grant access to. Shared between the
 * sidebar (`app-shell.tsx`, which attaches icons on top of this) and the
 * per-user permissions modal in Settings, so both stay in sync automatically
 * when a route is added or removed here.
 */
export const APP_DEFINITIONS: Array<{ href: string; label: string }> = [
    { href: "/dashboard", label: "Dashboard" },
    { href: "/my-contacts", label: "My Contacts" },
    { href: "/product-scanner", label: "Aged Stock" },
    { href: "/product-requests", label: "Fast Orders" },
    { href: "/msrp-finder", label: "MSRP Finder" },
    { href: "/purchase-order", label: "Purchase Order" },
    { href: "/po-tracking", label: "PO Tracking" },
    { href: "/products-performance", label: "Products Performance" },
    { href: "/margin-analytics", label: "Margin Analytics" },
    { href: "/salesperson-activity", label: "Salesperson Activity" },
    { href: "/customer-activity", label: "Customer Activity" },
    { href: "/sales-targets", label: "Sales Targets" },
    { href: "/payment-followup", label: "Payment Followup" },
    { href: "/payment-tracking", label: "Payment Tracking" },
    { href: "/car-service", label: "Car Service" },
    { href: "/transit-orders", label: "Transit Orders Costing" },
    { href: "/assistant", label: "Assistant" },
    { href: "/settings", label: "Settings" },
];

/**
 * Pages switched off for everyone, admins included. The code and its data stay in the project so
 * an app can be turned back on by removing it from this list and adding it to `APP_DEFINITIONS`.
 */
export const DISABLED_APP_PREFIXES = ["/orders/pending"];

export const APP_HREFS = APP_DEFINITIONS.map((app) => app.href);

/**
 * The apps a role sees when no per-user override (`enabledApps` on the
 * Firestore user profile) is set. Also used as the starting point for the
 * permissions modal the first time an admin opens it for a user.
 */
export function defaultAppHrefsForRole(role: AppUserRole): string[] {
    switch (role) {
        case "purchase":
            return [
                "/my-contacts",
                "/transit-orders",
                "/purchase-order",
                "/po-tracking",
                "/products-performance",
                "/settings",
                "/product-scanner",
                "/product-requests",
                "/msrp-finder",
            ];
        case "salesperson":
            return ["/my-contacts", "/sales-targets", "/salesperson-activity", "/payment-followup", "/settings", "/product-requests"];
        case "sales_manager":
            return ["/my-contacts", "/sales-targets", "/salesperson-activity", "/customer-activity", "/payment-followup", "/settings", "/product-requests"];
        case "manager":
            // The assistant is admin-only for now (the API refuses everyone else too).
            return APP_HREFS.filter((href) => href !== "/assistant");
        case "accountant":
            return ["/my-contacts", "/payment-followup", "/payment-tracking", "/customer-activity", "/margin-analytics", "/settings", "/product-requests"];
        case "store":
            return ["/my-contacts", "/product-scanner", "/settings", "/product-requests"];
        case "customer_service":
            return ["/my-contacts", "/product-requests", "/payment-followup", "/settings"];
        case "user":
            return ["/my-contacts", "/product-requests", "/settings"];
        case "admin":
        default:
            return [...APP_HREFS];
    }
}
