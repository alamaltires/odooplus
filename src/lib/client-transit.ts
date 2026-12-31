import { getAuth } from "firebase/auth";
import { getSelectedCompanyIds } from "@/lib/company-filter";
import type { TransitConfig, TransitOrder, TransitOrderInput } from "@/lib/transit-costing";
import { tg } from "@/lib/i18n/provider";

async function call<T>(path: string, method: "GET" | "POST" | "PUT" | "DELETE" = "GET", body?: unknown): Promise<T> {
    const user = getAuth().currentUser;
    if (!user) throw new Error(tg("err.notAuthenticated"));
    const headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` };
    const companies = getSelectedCompanyIds();
    const payload = body !== undefined && companies.length > 0 && path.endsWith("/odoo") ? { ...(body as Record<string, unknown>), companyIds: companies } : body;
    const response = await fetch(path, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
    const data = (await response.json()) as T & { error?: string };
    if (!response.ok || data.error) throw new Error(data.error ?? tg("err.requestFailed"));
    return data;
}

export type TransitPoOption = { id: number; name: string; vendorName: string; dateOrder: string; receiveDate: string };
export type TransitImportedPo = {
    id: number;
    name: string;
    vendorName: string;
    currency: string;
    lines: Array<{ productId: number | null; name: string; qty: number; unitCost: number; cbm: number; weightKg: number }>;
};
export type TransitProduct = { productId: number; name: string; cbm: number; weightKg: number; unitCost: number };

let configCache: { at: number; promise: Promise<{ config: TransitConfig; canEdit: boolean }> } | null = null;

export function getTransitConfig() {
    if (configCache && Date.now() - configCache.at < 60_000) return configCache.promise;
    const promise = call<{ config: TransitConfig; canEdit: boolean }>("/api/transit-orders/config");
    configCache = { at: Date.now(), promise };
    promise.catch(() => {
        if (configCache?.promise === promise) configCache = null;
    });
    return promise;
}
export const saveTransitConfig = async (config: TransitConfig) => {
    const result = await call<{ config: TransitConfig }>("/api/transit-orders/config", "PUT", { config });
    configCache = null;
    return result;
};
export const listTransitOrders = () => call<{ orders: TransitOrder[] }>("/api/transit-orders");
export const getTransitOrder = (id: string) => call<{ order: TransitOrder }>(`/api/transit-orders/${id}`);
export const createTransitOrder = (order: TransitOrderInput) => call<{ order: TransitOrder }>("/api/transit-orders", "POST", { order });
export const updateTransitOrder = (id: string, order: TransitOrderInput) => call<{ order: TransitOrder }>(`/api/transit-orders/${id}`, "PUT", { order });
export const deleteTransitOrder = (id: string) => call<{ ok: true }>(`/api/transit-orders/${id}`, "DELETE");
export const searchTransitPurchaseOrders = (query: string) => call<{ purchaseOrders: TransitPoOption[] }>("/api/transit-orders/odoo", "POST", { action: "po-search", query });
export const importTransitPurchaseOrder = (purchaseOrderId: number) => call<{ purchaseOrder: TransitImportedPo }>("/api/transit-orders/odoo", "POST", { action: "po-import", purchaseOrderId });
export const searchTransitProducts = (query: string) => call<{ products: TransitProduct[] }>("/api/transit-orders/odoo", "POST", { action: "products", query });
