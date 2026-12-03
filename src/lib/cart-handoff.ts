import type { QuotationForCart } from "@/lib/client-odoo";

/** An existing quotation turned into cart contents; the Fast Order page picks it up and opens it in the cart. */
export const CART_HANDOFF_KEY = "odoopp:cartHandoff";
export const CART_HANDOFF_EVENT = "odoopp:cart-handoff";

export type CartHandoff = {
    customerId: string;
    customerName: string;
    invoicingType: "" | "cash" | "credit";
    editOrderId: number;
    editOrderName: string;
    lines: Array<{
        quantId: number;
        orderLineId: number;
        productId: number;
        productName: string;
        lotName: string;
        location: string;
        companyId: number | null;
        companyName: string;
        availableQty: number;
        retailPrice: number | null;
        qty: number;
    }>;
};

export function quotationToHandoff(quotation: QuotationForCart): CartHandoff {
    return {
        customerId: String(quotation.customerId),
        customerName: quotation.customerName,
        invoicingType: quotation.invoicingType,
        editOrderId: quotation.orderId,
        editOrderName: quotation.orderName,
        lines: quotation.lines.map((line) => ({
            // Lines already on the order have no stock row; a negative id keeps them apart from stock rows.
            quantId: -line.lineId,
            orderLineId: line.lineId,
            productId: line.productId,
            productName: line.productName,
            lotName: line.lotName,
            location: "",
            companyId: quotation.companyId,
            companyName: quotation.companyName,
            availableQty: line.quantity,
            retailPrice: line.priceUnit,
            qty: line.quantity,
        })),
    };
}

/** Stores the quotation for the Fast Order page and tells an already-open one to take it. */
export function handOffToCart(quotation: QuotationForCart) {
    window.localStorage.setItem(CART_HANDOFF_KEY, JSON.stringify(quotationToHandoff(quotation)));
    window.dispatchEvent(new Event(CART_HANDOFF_EVENT));
}
