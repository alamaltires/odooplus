import { redirect } from "next/navigation";

/** Pending Orders is switched off (see `DISABLED_APP_PREFIXES`): every page under it goes back to the dashboard. */
export default function PendingOrdersDisabledLayout() {
    redirect("/dashboard");
}
