import { getAuth } from "firebase/auth";
import type { CarServiceConfig, JobCheck, JobOrder, JobOrderInput, JobPhoto, JobStatus } from "@/lib/car-service-types";
import { tg } from "@/lib/i18n/provider";

async function call<T>(path: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = "GET", body?: unknown): Promise<T> {
    const user = getAuth().currentUser;
    if (!user) throw new Error(tg("err.notAuthenticated"));
    const response = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await user.getIdToken()}` },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await response.json()) as T & { error?: string };
    if (!response.ok || data.error) throw new Error(data.error ?? tg("err.requestFailed"));
    return data;
}

type ConfigResult = { config: CarServiceConfig; canEdit: boolean };
let configCache: { at: number; promise: Promise<ConfigResult> } | null = null;

/** The config is shared by every Car Service screen, so it is fetched once a minute at most (and again after a save). */
export function getCarServiceConfig(): Promise<ConfigResult> {
    if (configCache && Date.now() - configCache.at < 60_000) return configCache.promise;
    const promise = call<ConfigResult>("/api/car-service/config");
    configCache = { at: Date.now(), promise };
    promise.catch(() => {
        if (configCache?.promise === promise) configCache = null;
    });
    return promise;
}
export const saveCarServiceConfig = async (config: CarServiceConfig) => {
    const result = await call<{ config: CarServiceConfig }>("/api/car-service/config", "PUT", { config });
    configCache = null;
    return result;
};
export const createJobOrder = (order: JobOrderInput) => call<{ order: JobOrder }>("/api/car-service/orders", "POST", { order });
export const listJobOrders = (params: { q?: string; status?: string } = {}) =>
    call<{ orders: JobOrder[] }>(`/api/car-service/orders?${new URLSearchParams(Object.entries(params).filter(([, v]) => v) as Array<[string, string]>).toString()}`);
export const getJobOrder = (id: string) => call<{ order: JobOrder }>(`/api/car-service/orders/${id}`);
export const updateJobOrder = (id: string, patch: { status?: JobStatus; postChecks?: JobCheck[]; odooCustomerId?: number | null; odooCustomerName?: string }) =>
    call<{ order: JobOrder }>(`/api/car-service/orders/${id}`, "PATCH", patch);
export const convertJobOrder = (id: string, invoicingType?: "cash" | "credit") =>
    call<{ order: JobOrder; warnings: string[] }>(`/api/car-service/orders/${id}/convert`, "POST", { invoicingType });
export const lookupPreviousJob = (q: string) =>
    call<{ match: { customer: JobOrder["customer"]; vehicle: JobOrder["vehicle"] } | null }>(`/api/car-service/lookup?q=${encodeURIComponent(q)}`);
export const editJobOrder = (id: string, order: JobOrderInput) => call<{ order: JobOrder }>(`/api/car-service/orders/${id}`, "PUT", { order });
export const listJobPhotos = (id: string) => call<{ photos: JobPhoto[] }>(`/api/car-service/orders/${id}/photos`);
export const addJobPhoto = (id: string, dataUrl: string) => call<{ photo: JobPhoto }>(`/api/car-service/orders/${id}/photos`, "POST", { dataUrl });
export const deleteJobPhoto = (id: string, photoId: string) => call<{ ok: true }>(`/api/car-service/orders/${id}/photos/${photoId}`, "DELETE");
export const getRetailPrices = (productIds: number[]) =>
    call<{ pricelistId: number | null; pricelistName: string; currency: string; prices: Record<string, number> }>("/api/car-service/prices", "POST", { productIds });
export const listCompanyPricelists = () => call<{ pricelists: Array<{ id: number; name: string; currency: string }> }>("/api/car-service/pricelists");
export type OdooCustomerMatch = { id: number; name: string; phone: string; matchedBy: "phone" | "name" };
export const findOdooCustomers = (phone: string, name: string) => call<{ matches: OdooCustomerMatch[] }>("/api/car-service/odoo-customers", "POST", { action: "match", phone, name });
export const createOdooCustomer = (name: string, phone: string) => call<{ customer: { id: number; name: string } }>("/api/car-service/odoo-customers", "POST", { action: "create", name, phone });
