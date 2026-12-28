"use client";

import { useAuth } from "@/lib/auth-context";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
    AlertCircle,
    Building2,
    CheckCircle2,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Container,
    Download,
    FileText,
    List,
    Map as MapIcon,
    MapPin,
    Package,
    Mail,
    RefreshCw,
    Search,
    Ship,
    Truck,
} from "lucide-react";
import {
    geocodePorts,
    exportPoTrackingExcel,
    getPoBrands,
    getPoBills,
    getPoDetails,
    type PoDetails,
    type PoBillStatus,
    getPoTrackingOrders,
    getSeaRoutes,
    getSavedShipmentTracking,
    saveTelexRelease,
    checkPoTrackingPassword,
    getTrackingCarriers,
    trackShipmentByBl,
    type TrackingCarrier,
    type PoTrackingContainer,
    type PoTrackingOrder,
    type ShipmentEvent,
    type ShipmentTracking,
} from "@/lib/client-odoo";
import type { MapShipment } from "@/components/shipment-map";
import { lookupPort, positionBySchedule, type LatLng } from "@/lib/shipment-route";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { fmtDate, fmtNumber } from "@/lib/i18n/format";

function MapLoading() {
    const { t } = useI18n();
    return <p className="mt-6 text-sm text-(--ink-soft)">{t("potr.loadingMap")}</p>;
}

// Leaflet touches `window`, so the map is only ever loaded in the browser.
const ShipmentMap = dynamic(() => import("@/components/shipment-map").then((module) => module.ShipmentMap), {
    ssr: false,
    loading: () => <MapLoading />,
});

type BlGroup = {
    blNumber: string;
    orders: PoTrackingOrder[];
    containers: Array<PoTrackingContainer & { orderName: string }>;
    totalQty: number;
    /** Units written next to this B/L's containers in Odoo (exact), 0 when not given. */
    declaredQty: number;
};

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;
type PluralTranslate = (base: Parameters<ReturnType<typeof useI18n>["tn"]>[0], count: number, params?: Record<string, string | number>) => string;

type Stage = "waiting" | "departed" | "arrived" | "delivered";
type FilterKey = "all" | "transit" | "arrived" | "released" | "untracked";
type ShipmentSort = "smart" | "port-first" | "arrival-asc" | "arrival-desc" | "units-desc" | "units-asc" | "order-desc" | "order-asc" | "vendor";

const SHIPMENT_SORTS: Array<{ key: ShipmentSort; label: MessageKey }> = [
    { key: "smart", label: "potr.sort.smart" },
    { key: "port-first", label: "potr.sort.port-first" },
    { key: "arrival-asc", label: "potr.sort.arrival-asc" },
    { key: "arrival-desc", label: "potr.sort.arrival-desc" },
    { key: "units-desc", label: "potr.sort.units-desc" },
    { key: "units-asc", label: "potr.sort.units-asc" },
    { key: "order-desc", label: "potr.sort.order-desc" },
    { key: "order-asc", label: "potr.sort.order-asc" },
    { key: "vendor", label: "potr.sort.vendor" },
];

const STAGES: Array<{ key: Stage; label: MessageKey }> = [
    { key: "waiting", label: "potr.stage.waiting" },
    { key: "departed", label: "potr.stage.departed" },
    { key: "arrived", label: "potr.stage.arrived" },
    { key: "delivered", label: "potr.stage.delivered" },
];

const DAY = 86_400_000;
const PAGE_SIZE = 20;

/** B/Ls from the same shipping line share their first characters (e.g. 177GAT…). */
function seriesOf(blNumber: string) {
    return blNumber.length >= 8 ? blNumber.slice(0, 6).toUpperCase() : "";
}

/** The carrier already used for another B/L in the same series, if any. */
function carrierFromSeries(blNumber: string, carrierByBl: Record<string, string>) {
    const series = seriesOf(blNumber);
    if (!series) return undefined;
    const sibling = Object.keys(carrierByBl).find((other) => other !== blNumber && seriesOf(other) === series);
    return sibling ? carrierByBl[sibling] : undefined;
}

function toDate(value: string | undefined | null) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value: string | undefined | null, withTime = false) {
    const date = toDate(value);
    if (!date) return "—";
    return fmtDate(date, {
        day: "numeric",
        month: "short",
        ...(withTime ? { hour: "2-digit", minute: "2-digit" } : { year: "numeric" }),
    });
}

function timeAgo(iso: string | undefined | null, t: Translate) {
    const date = toDate(iso);
    if (!date) return "";
    const minutes = Math.round((Date.now() - date.getTime()) / 60000);
    if (minutes < 1) return t("potr.ago.justNow");
    if (minutes < 60) return t("potr.ago.min", { count: fmtNumber(minutes) });
    const hours = Math.round(minutes / 60);
    if (hours < 24) return t("potr.ago.hour", { count: fmtNumber(hours) });
    return t("potr.ago.day", { count: fmtNumber(Math.round(hours / 24)) });
}

/** The carrier's wording is clipped in places ("Unloaded from at Port…"); tidy it up. */
function plainEvent(description: string) {
    return description
        .replace(/\s+from at\s+/i, " at ")
        .replace(/\s+on at\s+/i, " at ")
        .replace(/\(or Port Shuttle\)/i, "")
        .replace(/\s{2,}/g, " ")
        .trim();
}

/**
 * The containers to show for a B/L. Odoo's notes sometimes hold only the B/L (one
 * "(not listed)" placeholder) while the carrier's live tracking knows every container —
 * so containers the carrier reports are added, and the placeholder dropped once any are known.
 */
function containersFor(group: BlGroup, tracking: ShipmentTracking | undefined) {
    const listed = group.containers.filter((container) => container.containerNo);
    const known = new Set(listed.map((container) => container.containerNo.toUpperCase()));
    const orderName = group.orders[0]?.name ?? "";
    const fromTracking = (tracking?.containers ?? [])
        .map((container) => container.number.toUpperCase())
        .filter((number) => number && !known.has(number))
        .map((number) => ({ containerNo: number, sealNo: "", orderName }));
    const merged = [...listed, ...fromTracking];
    return merged.length > 0 ? merged : group.containers;
}

function allEvents(tracking: ShipmentTracking) {
    return tracking.containers.flatMap((container) => container.events);
}

function stageOf(tracking: ShipmentTracking | undefined): Stage {
    if (!tracking) return "waiting";
    const status = tracking.status.toUpperCase();
    const actual = allEvents(tracking).filter((event) => event.isActual);
    const has = (pattern: RegExp) => actual.some((event) => pattern.test(event.description));

    if (status.includes("DELIVER") || has(/Empty Container Returned|Delivery to Consignee/i)) return "delivered";
    if (has(/Arrival at Port of Discharg|Unloaded.*Discharg/i)) return "arrived";
    // Carriers word the arrival in many ways ("Import Discharged from Vessel", "Vessel arrival at final POD", …):
    // anything that really happened at the destination port after the vessel got there counts.
    const port = (tracking.destination?.name ?? "").trim().toLowerCase().split(",")[0].trim();
    if (
        port &&
        actual.some(
            (event) =>
                event.location.trim().toLowerCase().split(",")[0].trim() === port &&
                !/^empty/i.test(event.description.trim()) &&
                /arriv|discharg|berth|unload|gate.?out|withdrawn|positioning|truck|consignee/i.test(event.description)
        )
    ) {
        return "arrived";
    }
    const departure = toDate(tracking.origin?.departure);
    if (has(/Departure from Port of Loading|Loaded on/i) || (departure && departure.getTime() <= Date.now())) {
        return "departed";
    }
    return "waiting";
}

/**
 * Where the cargo ended up when that is beyond the port of discharge. Uses the
 * carrier's delivery place when it was saved, and otherwise the place of the
 * consignee-delivery / empty-return events (e.g. unloaded at Khor al Fakkan, but
 * the empty container came back at Jebel Ali).
 */
function finalDestinationOf(tracking: ShipmentTracking | undefined): string {
    if (!tracking) return "";
    const place = (name: string) => name.trim().toLowerCase().split(",")[0].trim();
    const port = place(tracking.destination?.name ?? "");
    const differs = (name: string) => Boolean(name.trim()) && place(name) !== port;

    if (tracking.finalDestination?.name && differs(tracking.finalDestination.name)) {
        return tracking.finalDestination.name;
    }
    const delivered = allEvents(tracking)
        .filter((event) => event.isActual && event.location && toDate(event.datetime) && /Delivery to Consignee|Empty Container Return|Container Returned|\bDelivered\b/i.test(event.description))
        .sort((a, b) => b.datetime.localeCompare(a.datetime));
    const hit = delivered.find((event) => differs(event.location));
    return hit ? hit.location : "";
}

function latestActualEvent(tracking: ShipmentTracking | undefined): ShipmentEvent | null {
    if (!tracking) return null;
    const actual = allEvents(tracking).filter((event) => event.isActual && toDate(event.datetime));
    actual.sort((a, b) => b.datetime.localeCompare(a.datetime));
    return actual[0] ?? null;
}

/** `stopName` is set when the date is the last known stop's arrival, not the final destination's. */
type Eta = { date: Date | null; days: number | null; fromOdoo: boolean; stopName?: string };

function etaOf(group: BlGroup, tracking: ShipmentTracking | undefined): Eta {
    const fromCarrier = toDate(tracking?.destination?.arrival);
    // Some carriers publish no final port yet; their last announced stop is then a better guess than the PO date.
    const lastStop = fromCarrier
        ? undefined
        : [...(tracking?.transshipments ?? [])].reverse().find((stop) => toDate(stop.arrival));
    const fromStop = lastStop ? toDate(lastStop.arrival) : null;
    const date = fromCarrier ?? fromStop ?? toDate(group.orders[0]?.expectedArrival);
    const days = date ? Math.ceil((date.getTime() - Date.now()) / DAY) : null;
    return { date, days, fromOdoo: !fromCarrier && !fromStop, stopName: !fromCarrier && fromStop ? lastStop?.name : undefined };
}

function etaChip(days: number | null, stage: Stage, t: Translate, tn: PluralTranslate) {
    if (stage === "delivered") return { text: t("potr.eta.delivered"), className: "bg-emerald-100 text-emerald-800" };
    if (stage === "arrived") return { text: t("potr.eta.atPort"), className: "bg-emerald-100 text-emerald-800" };
    if (days === null) return { text: t("potr.eta.none"), className: "bg-(--chip) text-(--ink-soft)" };
    if (days < 0) return { text: tn("potr.eta.late", Math.abs(days)), className: "bg-red-100 text-red-700" };
    if (days === 0) return { text: t("potr.eta.today"), className: "bg-amber-100 text-amber-800" };
    if (days <= 7) return { text: tn("potr.eta.in", days), className: "bg-amber-100 text-amber-800" };
    return { text: tn("potr.eta.in", days), className: "bg-sky-100 text-sky-800" };
}

/** A received PO delivered straight to the customer (Odoo "Deliver to" = Dropship) keeps its Update button. */
function isDropshipGroup(group: { orders: Array<{ deliverTo?: string | null }> }) {
    return group.orders.some((order) => /drop\s*-?\s*ship/i.test(order.deliverTo ?? ""));
}

export default function PoTrackingPage() {
    const { t, tn } = useI18n();
    const { role } = useAuth();
    // Prices in the PO modal are for purchasing and admins only.
    const canSeePrices = role === "purchase" || role === "admin";
    // Vendor names are removed server-side for everyone else; this only tidies the screen.
    const canSeeVendor = canSeePrices;
    const [orders, setOrders] = useState<PoTrackingOrder[]>([]);
    const [ordersLoading, setOrdersLoading] = useState(true);
    const [ordersError, setOrdersError] = useState<string | null>(null);

    const [tracked, setTracked] = useState<Record<string, ShipmentTracking>>({});
    // Shipping line remembered per B/L, and the list to choose it from.
    const [carrierByBl, setCarrierByBl] = useState<Record<string, string>>({});
    const [carriers, setCarriers] = useState<TrackingCarrier[]>([]);
    // Telex Release date (YYYY-MM-DD) per B/L, and the B/L whose date is being edited.
    const [telexByBl, setTelexByBl] = useState<Record<string, string>>({});
    const [telexModal, setTelexModal] = useState<{ blNumber: string; value: string; saving: boolean; error: string | null } | null>(null);
    const [trackingErrors, setTrackingErrors] = useState<Record<string, string>>({});
    const [updating, setUpdating] = useState<Set<string>>(new Set());
    const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
    const [confirmBulk, setConfirmBulk] = useState(false);
    // Updating can be protected by an admin-set password: kept in memory for this visit only.
    const passwordRef = useRef<string | undefined>(undefined);
    // Whether updating is protected; loaded on arrival so the prompt can open instantly (null = not known yet).
    const protectedRef = useRef<boolean | null>(null);
    const passwordResolver = useRef<((value: string | null) => void) | null>(null);
    const [passwordPrompt, setPasswordPrompt] = useState<{ error: string | null; checking: boolean } | null>(null);
    const [passwordInput, setPasswordInput] = useState("");
    const [poModal, setPoModal] = useState<{ id: number; name: string; loading: boolean; error: string | null; data: PoDetails | null } | null>(null);

    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState<FilterKey>("transit");
    const [view, setView] = useState<"list" | "map">("list");
    const [page, setPage] = useState(1);
    // Tyre brands per PO, fetched only for the shipments on the visible page (or when exporting).
    const [brandsByOrder, setBrandsByOrder] = useState<Record<number, string[]>>({});
    // Vendor-bill payment status per PO, fetched only for arrived shipments on screen.
    const [billsByOrder, setBillsByOrder] = useState<Record<number, PoBillStatus>>({});
    const [scrollTarget, setScrollTarget] = useState<string | null>(null);
    const [exporting, setExporting] = useState(false);
    const [exportError, setExportError] = useState<string | null>(null);
    // Sea routes by route key; "failed" keys fall back to a rough lane so they're not retried.
    const [seaRouteError, setSeaRouteError] = useState<string | null>(null);
    const [seaPaths, setSeaPaths] = useState<Record<string, LatLng[][] | null>>({});
    // Port coordinates for names the built-in list doesn't know (geocoded once on the server, then remembered).
    const [portPoints, setPortPoints] = useState<Record<string, LatLng | null>>({});
    const geocodingRef = useRef(false);
    useEffect(() => {
        checkPoTrackingPassword()
            .then((status) => {
                protectedRef.current = status.protected;
            })
            .catch(() => undefined);
    }, []);
    // Map side panel: shipments the user hid from the map (none hidden = all shown).
    const [hiddenBls, setHiddenBls] = useState<Set<string>>(new Set());
    const [mapListSearch, setMapListSearch] = useState("");
    const [mapFocus, setMapFocus] = useState<{ blNumber: string; n: number } | null>(null);
    const [shipmentSort, setShipmentSort] = useState<ShipmentSort>("smart");
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const [highlighted, setHighlighted] = useState<string | null>(null);
    // The shipment whose tracking result is shown in the panel at the top.
    const [resultBl, setResultBl] = useState<string | null>(null);
    const revealResult = useCallback((blNumber: string) => setResultBl(blNumber), []);

    // Both reads are free: the PO list comes from Odoo, the last tracking
    // results from our own database. Qubictron is only called on a button press.
    useEffect(() => {
        getSavedShipmentTracking()
            .then((data) => {
                setTracked(data.tracked);
                setCarrierByBl(data.carriers ?? {});
                setTelexByBl(data.telex ?? {});
            })
            .catch(() => undefined);
    }, []);

    // Only needed when a B/L's shipping line can't be detected; loaded once and cached on the server.
    const ensureCarriers = useCallback(() => {
        if (carriers.length > 0) return;
        getTrackingCarriers()
            .then((data) => setCarriers(data.carriers))
            .catch(() => undefined);
    }, [carriers.length]);

    const loadOrders = useCallback(async () => {
        setOrdersLoading(true);
        setOrdersError(null);
        try {
            const data = await getPoTrackingOrders({ includeReceived: true });
            setOrders(data.orders);
        } catch (error) {
            setOrdersError(error instanceof Error ? error.message : t("potr.failedToLoadPurchase"));
        } finally {
            setOrdersLoading(false);
        }
    }, [t]);

    useEffect(() => {
        void loadOrders();
    }, [loadOrders]);

    const groups = useMemo(() => {
        const byBl = new Map<string, BlGroup>();

        for (const order of orders) {
            // The container text doesn't say how many units sit in each container, so the PO's
            // total is shared out per B/L (all of it when the PO has a single B/L).
            const blCount = new Set(order.containers.map((container) => container.blNumber)).size;
            for (const container of order.containers) {
                const group = byBl.get(container.blNumber) ?? { blNumber: container.blNumber, orders: [], containers: [], totalQty: 0, declaredQty: 0 };
                if (!group.orders.some((existing) => existing.id === order.id)) {
                    group.orders.push(order);
                    group.totalQty += order.totalQty / blCount;
                }
                // Units typed on the container line are exact for that B/L.
                if (container.quantity > 0) {
                    group.declaredQty += container.quantity;
                }
                group.containers.push({ ...container, orderName: order.name });
                byBl.set(container.blNumber, group);
            }
        }
        return Array.from(byBl.values()).map((group) => (group.declaredQty > 0 ? { ...group, totalQty: group.declaredQty } : group));
    }, [orders]);

    const enriched = useMemo(
        () =>
            groups.map((group) => {
                const tracking = tracked[group.blNumber];
                // Fully received in Odoo means it has arrived, whether or not it was ever tracked.
                const received = group.orders.length > 0 && group.orders.every((order) => order.fullyReceived || order.receiptDone);
                const trackedStage = stageOf(tracking);
                const stage: Stage = received && trackedStage !== "delivered" ? "arrived" : trackedStage;
                const eta = etaOf(group, tracking);
                // The carrier says it is at the destination port (received in Odoo or not): kept together and still updateable.
                const atPort = trackedStage === "arrived";
                return { group, tracking, stage, eta, received, atPort };
            }),
        [groups, tracked]
    );

    const counts = useMemo(() => {
        const result = { transit: 0, arrived: 0, released: 0, untracked: 0 };
        for (const { group, tracking, stage, received, atPort } of enriched) {
            if (telexByBl[group.blNumber]) result.released += 1;
            if (!tracking && !received) result.untracked += 1;
            // At the destination port still counts as on the way until it is received/delivered.
            else if (atPort) result.transit += 1;
            else if (stage === "arrived" || stage === "delivered") result.arrived += 1;
            else result.transit += 1;
        }
        return result;
    }, [enriched, telexByBl]);

    // Bring the result panel into view as soon as a new result is set.
    useEffect(() => {
        if (!resultBl) return;
        const frame = window.requestAnimationFrame(() =>
            document.getElementById("tracking-result")?.scrollIntoView({ behavior: "smooth", block: "start" })
        );
        return () => window.cancelAnimationFrame(frame);
    }, [resultBl]);

    const resultItem = resultBl ? enriched.find((item) => item.group.blNumber === resultBl) ?? null : null;

    // Jump to the shipment's normal place in the list (switching to the view it now belongs to).
    // The list is paged, so the page holding it is opened first (see the scrollTarget effect).
    function showInList(item: (typeof enriched)[number]) {
        setSearch("");
        setFilter(!item.atPort && (item.stage === "arrived" || item.stage === "delivered") ? "arrived" : "transit");
        setScrollTarget(item.group.blNumber);
    }

    const visible = useMemo(() => {
        const query = search.trim().toLowerCase();
        const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
        const compactQuery = squash(query);
        return enriched
            .filter(({ group, tracking, stage, received, atPort }) => {
                if (filter === "untracked" && (tracking || received)) return false;
                if (filter === "transit" && !atPort && (!(tracking || received) || stage === "arrived" || stage === "delivered")) return false;
                if (filter === "arrived" && (!(tracking || received) || atPort || (stage !== "arrived" && stage !== "delivered"))) return false;
                if (filter === "released" && !telexByBl[group.blNumber]) return false;
                if (!query) return true;
                return (
                    group.blNumber.toLowerCase().includes(query) ||
                    finalDestinationOf(tracking).toLowerCase().includes(query) ||
                    (tracking?.destination?.name ?? "").toLowerCase().includes(query) ||
                    group.orders.some((order) => (brandsByOrder[order.id] ?? []).some((brand) => brand.toLowerCase().includes(query))) ||
                    group.orders.some((order) =>
                        [order.name, order.vendorName, order.vendorRef, order.deliverTo ?? ""].some((text) => text.toLowerCase().includes(query))
                    ) ||
                    group.containers.some(
                        (container) =>
                            container.containerNo.toLowerCase().includes(query) ||
                            container.sealNo.toLowerCase().includes(query) ||
                            // The original note text, ignoring spaces/dashes ("TFLU 492282-6" still finds it).
                            (compactQuery.length >= 4 && squash(`${container.containerNo} ${container.sealNo} ${container.label ?? ""}`).includes(compactQuery))
                    ) ||
                    // Containers only the carrier's live tracking knows about.
                    (tracking?.containers ?? []).some((container) => squash(container.number).includes(compactQuery) && compactQuery.length >= 4)
                );
            })
            // Tracked shipments first (still travelling by soonest arrival, then
            // arrived ones), then the ones not tracked yet by expected date.
            .sort((a, b) => {
                if (shipmentSort !== "smart") {
                    const arrival = (item: (typeof enriched)[number]) => item.eta.date?.getTime() ?? Infinity;
                    const orderTime = (item: (typeof enriched)[number]) => toDate(item.group.orders[0]?.orderDate)?.getTime() ?? 0;
                    const vendor = (item: (typeof enriched)[number]) => item.group.orders[0]?.vendorName ?? "";
                    // Shipments without any arrival date always go last.
                    const byArrival = (direction: 1 | -1) => {
                        if (arrival(a) === Infinity || arrival(b) === Infinity) return arrival(a) === arrival(b) ? 0 : arrival(a) === Infinity ? 1 : -1;
                        return (arrival(a) - arrival(b)) * direction;
                    };
                    switch (shipmentSort) {
                        case "port-first":
                            // Shipments waiting at the destination port first, each group by nearest arrival.
                            return a.atPort !== b.atPort ? (a.atPort ? -1 : 1) : byArrival(1);
                        case "arrival-asc":
                            return byArrival(1);
                        case "arrival-desc":
                            return byArrival(-1);
                        case "units-desc":
                            return b.group.totalQty - a.group.totalQty;
                        case "units-asc":
                            return a.group.totalQty - b.group.totalQty;
                        case "order-desc":
                            return orderTime(b) - orderTime(a);
                        case "order-asc":
                            return orderTime(a) - orderTime(b);
                        case "vendor":
                            return vendor(a).localeCompare(vendor(b));
                        default:
                            break;
                    }
                }
                const rank = (item: (typeof enriched)[number]) =>
                    !item.tracking && !item.received ? 3 : item.stage === "arrived" || item.stage === "delivered" ? 2 : item.eta.days !== null && item.eta.days < 0 ? 1 : 0;
                if (rank(a) !== rank(b)) return rank(a) - rank(b);
                // Within a group: nearest arrival first (overdue ones: the most recently due first).
                const ta = a.eta.date?.getTime() ?? Infinity;
                const tb = b.eta.date?.getTime() ?? Infinity;
                return rank(a) === 1 ? tb - ta : ta - tb;
            });
    }, [enriched, filter, search, shipmentSort, brandsByOrder, telexByBl]);

    const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
    const currentPage = Math.min(page, pageCount);
    const pagedVisible = useMemo(() => visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE), [visible, currentPage]);

    // A new filter / search / sort starts again from the first page.
    useEffect(() => {
        setPage(1);
    }, [filter, search, shipmentSort]);

    // Open the page that holds the requested shipment, then scroll to it and flash it.
    useEffect(() => {
        if (!scrollTarget || view !== "list") return;
        const index = visible.findIndex((item) => item.group.blNumber === scrollTarget);
        if (index < 0) return;
        const targetPage = Math.floor(index / PAGE_SIZE) + 1;
        if (currentPage !== targetPage) {
            setPage(targetPage);
            return;
        }
        const target = scrollTarget;
        const timer = window.setTimeout(() => {
            document.getElementById(`bl-${target}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
            setHighlighted(target);
            window.setTimeout(() => setHighlighted((current) => (current === target ? null : current)), 2500);
            setScrollTarget(null);
        }, 150);
        return () => window.clearTimeout(timer);
    }, [scrollTarget, visible, currentPage, view]);

    // Searching needs every PO's brands (normally only the ones on screen are loaded), so
    // a search of 2+ characters fetches the missing ones once, in chunks.
    const brandsRequested = useRef<Set<number>>(new Set());
    useEffect(() => {
        if (search.trim().length < 2) return;
        const missing = orders.map((order) => order.id).filter((id) => brandsByOrder[id] === undefined && !brandsRequested.current.has(id));
        if (missing.length === 0) return;
        for (const id of missing) brandsRequested.current.add(id);
        (async () => {
            for (let index = 0; index < missing.length; index += 300) {
                const chunk = missing.slice(index, index + 300);
                try {
                    const data = await getPoBrands(chunk);
                    setBrandsByOrder((current) => {
                        const next = { ...current };
                        for (const id of chunk) next[id] = data.brands[String(id)] ?? [];
                        return next;
                    });
                } catch {
                    for (const id of chunk) brandsRequested.current.delete(id);
                }
            }
        })();
    }, [search, orders, brandsByOrder]);

    // Brands are read from Odoo only for the shipments on screen.
    useEffect(() => {
        const need = new Set<number>();
        const pinned = resultBl ? enriched.find((item) => item.group.blNumber === resultBl) : undefined;
        for (const { group } of [...pagedVisible, ...(pinned ? [pinned] : [])]) {
            for (const order of group.orders) {
                if (brandsByOrder[order.id] === undefined) need.add(order.id);
            }
        }
        if (need.size === 0) return;
        let cancelled = false;
        getPoBrands(Array.from(need))
            .then((data) => {
                if (cancelled) return;
                setBrandsByOrder((current) => {
                    const next = { ...current };
                    for (const id of need) next[id] = data.brands[String(id)] ?? [];
                    return next;
                });
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [pagedVisible, brandsByOrder, resultBl, enriched]);

    useEffect(() => {
        const need = new Set<number>();
        const pinned = resultBl ? enriched.find((item) => item.group.blNumber === resultBl) : undefined;
        for (const { group, stage } of [...pagedVisible, ...(pinned ? [pinned] : [])]) {
            if (stage !== "arrived" && stage !== "delivered") continue;
            for (const order of group.orders) {
                if (billsByOrder[order.id] === undefined) need.add(order.id);
            }
        }
        if (need.size === 0) return;
        let cancelled = false;
        getPoBills(Array.from(need))
            .then((data) => {
                if (cancelled) return;
                setBillsByOrder((current) => {
                    const next = { ...current };
                    for (const id of need) next[id] = data.bills[String(id)] ?? { state: "no_bill", count: 0, billNames: [] };
                    return next;
                });
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [pagedVisible, billsByOrder, resultBl, enriched]);

    // Tracking re-sorts the list, so once the new order has rendered, scroll to the
    // card that was just tracked and open its results.
    // Resolves with the password to send ("" when updating isn't protected), or null if cancelled.
    const ensurePassword = useCallback(async (): Promise<string | null> => {
        if (protectedRef.current === null) {
            try {
                protectedRef.current = (await checkPoTrackingPassword(passwordRef.current)).protected;
            } catch {
                // Let the update itself report the problem.
                return passwordRef.current ?? "";
            }
        }
        if (!protectedRef.current) return "";
        // The server re-checks on every update, so a remembered password is trusted here.
        if (passwordRef.current) return passwordRef.current;
        setPasswordInput("");
        setPasswordPrompt({ error: null, checking: false });
        return new Promise<string | null>((resolve) => {
            passwordResolver.current = resolve;
        });
    }, []);

    async function submitPassword() {
        setPasswordPrompt({ error: null, checking: true });
        try {
            const status = await checkPoTrackingPassword(passwordInput);
            if (!status.valid) {
                setPasswordPrompt({ error: t("potr.incorrectPassword"), checking: false });
                return;
            }
            passwordRef.current = passwordInput;
            setPasswordPrompt(null);
            passwordResolver.current?.(passwordInput);
            passwordResolver.current = null;
        } catch (error) {
            setPasswordPrompt({ error: error instanceof Error ? error.message : t("potr.couldNotCheckThe"), checking: false });
        }
    }

    function cancelPassword() {
        setPasswordPrompt(null);
        passwordResolver.current?.(null);
        passwordResolver.current = null;
    }

    const updateOne = useCallback(async (blNumber: string, chosenCarrier?: string, reveal = true) => {
        const password = await ensurePassword();
        if (password === null) return;
        setUpdating((current) => new Set(current).add(blNumber));
        setTrackingErrors((current) => {
            const next = { ...current };
            delete next[blNumber];
            return next;
        });
        try {
            const carrier = chosenCarrier ?? carrierByBl[blNumber] ?? carrierFromSeries(blNumber, carrierByBl);
            const result = await trackShipmentByBl(blNumber, carrier, password || undefined);
            setTracked((current) => ({ ...current, [blNumber]: result }));
            const usedCarrier = carrier || result.carrierCode;
            if (usedCarrier) setCarrierByBl((current) => ({ ...current, [blNumber]: usedCarrier }));
            if (reveal) revealResult(blNumber);
        } catch (error) {
            const message = error instanceof Error ? error.message : t("potr.trackingFailed");
            if (message.includes("update password")) passwordRef.current = undefined;
            if (message.includes("shipping line")) ensureCarriers();
            setTrackingErrors((current) => ({ ...current, [blNumber]: message }));
        } finally {
            setUpdating((current) => {
                const next = new Set(current);
                next.delete(blNumber);
                return next;
            });
        }
    }, [carrierByBl, ensureCarriers, ensurePassword, revealResult, t]);

    async function updateAll() {
        setConfirmBulk(false);
        if ((await ensurePassword()) === null) return;
        setBulkProgress({ done: 0, total: bulkTargets.length });
        for (let index = 0; index < bulkTargets.length; index += 1) {
            await updateOne(bulkTargets[index], undefined, false);
            setBulkProgress({ done: index + 1, total: bulkTargets.length });
        }
        setBulkProgress(null);
    }

    function toggle(blNumber: string) {
        setExpanded((current) => {
            const next = new Set(current);
            if (next.has(blNumber)) next.delete(blNumber);
            else next.add(blNumber);
            return next;
        });
    }

    const busy = bulkProgress !== null;

    function openPo(id: number, name: string) {
        setPoModal({ id, name, loading: true, error: null, data: null });
        getPoDetails(id)
            .then((response) => setPoModal((current) => (current && current.id === id ? { ...current, loading: false, data: response.order } : current)))
            .catch((loadError) =>
                setPoModal((current) =>
                    current && current.id === id
                        ? { ...current, loading: false, error: loadError instanceof Error ? loadError.message : t("potr.failedToLoadThe") }
                        : current
                )
            );
    }

    useEffect(() => {
        if (!poModal) return undefined;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") setPoModal(null);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [poModal]);
    async function submitTelex(clear = false) {
        if (!telexModal) return;
        const { blNumber, value } = telexModal;
        const date = clear ? null : value;
        if (!clear && !date) {
            setTelexModal({ ...telexModal, error: t("potr.pickTelex") });
            return;
        }
        setTelexModal({ ...telexModal, saving: true, error: null });
        try {
            await saveTelexRelease(blNumber, date);
            setTelexByBl((current) => {
                const next = { ...current };
                if (date) next[blNumber] = date;
                else delete next[blNumber];
                return next;
            });
            setTelexModal(null);
        } catch (error) {
            setTelexModal({ blNumber, value, saving: false, error: error instanceof Error ? error.message : t("potr.couldNotSaveThe") });
        }
    }

    const filters: Array<{ key: FilterKey; label: string; count: number; tone?: string }> = [
        { key: "all", label: t("potr.filter.all"), count: enriched.length },
        { key: "transit", label: t("potr.filter.transit"), count: counts.transit },
        { key: "arrived", label: t("potr.filter.arrived"), count: counts.arrived },
        { key: "released", label: t("potr.filter.released"), count: counts.released },
        { key: "untracked", label: t("potr.filter.untracked"), count: counts.untracked },
    ];

    const renderCard = ({ group, tracking, stage, eta, received, atPort }: (typeof enriched)[number], pinned = false) => {
                    const isOpen = pinned || expanded.has(group.blNumber);
                    const isUpdating = updating.has(group.blNumber);
                    const error = trackingErrors[group.blNumber];
                    const chip = received && !tracking ? { text: t("potr.eta.receivedChip"), className: "bg-emerald-100 text-emerald-800" } : etaChip(eta.days, stage, t, tn);
                    const stageIndex = STAGES.findIndex((item) => item.key === stage);
                    const latest = latestActualEvent(tracking);
                    const stale = tracking && Date.now() - new Date(tracking.fetchedAt).getTime() > DAY;
                    const accent =
                        stage === "arrived" || stage === "delivered"
                            ? "bg-emerald-500"
                            : !tracking
                              ? "bg-slate-300"
                              : eta.days !== null && eta.days <= 7
                                ? "bg-amber-500"
                                : "bg-sky-500";

                    return (
                        <article
                            key={pinned ? `result-${group.blNumber}` : group.blNumber}
                            id={pinned ? undefined : `bl-${group.blNumber}`}
                            className={`flex overflow-hidden rounded-2xl border bg-(--card) shadow-sm transition-shadow duration-500 ${
                                pinned || highlighted === group.blNumber ? "border-(--brand) ring-4 ring-(--brand)/20" : "border-(--line)"
                            }`}
                        >
                            <div className={`w-1.5 shrink-0 ${accent}`} />
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-start justify-between gap-4 p-5">
                                    {/* Who / what */}
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            {group.orders.map((order) => (
                                                <span key={order.id}>
                                                    <button
                                                        type="button"
                                                        onClick={() => openPo(order.id, order.name)}
                                                        className="group/po flex items-center gap-2 rounded-xl border border-(--line) bg-white py-1 ps-1 pe-2 text-start transition-colors duration-200 hover:border-(--brand) hover:bg-[rgba(229,26,39,0.04)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--brand)"
                                                        title={t("potr.showThisPurchaseOrder")}
                                                    >
                                                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-(--brand) text-white">
                                                            <FileText className="h-4 w-4" aria-hidden="true" />
                                                        </span>
                                                        <span className="text-base font-semibold leading-none">{order.name}</span>
                                                        <ChevronRight className="h-4 w-4 shrink-0 text-(--ink-soft) transition duration-200 group-hover/po:translate-x-0.5 group-hover/po:text-(--brand)" aria-hidden="true" />
                                                    </button>
                                                </span>
                                            ))}
                                        </div>
                                        {canSeeVendor ? (
                                            <p className="mt-0.5 text-sm text-(--ink-soft)">
                                                {Array.from(new Set(group.orders.map((order) => order.vendorName))).join(", ")}
                                            </p>
                                        ) : null}
                                        <p className="mt-2 inline-flex items-center gap-2 rounded-lg bg-(--chip) px-2.5 py-1 text-sm">
                                            <span className="text-(--ink-soft)">B/L</span>
                                            <span className="font-semibold tracking-wide">{group.blNumber}</span>
                                        </p>
                                        {(() => {
                                            const brands = Array.from(new Set(group.orders.flatMap((order) => brandsByOrder[order.id] ?? []))).sort((a, b) => a.localeCompare(b));
                                            return brands.length > 0 ? (
                                                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                                    <span className="text-xs text-(--ink-soft)">{t("potr.brands")}</span>
                                                    {brands.map((brand) => (
                                                        <span key={brand} className="rounded-full border border-(--line) bg-white px-2.5 py-0.5 text-xs font-medium">
                                                            {brand}
                                                        </span>
                                                    ))}
                                                </div>
                                            ) : null;
                                        })()}
                                        {stage === "arrived" || stage === "delivered" ? (
                                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                                <span className="text-xs text-(--ink-soft)">{t("potr.vendorBill")}</span>
                                                {group.orders.map((order) => {
                                                    const bill = billsByOrder[order.id];
                                                    const label = !bill
                                                        ? "…"
                                                        : ({ paid: t("potr.bill.paid"), in_payment: t("potr.bill.in_payment"), partial: t("potr.bill.partial"), not_paid: t("potr.bill.not_paid"), no_bill: t("potr.bill.no_bill") } as Record<string, string>)[bill.state] ?? bill.state;
                                                    const tone =
                                                        bill?.state === "paid" || bill?.state === "in_payment"
                                                            ? "bg-emerald-100 text-emerald-800"
                                                            : bill?.state === "partial"
                                                              ? "bg-amber-100 text-amber-800"
                                                              : bill?.state === "not_paid"
                                                                ? "bg-red-100 text-red-700"
                                                                : "bg-(--chip) text-(--ink-soft)";
                                                    return (
                                                        <span key={order.id} className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`} title={bill?.billNames.join(", ")}>
                                                            {group.orders.length > 1 ? `${order.name}: ` : ""}
                                                            {label}
                                                        </span>
                                                    );
                                                })}
                                            </div>
                                        ) : null}
                                        <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
                                            <Fact icon={<Container className="h-4 w-4" />} label={t("potr.containers")} value={String(containersFor(group, tracking).length)} />
                                            {group.totalQty > 0 ? (
                                                <Fact icon={<Package className="h-4 w-4" />} label={t("potr.units")} value={fmtNumber(group.totalQty)} />
                                            ) : null}
                                            {tracking?.vessels.length ? (
                                                <Fact icon={<Ship className="h-4 w-4" />} label={t("potr.vessel")} value={tracking.vessels.join(" → ")} />
                                            ) : null}
                                            {tracking?.carrierName ? (
                                                <Fact icon={<Building2 className="h-4 w-4" />} label={t("potr.shippingLine")} value={shortCarrier(tracking.carrierName)} />
                                            ) : null}
                                            {(() => {
                                                const deliverTo = Array.from(new Set(group.orders.map((order) => order.deliverTo).filter(Boolean))).join(", ");
                                                return deliverTo ? <Fact icon={<MapPin className="h-4 w-4" />} label={t("potr.deliverTo")} value={deliverTo} /> : null;
                                            })()}
                                        </dl>
                                    </div>

                                    {/* The one thing to look at */}
                                    <div className="text-end">
                                        <span className={`inline-block rounded-full px-3 py-1 text-sm font-semibold ${chip.className}`}>{chip.text}</span>
                                        <p className="mt-1.5 text-2xl font-semibold leading-none">{eta.date ? formatDate(eta.date.toISOString()) : "—"}</p>
                                        <p className="mt-1 text-xs text-(--ink-soft)">
                                            {stage === "delivered"
                                                ? t("potr.etaNote.arrived")
                                                : eta.fromOdoo
                                                  ? t("potr.etaNote.fromPo")
                                                  : eta.stopName
                                                    ? t("potr.etaNote.stop", { stop: eta.stopName.split(",")[0] })
                                                    : t("potr.etaNote.estimated")}
                                        </p>
                                        {telexByBl[group.blNumber] ? (
                                            <p className="mt-2 text-xs text-(--ink-soft)">
                                                {t("potr.telexReleased")} <span className="font-semibold text-(--ink)">{formatDate(telexByBl[group.blNumber])}</span>
                                            </p>
                                        ) : null}
                                    </div>
                                </div>

                                {/* Route + progress */}
                                {tracking ? (
                                    <div className="px-5 pb-4">
                                        <div className="flex items-center justify-between gap-3 text-sm font-medium">
                                            <span>{tracking.origin?.name || t("potr.origin")}</span>
                                            <span className="h-px flex-1 bg-(--line)" />
                                            <span>{tracking.destination?.name || t("potr.destination")}</span>
                                        </div>
                                        {finalDestinationOf(tracking) ? (
                                            <p className="mt-1.5 flex items-center justify-end gap-1.5 text-sm">
                                                <MapPin className="h-4 w-4 text-(--brand)" aria-hidden="true" />
                                                <span className="text-(--ink-soft)">{t("potr.finalDestination")}</span>
                                                <span className="font-semibold">{finalDestinationOf(tracking)}</span>
                                            </p>
                                        ) : null}
                                        <div className="mt-3 grid grid-cols-4 gap-1.5">
                                            {STAGES.map((item, index) => (
                                                <div key={item.key}>
                                                    <div
                                                        className={`h-1.5 rounded-full ${
                                                            index <= stageIndex ? (stage === "waiting" ? "bg-slate-400" : "bg-(--brand)") : "bg-(--chip)"
                                                        }`}
                                                    />
                                                    <p className={`mt-1 text-[11px] ${index === stageIndex ? "font-semibold" : "text-(--ink-soft)"}`}>{t(item.label)}</p>
                                                </div>
                                            ))}
                                        </div>

                                        {latest ? (
                                            <p className="mt-3 flex items-start gap-2 rounded-xl bg-(--chip) px-3 py-2 text-sm">
                                                <Truck className="mt-0.5 h-4 w-4 shrink-0 text-(--brand)" />
                                                <span>
                                                    <span className="font-medium">{plainEvent(latest.description)}</span>
                                                    <span className="text-(--ink-soft)">
                                                        {latest.location ? ` · ${latest.location}` : ""} · {timeAgo(latest.datetime, t) || formatDate(latest.datetime, true)}
                                                    </span>
                                                </span>
                                            </p>
                                        ) : null}
                                    </div>
                                ) : (
                                    <p className="px-5 pb-4 text-sm text-(--ink-soft)">
                                        {received ? t("potr.receivedInOdoo") : t("potr.notTrackedYetPress")}
                                    </p>
                                )}

                                {error ? (
                                    <div className="mx-5 mb-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                                        <p className="flex items-center gap-1.5">
                                            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
                                        </p>
                                        {error.includes("shipping line") ? (
                                            <CarrierPicker
                                                carriers={carriers}
                                                disabled={isUpdating || busy}
                                                onTrack={(code) => void updateOne(group.blNumber, code)}
                                            />
                                        ) : null}
                                    </div>
                                ) : null}

                                {/* Footer */}
                                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--line) px-5 py-3">
                                    {pinned ? (
                                        <span className="text-sm text-(--ink-soft)">{t("potr.containersHistory")}</span>
                                    ) : (
                                        <button type="button" onClick={() => toggle(group.blNumber)} className="inline-flex items-center gap-1.5 text-sm text-(--ink-soft)">
                                            <ChevronDown className={`h-4 w-4 transition ${isOpen ? "rotate-180" : ""}`} />
                                            {isOpen ? t("potr.hideDetails") : t("potr.containersHistory")}
                                        </button>
                                    )}
                                    <div className="flex items-center gap-3">
                                        <span className={`text-xs ${stale ? "text-amber-600" : "text-(--ink-soft)"}`}>
                                            {tracking ? t("potr.checkedAgo", { ago: timeAgo(tracking.fetchedAt, t) }) : ""}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setTelexModal({ blNumber: group.blNumber, value: telexByBl[group.blNumber] ?? "", saving: false, error: null })}
                                            className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-3 py-1.5 text-sm font-medium"
                                        >
                                            <Mail className="h-4 w-4" />
                                            {telexByBl[group.blNumber] ? t("potr.telexDate") : t("potr.telexRelease")}
                                        </button>
                                        {tracking?.origin?.name && tracking.destination?.name && (atPort || (stage !== "arrived" && stage !== "delivered")) ? (
                                            <button
                                                type="button"
                                                onClick={() => showOnlyOnMap(group.blNumber)}
                                                className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-3 py-1.5 text-sm font-medium"
                                            >
                                                <MapIcon className="h-4 w-4" aria-hidden="true" />
                                                {t("potr.showOnTheMap")}
                                            </button>
                                        ) : null}
                                        {/* Delivered shipments stay updateable: a carrier can postpone or reopen one, and the new status then replaces the saved one. */}
                                        {stage === "arrived" && !atPort && !(received && isDropshipGroup(group)) ? null : (
                                            <button
                                                type="button"
                                                onClick={() => void updateOne(group.blNumber)}
                                                disabled={isUpdating || busy}
                                                className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-3 py-1.5 text-sm font-medium disabled:opacity-60"
                                            >
                                                <RefreshCw className={`h-4 w-4 ${isUpdating ? "animate-spin" : ""}`} />
                                                {tracking ? t("potr.update") : t("potr.track")}
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {isOpen ? <Details group={group} tracking={tracking} /> : null}
                            </div>
                        </article>
        );
    };

    // Map data comes entirely from what's already saved — no tracking requests.
    const stopsOf = useCallback(
        (tracking: ShipmentTracking) => {
            const raw = [
                { name: tracking.origin?.name ?? "", at: tracking.origin?.at, arrive: null as string | null, depart: tracking.origin?.departure ?? null },
                ...tracking.transshipments.map((stop) => ({ name: stop.name, at: stop.at, arrive: stop.arrival || null, depart: stop.departure || null })),
                { name: tracking.destination?.name ?? "", at: tracking.destination?.at, arrive: tracking.destination?.arrival ?? null, depart: null as string | null },
            ];
            return raw.map((stop) => ({
                ...stop,
                at: (stop.at ?? lookupPort(stop.name) ?? portPoints[stop.name] ?? null) as LatLng | null,
            }));
        },
        [portPoints]
    );

    const mapCandidates = useMemo(
        () =>
            visible.filter(
                (item): item is typeof item & { tracking: ShipmentTracking } => Boolean(item.tracking?.origin?.name && item.tracking.destination?.name)
            ),
        [visible]
    );

    // Look up the ports the built-in list doesn't know (the server remembers every answer).
    useEffect(() => {
        if (view !== "map" || geocodingRef.current) return;
        const unknown = new Set<string>();
        for (const { tracking } of mapCandidates) {
            for (const stop of stopsOf(tracking)) {
                if (stop.name && !stop.at && portPoints[stop.name] === undefined) unknown.add(stop.name);
            }
        }
        if (unknown.size === 0) return;
        geocodingRef.current = true;
        geocodePorts(Array.from(unknown))
            .then((data) => setPortPoints((current) => ({ ...current, ...data.points })))
            .catch(() => setPortPoints((current) => ({ ...current, ...Object.fromEntries(Array.from(unknown, (name) => [name, null])) })))
            .finally(() => {
                geocodingRef.current = false;
            });
    }, [view, mapCandidates, stopsOf, portPoints]);

    const resolvedCandidates = useMemo(() => {
        const items: Array<{ item: (typeof mapCandidates)[number]; stops: Array<{ name: string; at: LatLng; arrive: string | null; depart: string | null }>; routeKey: string }> = [];
        for (const item of mapCandidates) {
            const stops = stopsOf(item.tracking);
            if (stops.some((stop) => !stop.at)) continue;
            const resolved = stops as Array<{ name: string; at: LatLng; arrive: string | null; depart: string | null }>;
            items.push({ item, stops: resolved, routeKey: resolved.map((stop) => stop.at.join(",")).join(">") });
        }
        return items;
    }, [mapCandidates, stopsOf]);

    // Sea routes between the ports are computed on the server (they route round land).
    useEffect(() => {
        if (view !== "map") return;
        const missing = new Map<string, LatLng[]>();
        for (const { routeKey, stops } of resolvedCandidates) {
            if (seaPaths[routeKey] === undefined) missing.set(routeKey, stops.map((stop) => stop.at));
        }
        if (missing.size === 0) return;
        let cancelled = false;
        getSeaRoutes(Array.from(missing, ([id, stops]) => ({ id, stops })))
            .then((data) => {
                if (cancelled) return;
                setSeaPaths((current) => {
                    const next = { ...current };
                    for (const id of missing.keys()) next[id] = data.paths[id] ?? null;
                    return next;
                });
            })
            .catch((error) => {
                if (cancelled) return;
                setSeaRouteError(error instanceof Error ? error.message : t("potr.seaRoutingFailed"));
                setSeaPaths((current) => {
                    const next = { ...current };
                    for (const id of missing.keys()) next[id] = null;
                    return next;
                });
            });
        return () => {
            cancelled = true;
        };
    }, [view, resolvedCandidates, seaPaths, t]);

    const routesLoading = resolvedCandidates.some(({ routeKey }) => seaPaths[routeKey] === undefined);
    const portsLoading = mapCandidates.some(({ tracking }) => stopsOf(tracking).some((stop) => stop.name && !stop.at && portPoints[stop.name] === undefined));

    const mapShipments = useMemo<MapShipment[]>(() => {
        const now = Date.now();
        const shipments: MapShipment[] = [];
        for (const { item, stops, routeKey } of resolvedCandidates) {
            const { group, tracking, stage, eta } = item;
            const sea = seaPaths[routeKey];
            if (sea === undefined) continue;
            // If sea routing failed, fall back to straight port-to-port lines.
            const legs: LatLng[][] = sea ?? stops.slice(0, -1).map((stop, index) => [stop.at, stops[index + 1].at]);

            const time = (value: string | null) => toDate(value)?.getTime() ?? null;
            const schedule = stops.map((stop, index) => ({
                at: stop.at,
                arrive: index === stops.length - 1 ? eta.date?.getTime() ?? time(stop.arrive) : time(stop.arrive),
                depart: time(stop.depart),
            }));
            const finished = stage === "arrived" || stage === "delivered";
            const where = positionBySchedule(legs, schedule, now, finished);

            const legName = `${stops[where.legIndex]?.name ?? ""} → ${stops[where.legIndex + 1]?.name ?? ""}`;
            const positionNote = finished
                ? t("potr.arrivedAtTheDestination")
                : !where.exact
                  ? t("potr.roughEstimateSomeDates")
                  : where.atPort === "port"
                    ? t("potr.waitingAt", { port: stops[where.legIndex]?.name ?? t("potr.portFallback"), date: formatDate(stops[where.legIndex]?.depart) })
                    : t("potr.estimatedSailing", { leg: legName });

            shipments.push({
                blNumber: group.blNumber,
                title: group.orders.map((order) => order.name).join(" · "),
                vendor: group.orders[0]?.vendorName ?? "",
                carrier: tracking.carrierName,
                vessel: tracking.vessels[Math.min(where.legIndex, Math.max(0, tracking.vessels.length - 1))] ?? "",
                origin: tracking.origin?.name ?? "",
                destination: tracking.destination?.name ?? "",
                stage,
                etaText: etaChip(eta.days, stage, t, tn).text,
                stops: stops.map((stop) => ({ name: stop.name, at: stop.at })),
                legs,
                at: where.at,
                travelled: where.travelled,
                positionNote,
            });
        }
        return shipments;
    }, [resolvedCandidates, seaPaths, t, tn]);

    const shownOnMap = useMemo(() => mapShipments.filter((item) => !hiddenBls.has(item.blNumber)), [mapShipments, hiddenBls]);
    const mapListRows = useMemo(() => {
        const query = mapListSearch.trim().toLowerCase();
        return query
            ? mapShipments.filter((item) => [item.title, item.blNumber, item.vendor, item.origin, item.destination, item.vessel].some((text) => text.toLowerCase().includes(query)))
            : mapShipments;
    }, [mapShipments, mapListSearch]);

    // On the map the update button follows the ticked shipments; in the list it follows the current filter.
    // Delivered shipments are included too: carriers do postpone them, and the fresh API status replaces the saved one.
    const selectionActive = view === "map" && hiddenBls.size > 0;
    const bulkTargets =
        view === "map"
            ? shownOnMap.map((item) => item.blNumber)
            : visible.filter(({ group, stage, received, atPort }) => !(received && stage !== "delivered" && !atPort && !isDropshipGroup(group))).map(({ group }) => group.blNumber);

    // The Excel export covers what the current view is showing (all pages, or the ticked map shipments).
    async function exportToExcel() {
        setExporting(true);
        setExportError(null);
        try {
            const mapBls = new Set(shownOnMap.map((item) => item.blNumber));
            const items = view === "map" ? visible.filter((item) => mapBls.has(item.group.blNumber)) : visible;
            if (items.length === 0) throw new Error(t("potr.thereAreNoShipments"));

            // Brands for every exported PO (the page only loaded the ones on screen).
            const brands: Record<number, string[]> = { ...brandsByOrder };
            const missing = Array.from(new Set(items.flatMap((item) => item.group.orders.map((order) => order.id)))).filter((id) => brands[id] === undefined);
            for (let index = 0; index < missing.length; index += 300) {
                const chunk = missing.slice(index, index + 300);
                const data = await getPoBrands(chunk);
                for (const id of chunk) brands[id] = data.brands[String(id)] ?? [];
            }
            setBrandsByOrder(brands);

            const city = (name: string | undefined) => (name ?? "").split(",")[0].trim();
            const rows = items.map(({ group, tracking }) => {
                // A PO split over several B/Ls: this B/L carries its share of the PO's value.
                const amount = group.orders.reduce((sum, order) => {
                    const blCount = new Set(order.containers.map((container) => container.blNumber)).size || 1;
                    const declared = order.containers.filter((container) => container.blNumber === group.blNumber).reduce((total, container) => total + container.quantity, 0);
                    const share = declared > 0 && order.totalQty > 0 ? declared / order.totalQty : 1 / blCount;
                    return sum + order.amountTotal * Math.min(1, share);
                }, 0);
                return {
                    bl: group.blNumber,
                    sealine: tracking?.carrierCode ?? "",
                    type: tracking?.referenceType === "BK" ? "BK" : "BL",
                    // Dates are sent exactly as the carrier / Odoo wrote them (no time-zone shift).
                    // Same order as the page: final destination, then the last announced stop, then the PO.
                    eta: (
                        tracking?.destination?.arrival ||
                        [...(tracking?.transshipments ?? [])].reverse().find((stop) => toDate(stop.arrival))?.arrival ||
                        group.orders[0]?.expectedArrival ||
                        ""
                    ).slice(0, 10) || null,
                    etd: (tracking?.origin?.departure || "").slice(0, 10) || null,
                    brand: Array.from(new Set(group.orders.flatMap((order) => brands[order.id] ?? []))).sort((a, b) => a.localeCompare(b)).join(", "),
                    customer: Array.from(new Set(group.orders.map((order) => order.companyName).filter(Boolean))).join(", "),
                    pol: city(tracking?.origin?.name),
                    pod: city(tracking?.destination?.name),
                    vol: containersFor(group, tracking).length,
                    qty: Math.round(group.totalQty),
                    amount: amount > 0 ? Number(amount.toFixed(2)) : null,
                    factory: Array.from(new Set(group.orders.map((order) => order.vendorName).filter(Boolean))).join(", "),
                };
            });

            const blob = await exportPoTrackingExcel(rows);
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `PO-Tracking-${new Date().toISOString().slice(0, 10)}.xlsx`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(url);
        } catch (error) {
            setExportError(error instanceof Error ? error.message : t("potr.exportFailed"));
        } finally {
            setExporting(false);
        }
    }

    function setMapListVisibility(rows: MapShipment[], visibleOnMap: boolean) {
        setHiddenBls((current) => {
            const next = new Set(current);
            for (const row of rows) {
                if (visibleOnMap) next.delete(row.blNumber);
                else next.add(row.blNumber);
            }
            return next;
        });
    }

    // Opens the map showing just this shipment (everything else is hidden, as with "Only" in the map list) and zooms to it.
    function showOnlyOnMap(blNumber: string) {
        setHiddenBls(new Set(enriched.map((item) => item.group.blNumber).filter((other) => other !== blNumber)));
        setMapFocus((current) => ({ blNumber, n: (current?.n ?? 0) + 1 }));
        setView("map");
        window.scrollTo({ top: 0, behavior: "smooth" });
    }

    function toggleOnMap(blNumber: string) {
        setHiddenBls((current) => {
            const next = new Set(current);
            if (next.has(blNumber)) next.delete(blNumber);
            else next.add(blNumber);
            return next;
        });
    }

    // Port names that couldn't be placed even after looking them up.
    const unknownPorts = useMemo(() => {
        const names = new Set<string>();
        for (const { tracking } of mapCandidates) {
            for (const stop of stopsOf(tracking)) {
                if (stop.name && !stop.at && portPoints[stop.name] === null) names.add(stop.name);
            }
        }
        return Array.from(names);
    }, [mapCandidates, stopsOf, portPoints]);

    return (
        <section>
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h1 className="font-display text-3xl">{t("potr.poTracking")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">{t("potr.whereYourImportedShipments")}</p>
                </div>
                <Ship className="h-8 w-8 shrink-0 text-(--brand)" aria-hidden="true" />
            </div>

            {/* Headline numbers */}
            <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-3">
                <Headline icon={<Ship className="h-5 w-5" />} label={t("potr.onTheWay")} value={counts.transit} tone="sky" />
                <Headline icon={<CheckCircle2 className="h-5 w-5" />} label={t("potr.arrived")} value={counts.arrived} tone="emerald" />
                <Headline icon={<Package className="h-5 w-5" />} label={t("potr.notTrackedYet")} value={counts.untracked} tone="slate" />
            </div>

            {/* Controls */}
            <div className="mt-5 flex flex-wrap items-center gap-2">
                {filters.map((item) => (
                    <button
                        key={item.key}
                        type="button"
                        onClick={() => setFilter(item.key)}
                        className={`rounded-full border px-3.5 py-1.5 text-sm transition ${
                            filter === item.key
                                ? "border-(--brand) bg-(--brand) font-medium text-white"
                                : `border-(--line) bg-(--card) ${item.tone ?? ""}`
                        }`}
                    >
                        {item.label} <span className="opacity-70">{item.count}</span>
                    </button>
                ))}
            </div>

            <label className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-(--ink-soft)">{t("potr.orderBy")}</span>
                    <select
                        value={shipmentSort}
                        onChange={(event) => setShipmentSort(event.target.value as ShipmentSort)}
                        className="rounded-xl border border-(--line) bg-white px-3 py-1.5 text-sm"
                    >
                        {SHIPMENT_SORTS.filter((option) => canSeeVendor || option.key !== "vendor").map((option) => (
                            <option key={option.key} value={option.key}>
                                {t(option.label)}
                            </option>
                        ))}
                    </select>
                </label>

            <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-(--line) bg-(--card) p-3">
                <div className="relative min-w-[14rem] flex-1">
                    <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-(--ink-soft)" />
                    <input
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={canSeeVendor ? t("potr.searchPoVendorBrand") : t("potr.searchPoBrandB")}
                        className="w-full rounded-xl border border-(--line) bg-white py-2 ps-9 pe-3 text-sm"
                    />
                </div>

                <div className="inline-flex overflow-hidden rounded-xl border border-(--line) bg-white" role="group" aria-label={t("potr.view")}>
                    <button
                        type="button"
                        onClick={() => setView("list")}
                        aria-pressed={view === "list"}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm ${view === "list" ? "bg-(--chip) font-medium text-(--brand)" : "text-(--ink-soft)"}`}
                    >
                        <List className="h-4 w-4" aria-hidden="true" />
                        {t("potr.listView")}
                    </button>
                    <button
                        type="button"
                        onClick={() => setView("map")}
                        aria-pressed={view === "map"}
                        className={`inline-flex items-center gap-1.5 border-s border-(--line) px-3 py-2 text-sm ${view === "map" ? "bg-(--chip) font-medium text-(--brand)" : "text-(--ink-soft)"}`}
                    >
                        <MapIcon className="h-4 w-4" aria-hidden="true" />
                        {t("potr.mapView")}
                    </button>
                </div>

                {confirmBulk ? (
                    <div className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-1.5 text-sm text-amber-800">
                        {tn("potr.bulkRequests", bulkTargets.length)}
                        <button type="button" onClick={() => void updateAll()} className="rounded-lg bg-(--brand) px-3 py-1 font-medium text-white">
                            {t("potr.go")}
                        </button>
                        <button type="button" onClick={() => setConfirmBulk(false)} className="px-2 py-1">
                            {t("potr.cancel")}
                        </button>
                    </div>
                ) : (
                    <button
                        type="button"
                        onClick={() => setConfirmBulk(true)}
                        disabled={busy || bulkTargets.length === 0}
                        className="inline-flex items-center gap-2 rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                    >
                        <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
                        {busy ? t("potr.updatingProgress", { done: bulkProgress.done, total: bulkProgress.total }) : `${selectionActive ? t("potr.updateSelected") : t("potr.updateAll")} (${bulkTargets.length})`}
                    </button>
                )}

                <button
                    type="button"
                    onClick={() => void exportToExcel()}
                    disabled={exporting || (view === "map" ? shownOnMap.length === 0 : visible.length === 0)}
                    className="inline-flex items-center gap-2 rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink) disabled:opacity-60"
                    title={view === "map" ? t("potr.exportTheShipmentsTicked") : t("potr.exportEveryShipmentIn")}
                >
                    <Download className={`h-4 w-4 ${exporting ? "animate-pulse" : ""}`} />
                    {exporting ? t("potr.preparing") : t("potr.exportToExcel")}
                </button>
            </div>
            {exportError ? <p className="mt-2 text-sm text-red-600">{exportError}</p> : null}

            {ordersError ? (
                <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{ordersError}</p>
            ) : null}
            {ordersLoading ? (
                <p className="mt-6 flex items-center gap-2 text-sm text-(--ink-soft)" role="status">
                    <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {orders.length === 0 ? t("potr.loadingPurchaseOrdersFrom") : t("potr.refreshingTheListFrom")}
                </p>
            ) : null}
            {!ordersLoading && !ordersError && visible.length === 0 ? (
                <p className="mt-6 rounded-2xl border border-dashed border-(--line) px-4 py-10 text-center text-sm text-(--ink-soft)">
                    {t("potr.nothingToShowFor")}
                </p>
            ) : null}

            {/* Result of the shipment that was just tracked — shown whatever view/filter is active,
                because tracking moves it to another group (e.g. out of "Not tracked"). */}
            {resultItem ? (
                <div id="tracking-result" className="mt-5 scroll-mt-4 rounded-2xl bg-(--brand)/5 p-3">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-1">
                        <p className="flex items-center gap-2 text-sm font-semibold">
                            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                            {t("potr.trackingResult", { orders: resultItem.group.orders.map((order) => order.name).join(" · ") })}
                            <span className="font-normal text-(--ink-soft)">
                                {t("potr.nowListedUnder", { group: !resultItem.atPort && (resultItem.stage === "arrived" || resultItem.stage === "delivered") ? t("potr.arrived") : t("potr.onTheWay") })}
                            </span>
                        </p>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => showInList(resultItem)}
                                className="rounded-lg border border-(--line) bg-white px-3 py-1 text-sm"
                            >
                                {t("potr.showInList")}
                            </button>
                            <button type="button" onClick={() => setResultBl(null)} className="rounded-lg px-2 py-1 text-sm text-(--ink-soft)">
                                {t("potr.dismiss")}
                            </button>
                        </div>
                    </div>
                    {renderCard(resultItem, true)}
                </div>
            ) : null}

            {/* Shipments */}
            {view === "map" ? (
                <div className="mt-5">
                    {seaRouteError ? (
                        <p className="mb-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                            {t("potr.seaRoutingDown", { error: seaRouteError })}
                        </p>
                    ) : null}
                    {routesLoading || portsLoading ? <p className="mb-2 text-xs text-(--ink-soft)">{t("potr.plottingRoutes")}</p> : null}
                    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
                        <ShipmentMap
                            shipments={routesLoading || portsLoading ? [] : shownOnMap}
                            focus={mapFocus}
                            onOpen={(blNumber) => {
                                setView("list");
                                const item = enriched.find((entry) => entry.group.blNumber === blNumber);
                                if (item) showInList(item);
                            }}
                        />

                        <aside className="flex h-[34rem] flex-col overflow-hidden rounded-2xl border border-(--line) bg-(--card)" aria-label={t("potr.shipmentsOnTheMap")}>
                            <div className="border-b border-(--line) p-3">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-sm font-semibold">
                                        {t("potr.shipments")} <span className="font-normal text-(--ink-soft)">{t("potr.shipmentsCount", { shown: shownOnMap.length, total: mapShipments.length })}</span>
                                    </p>
                                </div>
                                <div className="relative mt-2">
                                    <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-(--ink-soft)" />
                                    <input
                                        value={mapListSearch}
                                        onChange={(event) => setMapListSearch(event.target.value)}
                                        placeholder={canSeeVendor ? t("potr.filterByPoB") : t("potr.filterByPoB2")}
                                        className="w-full rounded-lg border border-(--line) bg-white py-1.5 ps-8 pe-2 text-xs"
                                    />
                                </div>
                                <div className="mt-2 flex gap-2 text-xs">
                                    <button type="button" onClick={() => setMapListVisibility(mapListRows, true)} className="rounded-lg border border-(--line) bg-white px-2.5 py-1 font-medium">
                                        {t("potr.showAll")}
                                    </button>
                                    <button type="button" onClick={() => setMapListVisibility(mapListRows, false)} className="rounded-lg border border-(--line) bg-white px-2.5 py-1 font-medium">
                                        {t("potr.hideAll")}
                                    </button>
                                </div>
                            </div>

                            <ul className="flex-1 divide-y divide-(--line) overflow-y-auto">
                                {mapListRows.length === 0 ? (
                                    <li className="p-4 text-center text-xs text-(--ink-soft)">{t("potr.noShipmentsMatch")}</li>
                                ) : (
                                    mapListRows.map((item) => {
                                        const onMap = !hiddenBls.has(item.blNumber);
                                        return (
                                            <li key={item.blNumber} className={`flex items-start gap-2.5 px-3 py-2.5 ${onMap ? "" : "opacity-55"}`}>
                                                <input
                                                    type="checkbox"
                                                    checked={onMap}
                                                    onChange={() => toggleOnMap(item.blNumber)}
                                                    className="mt-1 h-4 w-4 shrink-0"
                                                    aria-label={t("potr.showOnMapAria", { title: item.title })}
                                                />
                                                <div className="min-w-0 flex-1">
                                                    <button
                                                        type="button"
                                                        disabled={!onMap}
                                                        onClick={() => setMapFocus((current) => ({ blNumber: item.blNumber, n: (current?.n ?? 0) + 1 }))}
                                                        className="block w-full text-start disabled:cursor-default"
                                                        title={onMap ? t("potr.zoomToThisShipment") : t("potr.tickItToShow")}
                                                    >
                                                        <span className="block truncate text-sm font-semibold">{item.title}</span>
                                                        {canSeeVendor ? <span className="block truncate text-xs text-(--ink-soft)">{item.vendor}</span> : null}
                                                    </button>
                                                    <p className="mt-0.5 truncate text-xs">
                                                        {item.origin.split(",")[0]} → {item.destination.split(",")[0]}
                                                    </p>
                                                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-(--ink-soft)">
                                                        <span>B/L {item.blNumber}</span>
                                                        <span className="font-medium text-(--ink)">{item.etaText}</span>
                                                    </p>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setHiddenBls(new Set(mapShipments.filter((other) => other.blNumber !== item.blNumber).map((other) => other.blNumber)));
                                                        setMapFocus((current) => ({ blNumber: item.blNumber, n: (current?.n ?? 0) + 1 }));
                                                    }}
                                                    className="shrink-0 rounded-md border border-(--line) px-1.5 py-0.5 text-[11px] text-(--ink-soft) hover:text-(--brand)"
                                                    title={t("potr.showOnlyThisShipment")}
                                                >
                                                    {t("potr.only")}
                                                </button>
                                            </li>
                                        );
                                    })
                                )}
                            </ul>
                        </aside>
                    </div>
                    <p className="mt-2 text-xs text-(--ink-soft)">
                        {t("potr.mapFootnote")}
                    </p>
                    {!routesLoading && !portsLoading && visible.length - mapShipments.length > 0 ? (
                        <p className="mt-1 text-xs text-(--ink-soft)">
                            {t("potr.notOnMap", { untracked: visible.length - mapCandidates.length, unlocated: mapCandidates.length - mapShipments.length })}
                        </p>
                    ) : null}
                    {unknownPorts.length > 0 ? (
                        <p className="mt-1 text-xs text-amber-700">
                            {t("potr.couldntLocate", { ports: unknownPorts.slice(0, 12).join(" · ") })}
                            {unknownPorts.length > 12 ? t("potr.nMore", { count: unknownPorts.length - 12 }) : ""}
                        </p>
                    ) : null}
                </div>
            ) : (
                <div className="mt-5">
                    {pageCount > 1 ? (
                        <nav className="mt-5 flex flex-wrap items-center justify-between gap-3" aria-label={t("potr.pages")}>
                            <p className="text-sm text-(--ink-soft)">{t("rx.potrackingpagetsx1551", { p1: (currentPage - 1) * PAGE_SIZE + 1, p2: Math.min(currentPage * PAGE_SIZE, visible.length), p3: visible.length })}</p>
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    onClick={() => setPage(currentPage - 1)}
                                    disabled={currentPage <= 1}
                                    className="inline-flex items-center gap-1 rounded-lg border border-(--line) bg-white px-2.5 py-1.5 text-sm disabled:opacity-50"
                                >
                                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                                    {t("potr.prev")}
                                </button>
                                {Array.from({ length: pageCount }, (_, index) => index + 1)
                                    .filter((number) => number === 1 || number === pageCount || Math.abs(number - currentPage) <= 1)
                                    .map((number, index, shown) => (
                                        <span key={number} className="flex items-center gap-1">
                                            {index > 0 && number - shown[index - 1] > 1 ? <span className="px-1 text-(--ink-soft)">…</span> : null}
                                            <button
                                                type="button"
                                                onClick={() => setPage(number)}
                                                aria-current={number === currentPage ? "page" : undefined}
                                                className={`min-w-9 rounded-lg border px-2.5 py-1.5 text-sm ${
                                                    number === currentPage ? "border-(--brand) bg-(--brand) font-medium text-white" : "border-(--line) bg-white"
                                                }`}
                                            >
                                                {number}
                                            </button>
                                        </span>
                                    ))}
                                <button
                                    type="button"
                                    onClick={() => setPage(currentPage + 1)}
                                    disabled={currentPage >= pageCount}
                                    className="inline-flex items-center gap-1 rounded-lg border border-(--line) bg-white px-2.5 py-1.5 text-sm disabled:opacity-50"
                                >
                                    {t("potr.next")}
                                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                                </button>
                            </div>
                        </nav>
                    ) : null}
                    <div className={`${pageCount > 1 ? "mt-4 " : ""}space-y-4 transition-opacity ${ordersLoading ? "pointer-events-none opacity-50" : ""}`}>
                        {pagedVisible.map((item) => renderCard(item))}
                    </div>
                </div>
            )}

            {passwordPrompt ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={cancelPassword}>
                    <form
                        onMouseDown={(event) => event.stopPropagation()}
                        onSubmit={(event) => {
                            event.preventDefault();
                            void submitPassword();
                        }}
                        className="w-full max-w-sm rounded-2xl border border-(--line) bg-white p-5 shadow-xl"
                    >
                        <h2 className="font-display text-lg">{t("potr.updatePassword")}</h2>
                        <p className="mt-1 text-sm text-(--ink-soft)">{t("potr.updatingTrackingUsesApi")}</p>
                        <input
                            type="password"
                            autoFocus
                            value={passwordInput}
                            onChange={(event) => setPasswordInput(event.target.value)}
                            placeholder={t("potr.password")}
                            className="mt-4 w-full rounded-xl border border-(--line) bg-white px-4 py-2.5 text-sm"
                        />
                        {passwordPrompt.error ? <p className="mt-2 text-sm text-red-600">{passwordPrompt.error}</p> : null}
                        <div className="mt-4 flex justify-end gap-2">
                            <button type="button" onClick={cancelPassword} className="rounded-xl px-3 py-2 text-sm">
                                {t("potr.cancel")}
                            </button>
                            <button
                                type="submit"
                                disabled={!passwordInput || passwordPrompt.checking}
                                className="rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                            >
                                {passwordPrompt.checking ? t("potr.checking") : t("potr.continue")}
                            </button>
                        </div>
                    </form>
                </div>
            ) : null}

            {telexModal ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={() => setTelexModal(null)}>
                    <form
                        onMouseDown={(event) => event.stopPropagation()}
                        onSubmit={(event) => {
                            event.preventDefault();
                            void submitTelex();
                        }}
                        className="w-full max-w-sm rounded-2xl border border-(--line) bg-white p-5 shadow-xl"
                    >
                        <h2 className="font-display text-lg">{t("potr.telexReleaseDate")}</h2>
                        <p className="mt-1 text-sm text-(--ink-soft)">B/L {telexModal.blNumber}</p>
                        <input
                            type="date"
                            autoFocus
                            value={telexModal.value}
                            onChange={(event) => setTelexModal({ ...telexModal, value: event.target.value, error: null })}
                            className="mt-4 w-full rounded-xl border border-(--line) bg-white px-4 py-2.5 text-sm"
                        />
                        {telexModal.error ? <p className="mt-2 text-sm text-red-600">{telexModal.error}</p> : null}
                        <div className="mt-4 flex items-center justify-between gap-2">
                            {telexByBl[telexModal.blNumber] ? (
                                <button type="button" onClick={() => void submitTelex(true)} disabled={telexModal.saving} className="rounded-xl px-3 py-2 text-sm text-red-600 disabled:opacity-60">
                                    {t("potr.remove")}
                                </button>
                            ) : (
                                <span />
                            )}
                            <div className="flex gap-2">
                                <button type="button" onClick={() => setTelexModal(null)} className="rounded-xl px-3 py-2 text-sm">
                                    {t("potr.cancel")}
                                </button>
                                <button type="submit" disabled={telexModal.saving} className="rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
                                    {telexModal.saving ? t("potr.saving") : t("potr.save")}
                                </button>
                            </div>
                        </div>
                    </form>
                </div>
            ) : null}

            {poModal ? (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm" onMouseDown={(event) => event.target === event.currentTarget && setPoModal(null)}>
                    <div role="dialog" aria-modal="true" aria-label={t("potr.poDialog", { name: poModal.name })} className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-(--line) bg-(--card) shadow-2xl">
                        <div className="flex items-start justify-between gap-3 border-b border-(--line) px-5 py-4">
                            <div>
                                <h2 className="font-display text-xl">{poModal.name}</h2>
                                {poModal.data && canSeeVendor ? <p className="text-sm text-(--ink-soft)">{poModal.data.vendorName}</p> : null}
                            </div>
                            <button type="button" onClick={() => setPoModal(null)} className="rounded-full border border-(--line) bg-white px-3 py-1 text-sm" aria-label={t("potr.close")}>
                                {t("potr.close")}
                            </button>
                        </div>
                        <div className="overflow-y-auto p-5">
                            {poModal.loading ? (
                                <p className="py-10 text-center text-sm text-(--ink-soft)">{t("potr.loadingPurchaseOrder")}</p>
                            ) : poModal.error ? (
                                <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{poModal.error}</p>
                            ) : poModal.data ? (
                                (() => {
                                    const po = poModal.data;
                                    const money = (value: number) => `${fmtNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${po.currencyCode ? ` ${po.currencyCode}` : ""}`;
                                    const qty = (value: number) => fmtNumber(value, { maximumFractionDigits: 2 });
                                    const facts: Array<[string, string]> = [
                                        [t("potr.fact.status"), po.state.replace(/^./, (char) => char.toUpperCase())],
                                        [t("potr.fact.vendorRef"), po.vendorRef || "—"],
                                        [t("potr.fact.company"), po.companyName || "—"],
                                        [t("potr.fact.currency"), po.currencyCode || "—"],
                                        [t("potr.fact.orderDate"), formatDate(po.orderDate)],
                                        [t("potr.fact.expectedArrival"), formatDate(po.expectedArrival)],
                                        [t("potr.fact.sourceDocument"), po.sourceDocument || "—"],
                                    ];
                                    return (
                                        <div className="space-y-5">
                                            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                                                {facts.map(([label, value]) => (
                                                    <div key={label} className="rounded-xl bg-(--chip)/60 px-3 py-2">
                                                        <dt className="text-[11px] uppercase tracking-wide text-(--ink-soft)">{label}</dt>
                                                        <dd className="mt-0.5 break-words text-sm font-medium">{value}</dd>
                                                    </div>
                                                ))}
                                            </dl>
                                            {po.notes ? <p className="rounded-xl border border-(--line) bg-white px-3 py-2 text-sm text-(--ink-soft)">{po.notes}</p> : null}
                                            <div className="overflow-x-auto rounded-xl border border-(--line)">
                                                <table className="w-full min-w-[640px] border-collapse text-sm">
                                                    <thead className="bg-(--chip) text-start text-xs uppercase tracking-wide text-(--ink-soft)">
                                                        <tr>
                                                            <th className="px-3 py-2">{t("potr.product")}</th>
                                                            <th className="px-3 py-2 text-end">{t("potr.ordered")}</th>
                                                            <th className="px-3 py-2 text-end">{t("potr.received")}</th>
                                                            {canSeePrices ? <th className="px-3 py-2 text-end">{po.currencyCode ? t("potr.withCurrency", { label: t("potr.unitPrice"), currency: po.currencyCode }) : t("potr.unitPrice")}</th> : null}
                                                            {canSeePrices ? <th className="px-3 py-2 text-end">{po.currencyCode ? t("potr.withCurrency", { label: t("potr.subtotal"), currency: po.currencyCode }) : t("potr.subtotal")}</th> : null}
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {po.lines.length === 0 ? (
                                                            <tr>
                                                                <td colSpan={canSeePrices ? 5 : 3} className="px-3 py-6 text-center text-(--ink-soft)">{t("potr.thisOrderHasNo")}</td>
                                                            </tr>
                                                        ) : (
                                                            po.lines.map((line) => (
                                                                <tr key={line.id} className="border-t border-(--line)">
                                                                    <td className="px-3 py-2 font-medium">{line.productName || line.description}</td>
                                                                    <td className="whitespace-nowrap px-3 py-2 text-end">{qty(line.quantity)} {line.uom}</td>
                                                                    <td className={`whitespace-nowrap px-3 py-2 text-end ${line.received >= line.quantity ? "text-emerald-700" : line.received > 0 ? "text-amber-700" : "text-(--ink-soft)"}`}>{qty(line.received)}</td>
                                                                    {canSeePrices ? <td className="whitespace-nowrap px-3 py-2 text-end">{fmtNumber(line.unitPrice, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td> : null}
                                                                    {canSeePrices ? <td className="whitespace-nowrap px-3 py-2 text-end font-medium">{fmtNumber(line.subtotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td> : null}
                                                                </tr>
                                                            ))
                                                        )}
                                                    </tbody>
                                                </table>
                                            </div>
                                            {canSeePrices ? <dl className="ms-auto w-full max-w-xs space-y-1 text-sm">
                                                <div className="flex justify-between"><dt className="text-(--ink-soft)">{t("potr.untaxed")}</dt><dd>{money(po.amountUntaxed)}</dd></div>
                                                <div className="flex justify-between"><dt className="text-(--ink-soft)">{t("potr.tax")}</dt><dd>{money(po.amountTax)}</dd></div>
                                                <div className="flex justify-between border-t border-(--line) pt-1 text-base font-semibold"><dt>{t("potr.total")}</dt><dd>{money(po.amountTotal)}</dd></div>
                                            </dl> : null}
                                        </div>
                                    );
                                })()
                            ) : null}
                        </div>
                    </div>
                </div>
            ) : null}
        </section>
    );
}

function Details({ group, tracking }: { group: BlGroup; tracking: ShipmentTracking | undefined }) {
    const { t } = useI18n();
    const [eventsFor, setEventsFor] = useState<string | null>(null);
    const activeNumber = eventsFor ?? tracking?.containers[0]?.number ?? null;
    const activeContainer = tracking?.containers.find((container) => container.number === activeNumber);

    return (
        <div className="space-y-4 border-t border-(--line) bg-(--chip)/40 p-5">
            <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-sm">
                    <thead>
                        <tr className="text-start text-xs text-(--ink-soft)">
                            <th className="pb-2 pe-3 font-medium">{t("potr.container")}</th>
                            <th className="pb-2 pe-3 font-medium">{t("potr.seal")}</th>
                            <th className="pb-2 font-medium">{t("potr.lastUpdate")}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {containersFor(group, tracking).map((container) => {
                            const live = tracking?.containers.find((entry) => entry.number.toUpperCase() === container.containerNo);
                            return (
                                <tr key={`${container.orderName}-${container.containerNo}`} className="border-t border-(--line) align-top">
                                    <td className="py-2 pe-3 font-medium">{container.containerNo || t("potr.notListed")}</td>
                                    <td className="py-2 pe-3 text-(--ink-soft)">{container.sealNo || "—"}</td>
                                                                        <td className="py-2">
                                        {live?.lastEvent ? (
                                            <>
                                                {plainEvent(live.lastEvent.description)}
                                                <span className="block text-xs text-(--ink-soft)">
                                                    {live.lastEvent.location ? `${live.lastEvent.location} · ` : ""}
                                                    {formatDate(live.lastEvent.datetime, true)}
                                                    {live.lastEvent.isActual ? "" : t("potr.expectedParen")}
                                                </span>
                                            </>
                                        ) : (
                                            <span className="text-(--ink-soft)">—</span>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            <p className="text-xs text-(--ink-soft)">
                B/L {group.blNumber}
                {tracking?.transshipments.length ? t("potr.via", { stops: tracking.transshipments.map((stop) => stop.name).join(", ") }) : ""}
            </p>

            {activeContainer ? (
                <div>
                    <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium">{t("potr.historyFor")}</p>
                        {tracking!.containers.map((container) => (
                            <button
                                key={container.number}
                                type="button"
                                onClick={() => setEventsFor(container.number)}
                                className={`rounded-full border px-2.5 py-0.5 text-xs ${
                                    container.number === activeNumber ? "border-(--brand) bg-(--brand) text-white" : "border-(--line) bg-white"
                                }`}
                            >
                                {container.number}
                            </button>
                        ))}
                    </div>
                    <ol className="mt-3 space-y-3 border-s-2 border-(--line) ps-4">
                        {activeContainer.events.map((event, index) => (
                            <li key={`${event.datetime}-${index}`} className="relative text-sm">
                                <span
                                    className={`absolute -left-[1.4rem] top-1.5 h-2.5 w-2.5 rounded-full ${event.isActual ? "bg-(--brand)" : "border-2 border-(--line) bg-white"}`}
                                />
                                <p className={event.isActual ? "font-medium" : "text-(--ink-soft)"}>{plainEvent(event.description)}</p>
                                <p className="text-xs text-(--ink-soft)">
                                    {event.location ? `${event.location} · ` : ""}
                                    {formatDate(event.datetime, true)}
                                    {event.isActual ? "" : t("potr.expectedDot")}
                                </p>
                            </li>
                        ))}
                    </ol>
                </div>
            ) : null}
        </div>
    );
}

function CarrierPicker({
    carriers,
    disabled,
    onTrack,
}: {
    carriers: TrackingCarrier[];
    disabled: boolean;
    onTrack: (code: string) => void;
}) {
    const { t } = useI18n();
    const [text, setText] = useState("");
    const match = carriers.find((carrier) => carrier.name.toLowerCase() === text.trim().toLowerCase());
    const listId = useId();

    return (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-(--ink)">
            <input
                list={listId}
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={carriers.length ? t("potr.typeTheShippingLine") : t("potr.loadingShippingLines")}
                className="min-w-[14rem] flex-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm"
            />
            <datalist id={listId}>
                {carriers.map((carrier) => (
                    <option key={carrier.code} value={carrier.name} />
                ))}
            </datalist>
            <button
                type="button"
                disabled={!match || disabled}
                onClick={() => match && onTrack(match.code)}
                className="rounded-lg bg-(--brand) px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
                {t("potr.trackWithThisLine")}
            </button>
        </div>
    );
}

/** "Mediterranean Shipping Company (MSC)" → "MSC"; names without a bracket stay as they are. */
function shortCarrier(name: string) {
    const bracket = /\(([^)]+)\)\s*$/.exec(name);
    return bracket ? bracket[1] : name;
}

function Fact({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
    return (
        <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-(--chip) text-(--ink-soft)">{icon}</span>
            <div className="leading-tight">
                <dt className="text-[11px] uppercase tracking-wide text-(--ink-soft)">{label}</dt>
                <dd className="text-sm font-semibold">{value}</dd>
            </div>
        </div>
    );
}

function Headline({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone: "amber" | "sky" | "emerald" | "slate" }) {
    const tones = {
        amber: "bg-amber-100 text-amber-700",
        sky: "bg-sky-100 text-sky-700",
        emerald: "bg-emerald-100 text-emerald-700",
        slate: "bg-slate-100 text-slate-600",
    };
    return (
        <div className="flex items-center gap-3 rounded-2xl border border-(--line) bg-(--card) px-4 py-3">
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tones[tone]}`}>{icon}</span>
            <div>
                <p className="text-2xl font-semibold leading-none">{value}</p>
                <p className="mt-1 text-xs text-(--ink-soft)">{label}</p>
            </div>
        </div>
    );
}
