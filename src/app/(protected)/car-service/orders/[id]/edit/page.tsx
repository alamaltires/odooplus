"use client";

import { use, useEffect, useState } from "react";
import { JobWizard } from "@/components/car-service/job-wizard";
import { getJobOrder } from "@/lib/client-car-service";
import { useI18n } from "@/lib/i18n/provider";
import type { JobOrder } from "@/lib/car-service-types";

export default function EditJobOrderPage({ params }: { params: Promise<{ id: string }> }) {
    const { t } = useI18n();
    const { id } = use(params);
    const [order, setOrder] = useState<JobOrder | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        getJobOrder(id)
            .then((data) => !cancelled && setOrder(data.order))
            .catch((err) => !cancelled && setError(err instanceof Error ? err.message : t("cs.e.loadFailed")));
        return () => {
            cancelled = true;
        };
    }, [id, t]);

    if (error) return <p className="text-sm text-red-600">{error}</p>;
    if (!order) return <p className="text-sm text-(--ink-soft)">{t("common.loading")}</p>;
    if (order.odoo) return <p className="text-sm">{t("cs.e.converted", { name: order.odoo.name })}</p>;
    return <JobWizard order={order} />;
}
