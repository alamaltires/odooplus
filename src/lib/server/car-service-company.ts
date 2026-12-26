import { getCompanies } from "@/lib/server/odoo-client";
import { getOdooCredentialsFromRequest } from "@/lib/server/auth-helpers";
import { rememberCarServiceCompany } from "@/lib/server/car-service-store";
import type { OdooCredentials } from "@/types/odoo";
import { normalizeCompanyName, type CarServiceConfig } from "@/lib/car-service-types";

/** The Odoo company Car Service works for: the one saved in Config, otherwise found in Odoo by its name. */
export async function resolveCarServiceCompanyId(credentials: OdooCredentials, config: CarServiceConfig): Promise<number> {
    if (config.companyId) return config.companyId;
    const { companies } = await getCompanies(credentials);
    const found = companies.find((company) => normalizeCompanyName(company.name) === normalizeCompanyName(config.companyName));
    if (!found) throw new Error(`The company "${config.companyName}" was not found in Odoo.`);
    return found.id;
}

/** On the first load the company is found in Odoo by name and saved in the config, so later loads never ask Odoo. */
export async function ensureCarServiceCompany(request: Request, config: CarServiceConfig): Promise<CarServiceConfig> {
    if (config.companyId) return config;
    try {
        const { credentials } = await getOdooCredentialsFromRequest(request);
        const { companies } = await getCompanies(credentials);
        const found = companies.find((company) => normalizeCompanyName(company.name) === normalizeCompanyName(config.companyName));
        return found ? await rememberCarServiceCompany(found.id, found.name) : config;
    } catch {
        return config;
    }
}
