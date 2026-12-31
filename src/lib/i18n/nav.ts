import type { MessageKey } from "@/lib/i18n/messages/en";

/** Message key for each sidebar destination in `APP_DEFINITIONS` (the English label there stays a stable identifier). */
export const NAV_LABEL_KEYS: Record<string, MessageKey> = {
    "/dashboard": "nav.dashboard",
    "/my-contacts": "nav.myContacts",
    "/product-scanner": "nav.agedStock",
    "/product-requests": "nav.fastOrders",
    "/msrp-finder": "nav.msrpFinder",
    "/purchase-order": "nav.purchaseOrder",
    "/po-tracking": "nav.poTracking",
    "/products-performance": "nav.productsPerformance",
    "/margin-analytics": "nav.marginAnalytics",
    "/salesperson-activity": "nav.salespersonActivity",
    "/customer-activity": "nav.customerActivity",
    "/sales-targets": "nav.salesTargets",
    "/payment-followup": "nav.paymentFollowup",
    "/payment-tracking": "nav.paymentTracking",
    "/car-service": "nav.carService",
    "/transit-orders": "nav.transitOrders",
    "/assistant": "nav.assistant",
    "/settings": "nav.settings",
};
