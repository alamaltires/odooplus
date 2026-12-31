"use client";

import { useState } from "react";
import { ArrowDown, Package, RotateCcw, Truck } from "lucide-react";
import { useI18n } from "@/lib/i18n/provider";
import { lineColor, type BorderShipment, type ContainerFill, type DeliveryGroup, type TransitLine } from "@/lib/transit-costing";

function ReplayButton({ onClick }: { onClick: () => void }) {
    const { t } = useI18n();
    return (
        <button type="button" onClick={onClick} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-(--line) bg-white px-3 text-xs font-semibold hover:bg-(--chip)">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {t("tc.replay")}
        </button>
    );
}

/** Containers filling up, one product after another, drawn to scale of the container volume. */
export function ContainerLoading({ fills, lines, containerLabel }: { fills: ContainerFill[]; lines: TransitLine[]; containerLabel: string }) {
    const { t, dir, formatNumber } = useI18n();
    const [run, setRun] = useState(0);
    const colorOf = new Map(lines.map((line, index) => [line.id, lineColor(index)]));
    const origin = dir === "rtl" ? "right" : "left";
    // Every piece of cargo appears 0.35s after the previous one, across all containers.
    const delays = new Map<string, number>();
    let count = 0;
    for (const fill of fills) {
        for (let index = 0; index < fill.segments.length; index += 1) {
            delays.set(`${fill.index}-${index}`, count * 0.35);
            count += 1;
        }
    }

    if (fills.length === 0) return <p className="text-sm text-(--ink-soft)">{t("tc.container.empty")}</p>;

    return (
        <div>
            <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-sm font-semibold">{t("tc.container.heading", { type: containerLabel, count: fills.length })}</p>
                <ReplayButton onClick={() => setRun((value) => value + 1)} />
            </div>
            <div className="space-y-4" key={run}>
                {fills.map((fill) => {
                    const percent = fill.capacityCbm > 0 ? Math.min(100, (fill.usedCbm / fill.capacityCbm) * 100) : 0;
                    return (
                        <div key={fill.index}>
                            <div className="mb-1 flex items-baseline justify-between text-xs">
                                <span className="font-semibold">{t("tc.containerN", { n: fill.index + 1 })}</span>
                                <span className={fill.overweight ? "font-semibold text-red-600" : "text-(--ink-soft)"}>
                                    {formatNumber(fill.usedCbm, { maximumFractionDigits: 2 })} / {formatNumber(fill.capacityCbm, { maximumFractionDigits: 0 })} m³ · {formatNumber(percent, { maximumFractionDigits: 0 })}%
                                    {fill.overweight ? ` · ${t("tc.container.overweight")}` : ""}
                                </span>
                            </div>
                            <div className="flex items-stretch gap-1">
                                <div className="relative h-16 flex-1 overflow-hidden rounded-lg border-2 border-neutral-700 bg-neutral-100">
                                    <div
                                        className="pointer-events-none absolute inset-0 z-10"
                                        style={{ backgroundImage: "repeating-linear-gradient(90deg, rgba(0,0,0,.07) 0 2px, transparent 2px 14px)" }}
                                    />
                                    <div className="flex h-full">
                                        {fill.segments.map((segment, index) => {
                                            const width = fill.capacityCbm > 0 ? (segment.cbm / fill.capacityCbm) * 100 : 0;
                                            const style = {
                                                width: `${width}%`,
                                                backgroundColor: colorOf.get(segment.lineId) ?? "#888",
                                                backgroundImage: "repeating-linear-gradient(90deg, rgba(255,255,255,.28) 0 2px, transparent 2px 12px)",
                                                transformOrigin: origin,
                                                animation: `tc-grow 0.7s ease-out ${delays.get(`${fill.index}-${index}`) ?? 0}s both`,
                                            };
                                            return <div key={`${segment.lineId}-${index}`} style={style} title={`${segment.name}: ${formatNumber(segment.cbm, { maximumFractionDigits: 2 })} m³`} />;
                                        })}
                                    </div>
                                </div>
                                <div className="flex w-3 items-center rounded-e-md bg-neutral-700" aria-hidden="true" />
                            </div>
                        </div>
                    );
                })}
            </div>
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                {lines
                    .filter((line) => line.qty > 0)
                    .map((line) => (
                        <li key={line.id} className="inline-flex items-center gap-1.5">
                            <span className="h-3 w-3 rounded-sm" style={{ backgroundColor: colorOf.get(line.id) }} aria-hidden="true" />
                            <span className="max-w-56 truncate">{line.name}</span>
                        </li>
                    ))}
            </ul>
        </div>
    );
}

/** The goods split into border shipments of at most the border limit, then regrouped onto the larger delivery trucks. */
export function DeliverySplit({
    shipments,
    groups,
    borderMaxTons,
    truckLabel,
    truckCapacityTons,
}: {
    shipments: BorderShipment[];
    groups: DeliveryGroup[];
    borderMaxTons: number;
    truckLabel: string;
    truckCapacityTons: number;
}) {
    const { t, dir, formatNumber } = useI18n();
    const [run, setRun] = useState(0);
    const driveName = dir === "rtl" ? "tc-drive-rtl" : "tc-drive";
    const tons = (kg: number) => formatNumber(kg / 1000, { maximumFractionDigits: 1 });

    if (shipments.length === 0) return <p className="text-sm text-(--ink-soft)">{t("tc.split.empty")}</p>;

    const regroupDelay = shipments.length * 0.25 + 0.6;
    return (
        <div>
            <div className="mb-3 flex items-center justify-between gap-2">
                <p className="text-sm font-semibold">{t("tc.split.heading", { n: shipments.length, tons: borderMaxTons })}</p>
                <ReplayButton onClick={() => setRun((value) => value + 1)} />
            </div>
            <div key={run} className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                    {shipments.map((shipment) => {
                        const percent = Math.min(100, (shipment.weightKg / (borderMaxTons * 1000)) * 100);
                        return (
                            <div
                                key={shipment.index}
                                className="rounded-xl border border-(--line) bg-white p-2.5"
                                style={{ animation: `${driveName} 0.55s ease-out ${shipment.index * 0.25}s both` }}
                            >
                                <div className="flex items-center gap-2">
                                    <Truck className="h-5 w-5 shrink-0" style={{ color: lineColor(shipment.index) }} aria-hidden="true" />
                                    <span className="text-xs font-semibold">{t("tc.shipmentN", { n: shipment.index + 1 })}</span>
                                    <span className="ms-auto text-xs tabular-nums text-(--ink-soft)">{tons(shipment.weightKg)} t</span>
                                </div>
                                <div className="mt-2 h-2 overflow-hidden rounded-full bg-(--chip)">
                                    <div className="h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: lineColor(shipment.index), animation: `tc-bar 0.8s ease-out ${shipment.index * 0.25 + 0.3}s both` }} />
                                </div>
                            </div>
                        );
                    })}
                </div>

                <div className="flex flex-col items-center text-(--ink-soft)" style={{ animation: `dash-fade 0.4s ease-out ${regroupDelay - 0.4}s both` }}>
                    <ArrowDown className="h-5 w-5 animate-bounce" aria-hidden="true" />
                    <span className="text-xs">{t("tc.split.regroup", { truck: truckLabel, tons: truckCapacityTons })}</span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                    {groups.map((group) => {
                        const percent = Math.min(100, (group.weightKg / (truckCapacityTons * 1000)) * 100);
                        return (
                            <div key={group.index} className="rounded-2xl border-2 border-neutral-700 bg-white p-3" style={{ animation: `dash-rise 0.5s ease-out ${regroupDelay + group.index * 0.3}s both` }}>
                                <div className="flex items-center gap-2">
                                    <Truck className="h-6 w-6" aria-hidden="true" />
                                    <span className="text-sm font-semibold">{t("tc.truckN", { n: group.index + 1 })}</span>
                                    <span className="ms-auto text-xs tabular-nums text-(--ink-soft)">
                                        {tons(group.weightKg)} / {formatNumber(truckCapacityTons, { maximumFractionDigits: 1 })} t
                                    </span>
                                </div>
                                <div className="mt-2 flex min-h-8 flex-wrap gap-1.5">
                                    {group.shipments.map((shipmentIndex, order) => (
                                        <span
                                            key={shipmentIndex}
                                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-white"
                                            style={{ backgroundColor: lineColor(shipmentIndex), animation: `tc-drop 0.5s ease-out ${regroupDelay + group.index * 0.3 + 0.4 + order * 0.25}s both` }}
                                        >
                                            <Package className="h-3 w-3" aria-hidden="true" />
                                            {t("tc.shipmentN", { n: shipmentIndex + 1 })}
                                        </span>
                                    ))}
                                </div>
                                <div className="mt-2 h-2 overflow-hidden rounded-full bg-(--chip)">
                                    <div className="h-full rounded-full bg-neutral-700" style={{ width: `${percent}%`, animation: `tc-bar 0.9s ease-out ${regroupDelay + group.index * 0.3 + 0.5}s both` }} />
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
