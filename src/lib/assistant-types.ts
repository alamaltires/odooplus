import type { PriceChangeRequest } from "@/lib/server/assistant/price-changes-store";

export type LotPrice = { pricelist: string; currency: string; price: number };

/** One lot of a product: its year, stock and the price on each pricelist (prices can differ by lot year). */
export type ProductLot = { lot: string; year: string; stock: number; prices: LotPrice[] };

export type ProductCardItem = {
    productId: number;
    name: string;
    brand: string;
    lots: ProductLot[];
};

export type AssistantCard =
    | { type: "products"; title: string; groups: Array<{ search: string; total: number; items: ProductCardItem[] }> }
    | { type: "stats"; title: string; subtitle: string; name: string; stats: Array<{ label: string; value: string }> }
    | { type: "price_change"; request: PriceChangeRequest };

export type AssistantTurn = { role: "user" | "assistant"; content: string };

export type AssistantReply = { reply: string; spoken: string; cards: AssistantCard[] };
