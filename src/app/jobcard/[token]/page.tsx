"use client";

import { use, useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { JobCard } from "@/components/car-service/job-card";
import type { PublicJobOrder } from "@/lib/server/car-service-store";

/** Public job card page: opened from the WhatsApp link (customer) or the Print button (staff). No sign-in. */
export default function PublicJobCardPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ print?: string }> }) {
    const { token } = use(params);
    const { print } = use(searchParams);
    const [order, setOrder] = useState<PublicJobOrder | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        fetch(`/api/car-service/public/${token}`)
            .then(async (response) => {
                const data = (await response.json()) as { order?: PublicJobOrder; error?: string };
                if (!response.ok || !data.order) throw new Error(data.error ?? "This job card was not found.");
                if (!cancelled) setOrder(data.order);
            })
            .catch((err) => !cancelled && setError(err instanceof Error ? err.message : "Could not load this job card."));
        return () => {
            cancelled = true;
        };
    }, [token]);

    // Opened with ?print=1 from the app: open the print dialog once the card is on screen.
    useEffect(() => {
        if (order && print === "1") {
            const timer = window.setTimeout(() => window.print(), 400);
            return () => window.clearTimeout(timer);
        }
    }, [order, print]);

    if (error) return <p className="p-8 text-center text-sm">{error}</p>;
    if (!order) return <p className="p-8 text-center text-sm">Loading...</p>;

    return (
        <main className="min-h-screen bg-neutral-100 py-4 print:bg-white print:py-0">
            <div className="mx-auto mb-3 flex max-w-3xl justify-end px-4 print:hidden">
                <button type="button" onClick={() => window.print()} className="inline-flex h-12 items-center gap-2 rounded-xl bg-(--brand) px-5 text-sm font-semibold text-white">
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    Print / Save PDF
                </button>
            </div>
            <JobCard order={order} />
        </main>
    );
}
