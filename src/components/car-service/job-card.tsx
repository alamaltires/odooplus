import { formatMoney, JOB_STATUSES } from "@/lib/car-service-types";
import type { PublicJobOrder } from "@/lib/server/car-service-store";

const resultLabel = (result: string) => (result === "ok" ? "OK" : result === "attention" ? "Needs attention" : result === "na" ? "N/A" : "-");

/** The job card as the customer sees it and as it prints (A4 or phone). Pure markup, no app chrome. */
export function JobCard({ order }: { order: PublicJobOrder }) {
    const status = JOB_STATUSES.find((item) => item.value === order.status)?.label ?? order.status;
    const lines = [
        ...order.services.map((line) => ({ key: `s-${line.serviceId}`, label: line.label, qty: line.qty, price: line.price })),
        ...order.tires.map((line, index) => ({ key: `t-${line.productId}-${index}`, label: line.name, qty: line.qty, price: line.price })),
    ];
    const flagged = order.checks.filter((check) => check.result === "attention");
    const after = new Map((order.postChecks ?? []).map((check) => [check.id, check.result]));

    return (
        <article className="mx-auto w-full max-w-3xl bg-white p-5 text-[15px] text-black print:max-w-none print:p-0 sm:p-8">
            <header className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-black pb-4">
                <div>
                    <h1 className="text-xl font-bold leading-tight">{order.shop.companyName || order.shop.name}</h1>
                    {order.shop.companyName && order.shop.companyName !== order.shop.name ? <p className="text-sm font-semibold">{order.shop.name}</p> : null}
                    {order.shop.address ? <p className="text-sm">{order.shop.address}</p> : null}
                    <p className="text-sm">
                        {[order.shop.phone && `Tel ${order.shop.phone}`, order.shop.trn && `TRN ${order.shop.trn}`].filter(Boolean).join("  ·  ")}
                    </p>
                </div>
                <div className="text-right">
                    <p className="text-2xl font-bold">JOB CARD</p>
                    <p className="font-semibold">{order.number}</p>
                    <p className="text-sm">{new Date(order.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</p>
                    <p className="text-sm">Status: {status}</p>
                </div>
            </header>

            <section className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                    <h2 className="mb-1 text-xs font-bold uppercase tracking-wide">Customer</h2>
                    <p className="font-semibold">{order.customer.name}</p>
                    <p>+{order.customer.phone}</p>
                </div>
                <div>
                    <h2 className="mb-1 text-xs font-bold uppercase tracking-wide">Vehicle</h2>
                    <p className="text-lg font-bold">{order.vehicle.plate}</p>
                    <p>{[order.vehicle.make, order.vehicle.model, order.vehicle.year].filter(Boolean).join(" ") || "-"}</p>
                    {order.vehicle.odometer !== null ? <p>Odometer: {order.vehicle.odometer.toLocaleString()} km</p> : null}
                </div>
            </section>

            <section className="mt-5">
                <h2 className="mb-1 text-xs font-bold uppercase tracking-wide">Work done</h2>
                {lines.length === 0 ? (
                    <p className="text-sm">No lines.</p>
                ) : (
                    <table className="w-full border-collapse text-sm">
                        <thead>
                            <tr className="border-b border-black text-left">
                                <th className="py-1.5 pr-2">Item</th>
                                <th className="w-12 py-1.5 text-right">Qty</th>
                                <th className="w-24 py-1.5 text-right">Price</th>
                                <th className="w-28 py-1.5 text-right">Total</th>
                            </tr>
                        </thead>
                        <tbody>
                            {lines.map((line) => (
                                <tr key={line.key} className="border-b border-neutral-300 align-top">
                                    <td className="py-1.5 pr-2">{line.label}</td>
                                    <td className="py-1.5 text-right tabular-nums">{line.qty}</td>
                                    <td className="py-1.5 text-right tabular-nums">{formatMoney(line.price)}</td>
                                    <td className="py-1.5 text-right tabular-nums">{formatMoney(line.qty * line.price)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
                <dl className="ml-auto mt-3 w-full max-w-xs space-y-1 text-sm">
                    <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">AED {formatMoney(order.totals.subtotal)}</dd></div>
                    <div className="flex justify-between"><dt>VAT {order.totals.vatPercent}%</dt><dd className="tabular-nums">AED {formatMoney(order.totals.vat)}</dd></div>
                    <div className="flex justify-between border-t border-black pt-1 text-base font-bold"><dt>Total</dt><dd className="tabular-nums">AED {formatMoney(order.totals.total)}</dd></div>
                </dl>
            </section>

            {order.checks.length > 0 || after.size > 0 ? (
                <section className="mt-5">
                    <h2 className="mb-1 text-xs font-bold uppercase tracking-wide">Inspection</h2>
                    <table className="w-full border-collapse text-sm">
                        <thead>
                            <tr className="border-b border-black text-left">
                                <th className="py-1">Check</th>
                                <th className="w-28 py-1">Before</th>
                                {after.size > 0 ? <th className="w-28 py-1">After</th> : null}
                            </tr>
                        </thead>
                        <tbody>
                            {(order.checks.length > 0 ? order.checks : (order.postChecks ?? []).map((check) => ({ ...check, result: "" as const }))).map((check) => (
                                <tr key={check.id} className="border-b border-neutral-200">
                                    <td className="py-0.5">{check.label}</td>
                                    <td className={`py-0.5 ${check.result === "attention" ? "font-bold" : ""}`}>{resultLabel(check.result)}</td>
                                    {after.size > 0 ? <td className={`py-0.5 ${after.get(check.id) === "attention" ? "font-bold" : ""}`}>{resultLabel(after.get(check.id) ?? "")}</td> : null}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {flagged.length > 0 && after.size === 0 ? <p className="mt-1 text-sm font-semibold">Please note: {flagged.map((check) => check.label).join(", ")} need attention.</p> : null}
                </section>
            ) : null}

            {order.notes ? (
                <section className="mt-5">
                    <h2 className="mb-1 text-xs font-bold uppercase tracking-wide">Notes</h2>
                    <p className="whitespace-pre-wrap text-sm">{order.notes}</p>
                </section>
            ) : null}

            {order.nextServiceDate || order.nextServiceKm ? (
                <p className="mt-5 rounded-lg border border-black p-2 text-sm">
                    Next service: {[order.nextServiceDate && new Date(`${order.nextServiceDate}T00:00:00`).toLocaleDateString("en-GB", { dateStyle: "medium" }), order.nextServiceKm && `at ${order.nextServiceKm.toLocaleString()} km`].filter(Boolean).join(" or ")}
                </p>
            ) : null}

            <footer className="mt-8 grid grid-cols-2 gap-8 text-sm">
                <div className="border-t border-black pt-1">
                    <p>Opened by: {order.technician}</p>
                    {order.completedBy ? <p>Completed by: {order.completedBy}</p> : null}
                </div>
                <div className="border-t border-black pt-1">Customer signature</div>
            </footer>
        </article>
    );
}
