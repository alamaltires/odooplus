"use client";

import { FormEvent, ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { getAuth } from "firebase/auth";
import { ChevronDown, History, KeyRound, Pencil, Plug, Shield, Trash2, UserCheck, UserRound, Users, X, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { getOdooSettings, saveOdooSettings } from "@/lib/firestore-settings";
import { getCustomerTags, getPricelists, getPoTrackingPasswordStatus, getSalesTeams, getSystemOdooSettings, savePoTrackingPassword, saveSandboxOdooSettings, saveSystemOdooSettings } from "@/lib/client-odoo";
import { OdooUserCredentials } from "@/types/odoo";
import { setSandboxMode, useSandboxMode } from "@/lib/sandbox-mode";
import { APP_DEFINITIONS, defaultAppHrefsForRole } from "@/lib/app-permissions";
import { Select2 } from "@/components/select2";
import { ActivityLogSection } from "@/components/activity-log-section";
import { logActivity } from "@/lib/client-activity";
import { useI18n } from "@/lib/i18n/provider";
import type { MessageKey } from "@/lib/i18n/messages/en";
import { NAV_LABEL_KEYS } from "@/lib/i18n/nav";
import { LanguageSwitcher } from "@/components/language-switcher";

type Role = "admin" | "purchase" | "salesperson" | "sales_manager" | "accountant" | "manager" | "store" | "customer_service" | "user";

const ROLE_LABEL_KEYS: Record<Role, MessageKey> = {
    admin: "settings.role.admin",
    purchase: "settings.role.purchase",
    salesperson: "settings.role.salesperson",
    sales_manager: "settings.role.sales_manager",
    accountant: "settings.role.accountant",
    manager: "settings.role.manager",
    store: "settings.role.store",
    customer_service: "settings.role.customer_service",
    user: "settings.role.user",
};

const ROLE_OPTIONS: Array<{ value: Role; label: MessageKey }> = [
    { value: "purchase", label: "settings.roleOpt.purchase" },
    { value: "salesperson", label: "settings.roleOpt.salesperson" },
    { value: "sales_manager", label: "settings.roleOpt.sales_manager" },
    { value: "accountant", label: "settings.roleOpt.accountant" },
    { value: "manager", label: "settings.roleOpt.manager" },
    { value: "store", label: "settings.roleOpt.store" },
    { value: "customer_service", label: "settings.roleOpt.customer_service" },
    { value: "user", label: "settings.roleOpt.user" },
    { value: "admin", label: "settings.roleOpt.admin" },
];

type UserRow = { id: string; email: string; role: Role; createdAt: string | null; enabledApps: string[] | null; salesTeamId: number | null; customerTags: { all: boolean; ids: number[] } | null; allowedPricelistIds: number[] | null; showAllDocuments: boolean; seeAllDocuments: boolean };
type CustomerTag = { id: number; name: string };

const initialState: OdooUserCredentials = {
    username: "",
    password: "",
};

const initialSystemState = { url: "", db: "" };

type SettingsTab = "login" | "connection" | "po" | "users" | "activity";

const SETTINGS_TABS: Array<{ id: SettingsTab; label: MessageKey; icon: LucideIcon; adminOnly: boolean }> = [
    { id: "users", label: "settings.tab.users", icon: Users, adminOnly: true },
    { id: "activity", label: "settings.tab.activity", icon: History, adminOnly: true },
    { id: "login", label: "settings.tab.login", icon: UserRound, adminOnly: false },
    { id: "connection", label: "settings.tab.connection", icon: Plug, adminOnly: true },
    { id: "po", label: "settings.tab.po", icon: KeyRound, adminOnly: true },
];

export default function SettingsPage() {
    const { t } = useI18n();
    const { user, role, impersonate } = useAuth();
    const router = useRouter();
    const [impersonatingId, setImpersonatingId] = useState<string | null>(null);
    // Admins land on Users; everyone else on their own Odoo login (the only tab they have).
    const [selectedTab, setTab] = useState<SettingsTab | null>(null);
    const tab: SettingsTab = selectedTab ?? (role === "admin" ? "users" : "login");
    // Each tab loads its data the first time it is opened, not when the page opens.
    const loadedTabs = useRef(new Set<SettingsTab>());
    const [values, setValues] = useState<OdooUserCredentials>(initialState);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<string | null>(null);

    const [systemValues, setSystemValues] = useState(initialSystemState);
    const [systemLoading, setSystemLoading] = useState(false);
    const [systemSaving, setSystemSaving] = useState(false);
    const [systemMessage, setSystemMessage] = useState<string | null>(null);
    const [sandboxValues, setSandboxValues] = useState({ url: "", db: "" });
    const [sandboxSaved, setSandboxSaved] = useState(false);
    const [sandboxSaving, setSandboxSaving] = useState(false);
    const [sandboxMessage, setSandboxMessage] = useState<string | null>(null);
    const sandboxOn = useSandboxMode();

    const [poPassword, setPoPassword] = useState("");
    const [poPasswordSet, setPoPasswordSet] = useState(false);
    const [poPasswordSaving, setPoPasswordSaving] = useState(false);
    const [poPasswordMessage, setPoPasswordMessage] = useState<string | null>(null);

    const [users, setUsers] = useState<UserRow[]>([]);
    const [usersLoading, setUsersLoading] = useState(false);
    const [usersMessage, setUsersMessage] = useState<string | null>(null);
    const [creatingUser, setCreatingUser] = useState(false);
    const [newUser, setNewUser] = useState({
        email: "",
        password: "",
        role: "purchase" as Role,
    });

    const [permissionsUser, setPermissionsUser] = useState<UserRow | null>(null);
    const [permissionsSelection, setPermissionsSelection] = useState<string[]>([]);
    const [permissionsSalesTeamId, setPermissionsSalesTeamId] = useState("");
    const [customerTags, setCustomerTags] = useState<CustomerTag[]>([]);
    const [tagsLoading, setTagsLoading] = useState(false);
    const [tagsError, setTagsError] = useState<string | null>(null);
    const [tagsAll, setTagsAll] = useState(false);
    const [showAllDocuments, setShowAllDocuments] = useState(false);
    const [seeAllDocuments, setSeeAllDocuments] = useState(false);
    const [tagIds, setTagIds] = useState<number[]>([]);
    const [pricelistOptions, setPricelistOptions] = useState<CustomerTag[]>([]);
    const [pricelistsLoading, setPricelistsLoading] = useState(false);
    const [pricelistsError, setPricelistsError] = useState<string | null>(null);
    const [allowedPricelistIds, setAllowedPricelistIds] = useState<number[]>([]);
    const [salesTeams, setSalesTeams] = useState<Array<{ id: number; name: string }>>([]);
    const [salesTeamsLoading, setSalesTeamsLoading] = useState(false);
    const [salesTeamsError, setSalesTeamsError] = useState<string | null>(null);
    const [permissionsSaving, setPermissionsSaving] = useState(false);
    const [permissionsError, setPermissionsError] = useState<string | null>(null);

    const [editingUser, setEditingUser] = useState<UserRow | null>(null);
    const [editForm, setEditForm] = useState({ email: "", role: "purchase" as Role, password: "" });
    const [editSaving, setEditSaving] = useState(false);
    const [editError, setEditError] = useState<string | null>(null);

    const [deletingUser, setDeletingUser] = useState<UserRow | null>(null);
    const [deleteSaving, setDeleteSaving] = useState(false);
    const [deleteError, setDeleteError] = useState<string | null>(null);

    const getBearerToken = useCallback(async () => {
        const auth = getAuth();
        const current = auth.currentUser;
        if (!current) {
            throw new Error(t("settings.userNotAuthenticated"));
        }

        return current.getIdToken();
    }, [t]);

    const loadUsers = useCallback(async () => {
        setUsersLoading(true);
        setUsersMessage(null);

        try {
            const token = await getBearerToken();
            const response = await fetch("/api/users", {
                headers: {
                    Authorization: `Bearer ${token}`,
                },
            });

            const result = (await response.json()) as {
                users?: UserRow[];
                error?: string;
            };

            if (!response.ok || result.error) {
                throw new Error(result.error ?? t("settings.failedToLoadUsers"));
            }

            setUsers(result.users ?? []);
        } catch (error) {
            setUsersMessage(error instanceof Error ? error.message : t("settings.failedToLoadUsers"));
        } finally {
            setUsersLoading(false);
        }
    }, [getBearerToken, t]);

    useEffect(() => {
        if (!user || loadedTabs.current.has(tab)) return;
        if (tab !== "login" && role !== "admin") return;
        loadedTabs.current.add(tab);

        if (tab === "login") {
            setLoading(true);
            getOdooSettings(user.uid)
                .then((saved) => {
                    if (saved) setValues(saved);
                })
                .catch((error) => setMessage(error instanceof Error ? t("settings.loadFailedWith", { error: error.message }) : t("settings.failedToLoadSettings")))
                .finally(() => setLoading(false));
        } else if (tab === "connection") {
            setSystemLoading(true);
            setSystemMessage(null);
            getSystemOdooSettings()
                .then((data) => {
                    if (data.settings) setSystemValues(data.settings);
                    if (data.sandbox) {
                        setSandboxValues(data.sandbox);
                        setSandboxSaved(true);
                    }
                })
                .catch((error) => setSystemMessage(error instanceof Error ? error.message : t("settings.failedToLoadSystem")))
                .finally(() => setSystemLoading(false));
        } else if (tab === "po") {
            getPoTrackingPasswordStatus()
                .then(setPoPasswordSet)
                .catch(() => undefined);
        } else if (tab === "users") {
            void loadUsers();
        } else if (tab === "activity") {
            // The log's user filter needs the user list, which is otherwise loaded by the Users tab.
            if (!loadedTabs.current.has("users")) {
                loadedTabs.current.add("users");
                void loadUsers();
            }
        }
    }, [tab, user, role, loadUsers, t]);

    async function handleSubmit(event: FormEvent) {
        event.preventDefault();
        if (!user) {
            return;
        }

        setSaving(true);
        setMessage(null);

        try {
            await saveOdooSettings(user.uid, values);
            void logActivity({ action: "Changed their own Odoo login", category: "settings", detail: values.username });
            setMessage(t("settings.msg.saved"));
        } catch (error) {
            setMessage(error instanceof Error ? error.message : t("settings.failedToSaveSettings"));
        } finally {
            setSaving(false);
        }
    }

    async function handleSystemSubmit(event: FormEvent) {
        event.preventDefault();

        setSystemSaving(true);
        setSystemMessage(null);

        try {
            await saveSystemOdooSettings(systemValues);
            setSystemMessage(t("settings.msg.systemSaved"));
        } catch (error) {
            setSystemMessage(error instanceof Error ? error.message : t("settings.failedToSaveSystem"));
        } finally {
            setSystemSaving(false);
        }
    }

    async function handleSandboxSubmit(event: FormEvent) {
        event.preventDefault();
        setSandboxSaving(true);
        setSandboxMessage(null);
        try {
            await saveSandboxOdooSettings(sandboxValues);
            setSandboxSaved(true);
            setSandboxMessage(t("settings.msg.sandboxSaved"));
        } catch (error) {
            setSandboxMessage(error instanceof Error ? error.message : t("settings.failedToSaveThe"));
        } finally {
            setSandboxSaving(false);
        }
    }

    function toggleSandbox(on: boolean) {
        setSandboxMode(on);
        // Reload so nothing loaded from the other system stays on screen.
        window.location.assign("/settings");
    }

    async function handlePoPassword(clear: boolean) {
        setPoPasswordSaving(true);
        setPoPasswordMessage(null);
        try {
            const result = await savePoTrackingPassword(clear ? "" : poPassword);
            setPoPasswordSet(result.isSet);
            setPoPassword("");
            setPoPasswordMessage(result.isSet ? t("settings.poTrackingUpdatePassword2") : t("settings.passwordRemovedPoTracking"));
        } catch (error) {
            setPoPasswordMessage(error instanceof Error ? error.message : t("settings.failedToSaveThe2"));
        } finally {
            setPoPasswordSaving(false);
        }
    }

    async function handleCreateUser(event: FormEvent) {
        event.preventDefault();
        setCreatingUser(true);
        setUsersMessage(null);

        try {
            const token = await getBearerToken();
            const response = await fetch("/api/users", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify(newUser),
            });

            const result = (await response.json()) as { error?: string };
            if (!response.ok || result.error) {
                throw new Error(result.error ?? t("settings.failedToCreateUser"));
            }

            setUsersMessage(t("settings.msg.userCreated"));
            setNewUser({ email: "", password: "", role: "purchase" });
            await loadUsers();
        } catch (error) {
            setUsersMessage(error instanceof Error ? error.message : t("settings.failedToCreateUser"));
        } finally {
            setCreatingUser(false);
        }
    }

    function openPermissions(target: UserRow) {
        setPermissionsUser(target);
        setPermissionsSelection(target.enabledApps ?? defaultAppHrefsForRole(target.role));
        setPermissionsError(null);
        setPermissionsSalesTeamId(target.salesTeamId ? String(target.salesTeamId) : "");
        setTagsAll(target.customerTags?.all === true);
        setShowAllDocuments(target.showAllDocuments);
        setSeeAllDocuments(target.seeAllDocuments);
        setTagIds(target.customerTags?.ids ?? []);
        setAllowedPricelistIds(target.allowedPricelistIds ?? []);
        setPricelistsLoading(true);
        setPricelistsError(null);
        getPricelists({ all: true })
            .then((data) => setPricelistOptions(data.pricelists.map((list) => ({ id: list.id, name: list.currency ? `${list.name} (${list.currency})` : list.name }))))
            .catch((loadError) => setPricelistsError(loadError instanceof Error ? loadError.message : t("settings.failedToLoadPricelists")))
            .finally(() => setPricelistsLoading(false));
        setTagsLoading(true);
        setTagsError(null);
        getCustomerTags()
            .then((data) => {
                setCustomerTags(data.tags);
                // Nothing saved yet: the app has been showing only the "Customer ACT" tag, so start there.
                if (!target.customerTags) {
                    setTagIds(data.tags.filter((tag) => tag.name.trim().toLowerCase() === "customer act").map((tag) => tag.id));
                }
            })
            .catch((loadError) => setTagsError(loadError instanceof Error ? loadError.message : t("settings.failedToLoadCustomer")))
            .finally(() => setTagsLoading(false));

        if (target.role === "sales_manager") {
            setSalesTeamsLoading(true);
            setSalesTeamsError(null);
            getSalesTeams()
                .then((data) => setSalesTeams(data.teams))
                .catch((loadError) =>
                    setSalesTeamsError(loadError instanceof Error ? loadError.message : t("settings.failedToLoadSales"))
                )
                .finally(() => setSalesTeamsLoading(false));
        }
    }

    function togglePermissionApp(href: string) {
        setPermissionsSelection((current) =>
            current.includes(href) ? current.filter((item) => item !== href) : [...current, href]
        );
    }

    async function savePermissions(enabledApps: string[] | null | undefined) {
        if (!permissionsUser) return;

        setPermissionsSaving(true);
        setPermissionsError(null);

        try {
            const token = await getBearerToken();
            const response = await fetch(`/api/users/${permissionsUser.id}`, {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                    enabledApps,
                    customerTags: tagsAll ? { all: true } : tagIds.length > 0 ? { ids: tagIds } : null,
                    allowedPricelistIds: allowedPricelistIds.length > 0 ? allowedPricelistIds : null,
                    showAllDocuments,
                    seeAllDocuments,
                    ...(permissionsUser.role === "sales_manager"
                        ? { salesTeamId: permissionsSalesTeamId ? Number(permissionsSalesTeamId) : null }
                        : {}),
                }),
            });

            const result = (await response.json()) as { error?: string };
            if (!response.ok || result.error) {
                throw new Error(result.error ?? t("settings.failedToUpdatePermissions"));
            }

            setPermissionsUser(null);
            await loadUsers();
        } catch (error) {
            setPermissionsError(error instanceof Error ? error.message : t("settings.failedToUpdatePermissions"));
        } finally {
            setPermissionsSaving(false);
        }
    }

    function openEdit(target: UserRow) {
        setEditingUser(target);
        setEditForm({ email: target.email, role: target.role, password: "" });
        setEditError(null);
    }

    async function handleSaveEdit(event: FormEvent) {
        event.preventDefault();
        if (!editingUser) return;

        setEditSaving(true);
        setEditError(null);

        try {
            const token = await getBearerToken();
            const response = await fetch(`/api/users/${editingUser.id}`, {
                method: "PATCH",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                    email: editForm.email,
                    role: editForm.role,
                    password: editForm.password || undefined,
                }),
            });

            const result = (await response.json()) as { error?: string };
            if (!response.ok || result.error) {
                throw new Error(result.error ?? t("settings.failedToUpdateUser"));
            }

            setEditingUser(null);
            await loadUsers();
        } catch (error) {
            setEditError(error instanceof Error ? error.message : t("settings.failedToUpdateUser"));
        } finally {
            setEditSaving(false);
        }
    }

    async function handleConfirmDelete() {
        if (!deletingUser) return;

        setDeleteSaving(true);
        setDeleteError(null);

        try {
            const token = await getBearerToken();
            const response = await fetch(`/api/users/${deletingUser.id}`, {
                method: "DELETE",
                headers: {
                    Authorization: `Bearer ${token}`,
                },
            });

            const result = (await response.json()) as { error?: string };
            if (!response.ok || result.error) {
                throw new Error(result.error ?? t("settings.failedToDeleteUser"));
            }

            setDeletingUser(null);
            await loadUsers();
        } catch (error) {
            setDeleteError(error instanceof Error ? error.message : t("settings.failedToDeleteUser"));
        } finally {
            setDeleteSaving(false);
        }
    }

    return (
        <section className="max-w-5xl space-y-6">
            <nav className="flex flex-wrap gap-1 rounded-2xl border border-(--line) bg-(--card) p-1.5" aria-label={t("settings.settingsSections")} role="tablist">
                {SETTINGS_TABS.filter((item) => !item.adminOnly || role === "admin").map((item) => {
                    const Icon = item.icon;
                    const active = tab === item.id;
                    return (
                        <button
                            key={item.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setTab(item.id)}
                            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition ${active ? "bg-(--brand) text-white shadow-sm" : "text-(--ink-soft) hover:bg-(--chip) hover:text-(--ink)"}`}
                        >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                            {t(item.label)}
                        </button>
                    );
                })}
            </nav>

            {role === "admin" && tab === "connection" ? (
                <article className="rounded-3xl border border-(--line) bg-(--card) p-6">
                    <h1 className="font-display text-2xl">{t("settings.systemOdooConnection")}</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("settings.theOdooUrlAnd")}
                    </p>

                    <form onSubmit={handleSystemSubmit} className="mt-6 grid gap-4 sm:grid-cols-2">
                        <label className="sm:col-span-2">
                            <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.odooUrl")}</span>
                            <input
                                value={systemValues.url}
                                onChange={(event) => setSystemValues((prev) => ({ ...prev, url: event.target.value }))}
                                placeholder="https://your-odoo-instance.com"
                                required
                                disabled={systemLoading}
                                className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5 disabled:opacity-60"
                            />
                        </label>

                        <label className="sm:col-span-2">
                            <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.database")}</span>
                            <input
                                value={systemValues.db}
                                onChange={(event) => setSystemValues((prev) => ({ ...prev, db: event.target.value }))}
                                required
                                disabled={systemLoading}
                                className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5 disabled:opacity-60"
                            />
                        </label>

                        <button
                            type="submit"
                            disabled={systemSaving || systemLoading}
                            className="sm:col-span-2 rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                        >
                            {systemSaving ? t("settings.saving") : t("settings.saveSystemSettings")}
                        </button>
                    </form>

                    {systemMessage ? <p className="mt-4 text-sm text-(--ink-soft)">{systemMessage}</p> : null}

                </article>
            ) : null}

            {role === "admin" && tab === "connection" ? (
                <article className="mt-6 rounded-3xl border border-violet-200 bg-(--card) p-6">
                    <h2 className="font-display text-2xl">{t("settings.sandboxOdoo")}</h2>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("settings.aTestOdooFor")} <strong>{t("settings.thisBrowserOnly")}</strong> {t("settings.otherUsersKeepWorking")}
                    </p>

                    <form onSubmit={handleSandboxSubmit} className="mt-4 grid gap-4 sm:grid-cols-2">
                        <label className="sm:col-span-2">
                            <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.sandboxOdooUrl")}</span>
                            <input
                                value={sandboxValues.url}
                                onChange={(event) => setSandboxValues((prev) => ({ ...prev, url: event.target.value }))}
                                placeholder="https://your-staging-instance.odoo.com"
                                required
                                className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                            />
                        </label>
                        <label className="sm:col-span-2">
                            <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.sandboxDatabase")}</span>
                            <input
                                value={sandboxValues.db}
                                onChange={(event) => setSandboxValues((prev) => ({ ...prev, db: event.target.value }))}
                                required
                                className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                            />
                        </label>
                        <button
                            type="submit"
                            disabled={sandboxSaving}
                            className="sm:col-span-2 rounded-xl border border-violet-300 bg-violet-50 px-4 py-2.5 font-medium text-violet-800 disabled:cursor-not-allowed disabled:opacity-70"
                        >
                            {sandboxSaving ? t("settings.saving") : t("settings.saveSandboxSettings")}
                        </button>
                    </form>
                    {sandboxMessage ? <p className="mt-3 text-sm text-(--ink-soft)">{sandboxMessage}</p> : null}

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-violet-50 px-4 py-3">
                        <div>
                            <p className="text-sm font-medium">
                                {sandboxOn ? t("settings.usingSandbox") : t("settings.usingLive")}
                            </p>
                            <p className="text-xs text-(--ink-soft)">
                                {sandboxSaved ? t("settings.switchingReloadsThePage") : t("settings.saveTheSandboxUrl")}
                            </p>
                        </div>
                        <button
                            type="button"
                            disabled={!sandboxSaved}
                            onClick={() => toggleSandbox(!sandboxOn)}
                            className={`rounded-xl px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60 ${sandboxOn ? "bg-slate-700" : "bg-violet-600"}`}
                        >
                            {sandboxOn ? t("settings.switchBackToLive") : t("settings.useSandboxInThis")}
                        </button>
                    </div>
                </article>
            ) : null}

            {role === "admin" && tab === "po" ? (
                <article className="rounded-3xl border border-(--line) bg-(--card) p-6">
                    <h2 className="font-display text-2xl">{t("settings.poTrackingUpdatePassword")}</h2>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        {t("settings.poPasswordIntro")} {poPasswordSet ? t("settings.aPasswordIsCurrently") : t("settings.noPasswordIsSet")}
                    </p>
                    <form
                        onSubmit={(event) => {
                            event.preventDefault();
                            void handlePoPassword(false);
                        }}
                        className="mt-4 flex flex-wrap gap-3"
                    >
                        <input
                            type="password"
                            value={poPassword}
                            onChange={(event) => setPoPassword(event.target.value)}
                            placeholder={poPasswordSet ? t("settings.newPassword") : t("settings.password.placeholder")}
                            autoComplete="new-password"
                            className="min-w-60 flex-1 rounded-xl border border-(--line) bg-white px-4 py-2.5"
                        />
                        <button
                            type="submit"
                            disabled={poPasswordSaving || !poPassword}
                            className="rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                        >
                            {poPasswordSaving ? t("settings.saving") : poPasswordSet ? t("settings.changePassword") : t("settings.setPassword")}
                        </button>
                        {poPasswordSet ? (
                            <button
                                type="button"
                                onClick={() => void handlePoPassword(true)}
                                disabled={poPasswordSaving}
                                className="rounded-xl border border-(--line) bg-white px-4 py-2.5 font-medium disabled:opacity-70"
                            >
                                {t("settings.removePassword")}
                            </button>
                        ) : null}
                    </form>
                    {poPasswordMessage ? <p className="mt-4 text-sm text-(--ink-soft)">{poPasswordMessage}</p> : null}
                </article>
            ) : null}

            {tab === "login" ? (
            <article className="rounded-3xl border border-(--line) bg-(--card) p-6">
                <h1 className="font-display text-2xl">{t("settings.yourOdooLogin")}</h1>
                <p className="mt-1 text-sm text-(--ink-soft)">
                    {t("settings.loginIntro")}
                </p>

                <div className="mt-4 max-w-xs">
                    <LanguageSwitcher />
                </div>

                {loading ? <p className="mt-4 text-sm text-(--ink-soft)">{t("settings.loadingYourSavedLogin")}</p> : null}

                <form onSubmit={handleSubmit} className="mt-6 grid gap-4 sm:grid-cols-2">
                    <label>
                        <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.username")}</span>
                        <input
                            value={values.username}
                            onChange={(event) =>
                                setValues((prev) => ({ ...prev, username: event.target.value }))
                            }
                            required
                            className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                        />
                    </label>

                    <label>
                        <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.password")}</span>
                        <input
                            type="password"
                            value={values.password}
                            onChange={(event) =>
                                setValues((prev) => ({ ...prev, password: event.target.value }))
                            }
                            required
                            className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                        />
                    </label>

                    <button
                        type="submit"
                        disabled={saving}
                        className="sm:col-span-2 rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white"
                    >
                        {saving ? t("settings.saving") : t("settings.saveSettings")}
                    </button>
                </form>

                {message ? <p className="mt-4 text-sm text-(--ink-soft)">{message}</p> : null}
            </article>
            ) : null}

            {role === "admin" && tab === "users" ? (
                <article className="rounded-3xl border border-(--line) bg-(--card) p-6">
                    <h2 className="font-display text-2xl">{t("settings.userManagement")}</h2>
                    <p className="mt-1 text-sm text-(--ink-soft)">{t("rx.settingspagetsx700")}</p>

                    <form onSubmit={handleCreateUser} className="mt-5 grid gap-4 md:grid-cols-4">
                        <label className="md:col-span-2">
                            <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.email")}</span>
                            <input
                                type="email"
                                value={newUser.email}
                                onChange={(event) => setNewUser((prev) => ({ ...prev, email: event.target.value }))}
                                required
                                className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                            />
                        </label>
                        <label>
                            <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.password")}</span>
                            <input
                                type="password"
                                value={newUser.password}
                                onChange={(event) => setNewUser((prev) => ({ ...prev, password: event.target.value }))}
                                required
                                minLength={6}
                                className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                            />
                        </label>
                        <label>
                            <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.role")}</span>
                            <Select2
                                value={newUser.role}
                                onChange={(next) => setNewUser((prev) => ({ ...prev, role: next as Role }))}
                                options={ROLE_OPTIONS.map((option) => ({ value: option.value, label: t(option.label) }))}
                            />
                        </label>

                        <button
                            type="submit"
                            disabled={creatingUser}
                            className="md:col-span-4 rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                        >
                            {creatingUser ? t("settings.creatingUser") : t("settings.addUser")}
                        </button>
                    </form>

                    {usersMessage ? <p className="mt-4 text-sm text-(--ink-soft)">{usersMessage}</p> : null}

                    <div className="mt-5 overflow-hidden rounded-xl border border-(--line)">
                        <table className="w-full border-collapse text-start text-sm">
                            <thead className="bg-(--chip) text-(--ink-soft)">
                                <tr>
                                    <th className="px-4 py-3 font-medium">{t("settings.email")}</th>
                                    <th className="px-4 py-3 font-medium">{t("settings.role")}</th>
                                    <th className="px-4 py-3 font-medium">{t("settings.createdAt")}</th>
                                    <th className="px-4 py-3 font-medium">{t("settings.actions")}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {users.map((item) => (
                                    <tr key={item.id} className="border-t border-(--line)">
                                        <td className="px-4 py-3">{item.email || "-"}</td>
                                        <td className="px-4 py-3 uppercase">{t(ROLE_LABEL_KEYS[item.role] ?? "settings.role.user")}</td>
                                        <td className="px-4 py-3">{item.createdAt ? item.createdAt.slice(0, 10) : "-"}</td>
                                        <td className="px-4 py-3">
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setImpersonatingId(item.id);
                                                        setUsersMessage(null);
                                                        impersonate(item.id)
                                                            .then(() => router.push("/dashboard"))
                                                            .catch((error) => setUsersMessage(error instanceof Error ? error.message : t("settings.failedToLogIn")))
                                                            .finally(() => setImpersonatingId(null));
                                                    }}
                                                    disabled={item.id === user?.uid || item.role === "admin" || impersonatingId !== null}
                                                    title={item.role === "admin" ? t("settings.cannotLogInAs") : t("settings.logInAsThis")}
                                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-amber-600 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-40"
                                                >
                                                    <UserCheck className="h-4 w-4" aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => openPermissions(item)}
                                                    title={item.role === "admin" ? t("settings.customerTagsAdminsAlways") : t("settings.manageAppPermissions")}
                                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-(--brand) hover:bg-(--chip) disabled:cursor-not-allowed disabled:opacity-40"
                                                >
                                                    <Shield className="h-4 w-4" aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => openEdit(item)}
                                                    title={t("settings.editUser")}
                                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-(--ink) hover:bg-(--chip)"
                                                >
                                                    <Pencil className="h-4 w-4" aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setDeletingUser(item);
                                                        setDeleteError(null);
                                                    }}
                                                    disabled={item.id === user?.uid}
                                                    title={item.id === user?.uid ? t("settings.youCannotDeleteYour") : t("settings.deleteUser2")}
                                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                                                >
                                                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                                {!usersLoading && users.length === 0 ? (
                                    <tr>
                                        <td className="px-4 py-3 text-(--ink-soft)" colSpan={4}>
                                            {t("settings.noUsersFoundIn")}
                                        </td>
                                    </tr>
                                ) : null}
                                {usersLoading ? (
                                    <tr>
                                        <td className="px-4 py-3 text-(--ink-soft)" colSpan={4}>
                                            {t("settings.loadingUsers")}
                                        </td>
                                    </tr>
                                ) : null}
                            </tbody>
                        </table>
                    </div>
                </article>
            ) : null}

            {role === "admin" && tab === "activity" ? <ActivityLogSection users={users.map((item) => ({ id: item.id, email: item.email }))} /> : null}

            {permissionsUser ? (
                <PermissionsModal
                    target={permissionsUser}
                    selection={permissionsSelection}
                    onToggle={togglePermissionApp}
                    customerTags={customerTags}
                    tagsLoading={tagsLoading}
                    tagsError={tagsError}
                    tagsAll={tagsAll}
                    onTagsAll={setTagsAll}
                    showAllDocuments={showAllDocuments}
                    onShowAllDocuments={setShowAllDocuments}
                    seeAllDocuments={seeAllDocuments}
                    onSeeAllDocuments={setSeeAllDocuments}
                    tagIds={tagIds}
                    onTagIds={setTagIds}
                    pricelists={pricelistOptions}
                    pricelistsLoading={pricelistsLoading}
                    pricelistsError={pricelistsError}
                    allowedPricelistIds={allowedPricelistIds}
                    onAllowedPricelistIds={setAllowedPricelistIds}
                    salesTeamId={permissionsSalesTeamId}
                    onSalesTeamChange={setPermissionsSalesTeamId}
                    salesTeams={salesTeams}
                    salesTeamsLoading={salesTeamsLoading}
                    salesTeamsError={salesTeamsError}
                    saving={permissionsSaving}
                    error={permissionsError}
                    onSave={() => void savePermissions(permissionsUser.role === "admin" ? undefined : permissionsSelection)}
                    onReset={() => void savePermissions(null)}
                    onClose={() => setPermissionsUser(null)}
                />
            ) : null}

            {editingUser ? (
                <EditUserModal
                    target={editingUser}
                    form={editForm}
                    onChange={setEditForm}
                    saving={editSaving}
                    error={editError}
                    onSubmit={handleSaveEdit}
                    onClose={() => setEditingUser(null)}
                />
            ) : null}

            {deletingUser ? (
                <DeleteUserModal
                    target={deletingUser}
                    saving={deleteSaving}
                    error={deleteError}
                    onConfirm={() => void handleConfirmDelete()}
                    onClose={() => setDeletingUser(null)}
                />
            ) : null}
        </section>
    );
}

function ModalShell({
    title,
    subtitle,
    onClose,
    children,
}: {
    title: string;
    subtitle?: string;
    onClose: () => void;
    children: ReactNode;
}) {
    const { t } = useI18n();
    useEffect(() => {
        function onKeyDown(event: KeyboardEvent) {
            if (event.key === "Escape") {
                onClose();
            }
        }
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [onClose]);

    return (
        <div
            className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8"
            onClick={onClose}
        >
            <div
                className="w-full max-w-lg rounded-2xl border border-(--line) bg-(--card) shadow-xl"
                onClick={(event) => event.stopPropagation()}
            >
                <header className="flex items-start justify-between gap-4 border-b border-(--line) px-5 py-4">
                    <div>
                        <h2 className="font-display text-xl">{title}</h2>
                        {subtitle ? <p className="mt-0.5 text-xs text-(--ink-soft)">{subtitle}</p> : null}
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label={t("settings.close")}
                        className="cursor-pointer rounded-lg p-1 text-(--ink-soft) hover:bg-(--chip)"
                    >
                        <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                </header>
                <div className="px-5 py-4">{children}</div>
            </div>
        </div>
    );
}

function PermissionsModal({
    target,
    selection,
    onToggle,
    customerTags,
    tagsLoading,
    tagsError,
    tagsAll,
    onTagsAll,
    showAllDocuments,
    onShowAllDocuments,
    seeAllDocuments,
    onSeeAllDocuments,
    tagIds,
    onTagIds,
    pricelists,
    pricelistsLoading,
    pricelistsError,
    allowedPricelistIds,
    onAllowedPricelistIds,
    salesTeamId,
    onSalesTeamChange,
    salesTeams,
    salesTeamsLoading,
    salesTeamsError,
    saving,
    error,
    onSave,
    onReset,
    onClose,
}: {
    target: UserRow;
    selection: string[];
    onToggle: (href: string) => void;
    customerTags: CustomerTag[];
    tagsLoading: boolean;
    tagsError: string | null;
    tagsAll: boolean;
    onTagsAll: (value: boolean) => void;
    showAllDocuments: boolean;
    onShowAllDocuments: (value: boolean) => void;
    seeAllDocuments: boolean;
    onSeeAllDocuments: (value: boolean) => void;
    tagIds: number[];
    onTagIds: (value: number[]) => void;
    pricelists: CustomerTag[];
    pricelistsLoading: boolean;
    pricelistsError: string | null;
    allowedPricelistIds: number[];
    onAllowedPricelistIds: (value: number[]) => void;
    salesTeamId: string;
    onSalesTeamChange: (value: string) => void;
    salesTeams: Array<{ id: number; name: string }>;
    salesTeamsLoading: boolean;
    salesTeamsError: string | null;
    saving: boolean;
    error: string | null;
    onSave: () => void;
    onReset: () => void;
    onClose: () => void;
}) {
    const { t } = useI18n();
    const isAdmin = target.role === "admin";
    const isOverride = target.enabledApps !== null;

    return (
        <ModalShell title={t("settings.appPermissions")} subtitle={target.email} onClose={onClose}>
            <p className="text-sm text-(--ink-soft)">
                {isAdmin ? (
                    <>{t("settings.adminAllApps", { email: target.email })}</>
                ) : (
                    <>
                        {t("settings.chooseApps", { email: target.email, role: t(ROLE_LABEL_KEYS[target.role] ?? "settings.role.user") })}
                    </>
                )}
            </p>

            <div className="mt-4 space-y-1.5">
                {APP_DEFINITIONS.map((app) => (
                    <label
                        key={app.href}
                        className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-(--chip)"
                    >
                        <input
                            type="checkbox"
                            checked={isAdmin || selection.includes(app.href)}
                            disabled={isAdmin}
                            onChange={() => onToggle(app.href)}
                            className="h-4 w-4 rounded border-(--line)"
                        />
                        <span className="text-sm">{NAV_LABEL_KEYS[app.href] ? t(NAV_LABEL_KEYS[app.href]) : app.label}</span>
                    </label>
                ))}
            </div>

            <TagMultiSelect
                tags={customerTags}
                loading={tagsLoading}
                error={tagsError}
                all={tagsAll}
                onAll={onTagsAll}
                selected={tagIds}
                onSelected={onTagIds}
            />

            <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-(--chip)">
                <input
                    type="checkbox"
                    checked={seeAllDocuments}
                    onChange={(event) => onSeeAllDocuments(event.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-(--line)"
                />
                <span className="text-sm">
                    <span className="font-medium">{t("settings.seeAllDocuments")}</span>
                    <span className="mt-0.5 block text-xs text-(--ink-soft)">
                        {t("settings.forCustomerServiceOn")}
                    </span>
                </span>
            </label>

            <label className="mt-2 flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-(--chip)">
                <input
                    type="checkbox"
                    checked={showAllDocuments}
                    onChange={(event) => onShowAllDocuments(event.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-(--line)"
                />
                <span className="text-sm">
                    <span className="font-medium">{t("settings.includeUnassigned")}</span>
                    <span className="mt-0.5 block text-xs text-(--ink-soft)">
                        {t("settings.forSalespersonAccountsOff")}
                    </span>
                </span>
            </label>

            <TagMultiSelect
                label={t("settings.allowedPricelists")}
                allLabel={t("settings.allPricelists")}
                defaultLabel={t("settings.allPricelistsNoLimit")}
                noun="pricelists"
                hideAll
                tags={pricelists}
                loading={pricelistsLoading}
                error={pricelistsError}
                all={false}
                onAll={() => undefined}
                selected={allowedPricelistIds}
                onSelected={onAllowedPricelistIds}
            />

            {target.role === "sales_manager" ? (
                <div className="mt-4">
                    <span className="mb-1 block text-sm font-medium">{t("settings.salesTeam")}</span>
                    <Select2
                        value={salesTeamId}
                        onChange={onSalesTeamChange}
                        options={[
                            { value: "", label: t("settings.allSalespeople") },
                            ...salesTeams.map((team) => ({ value: String(team.id), label: team.name })),
                        ]}
                        loading={salesTeamsLoading}
                        placeholder={t("settings.allSalespeopleNoTeam")}
                    />
                    <p className="mt-1 text-xs text-(--ink-soft)">{t("rx.settingspagetsx1110")}</p>
                    {salesTeamsError ? <p className="mt-1 text-xs text-red-600">{salesTeamsError}</p> : null}
                </div>
            ) : null}

            {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <button
                    type="button"
                    onClick={onSave}
                    disabled={saving}
                    className="rounded-xl bg-(--brand) px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                >
                    {saving ? t("settings.saving") : t("settings.savePermissions")}
                </button>
                <button
                    type="button"
                    onClick={onReset}
                    disabled={saving || !isOverride || isAdmin}
                    title={isOverride ? t("settings.revertToTheRole") : t("settings.alreadyUsingRoleDefaults")}
                    className="rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink) disabled:cursor-not-allowed disabled:opacity-50"
                >
                    {t("settings.resetToRoleDefault")}
                </button>
            </div>
        </ModalShell>
    );
}

function TagMultiSelect({
    tags,
    loading,
    error,
    all,
    onAll,
    selected,
    onSelected,
    label: labelProp,
    allLabel: allLabelProp,
    defaultLabel: defaultLabelProp,
    noun = "tags",
    hideAll = false,
}: {
    label?: string;
    allLabel?: string;
    defaultLabel?: string;
    noun?: "tags" | "pricelists";
    /** No "all" checkbox: an empty selection already means everything. */
    hideAll?: boolean;
    tags: CustomerTag[];
    loading: boolean;
    error: string | null;
    all: boolean;
    onAll: (value: boolean) => void;
    selected: number[];
    onSelected: (value: number[]) => void;
}) {
    const { t, tn } = useI18n();
    const label = labelProp ?? t("settings.customerTags");
    const allLabel = allLabelProp ?? t("settings.allCustomers");
    const defaultLabel = defaultLabelProp ?? t("settings.defaultCustomerAct");
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState("");
    const rootRef = useRef<HTMLDivElement>(null);
    const query = search.trim().toLowerCase();
    const shown = tags.filter((tag) => !query || tag.name.toLowerCase().includes(query));
    const selectedTags = tags.filter((tag) => selected.includes(tag.id));

    useEffect(() => {
        if (!open) return;
        const onDown = (event: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
        };
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") setOpen(false);
        };
        document.addEventListener("mousedown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("mousedown", onDown);
            document.removeEventListener("keydown", onKey);
        };
    }, [open]);

    const toggle = (id: number) => onSelected(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]);

    return (
        <div className="mt-4" ref={rootRef}>
            <span className="mb-1 block text-sm font-medium">{label}</span>
            <div className="relative">
                <button
                    type="button"
                    onClick={() => setOpen((current) => !current)}
                    aria-expanded={open}
                    className="flex min-h-10 w-full items-center justify-between gap-2 rounded-xl border border-(--line) bg-white px-3 py-1.5 text-start text-sm"
                >
                    <span className="flex min-w-0 flex-wrap gap-1">
                        {all ? (
                            <span className="rounded-full bg-(--chip) px-2 py-0.5 text-xs font-medium">{allLabel}</span>
                        ) : selectedTags.length > 0 ? (
                            selectedTags.map((tag) => (
                                <span key={tag.id} className="rounded-full bg-(--chip) px-2 py-0.5 text-xs font-medium">
                                    {tag.name}
                                </span>
                            ))
                        ) : (
                            <span className="text-(--ink-soft)">{loading ? t(`settings.ms.${noun}.loading` as MessageKey) : defaultLabel}</span>
                        )}
                    </span>
                    <ChevronDown className={`h-4 w-4 shrink-0 text-(--ink-soft) transition ${open ? "rotate-180" : ""}`} />
                </button>
                {open ? (
                    <div className="absolute z-20 mt-1 w-full rounded-xl border border-(--line) bg-white shadow-lg">
                        {hideAll ? null : (
                            <label className="flex cursor-pointer items-center gap-2.5 border-b border-(--line) px-3 py-2 hover:bg-(--chip)">
                                <input type="checkbox" checked={all} onChange={(event) => onAll(event.target.checked)} className="h-4 w-4 rounded border-(--line)" />
                                <span className="text-sm font-medium">{t("settings.allCustomersEveryTag")}</span>
                            </label>
                        )}
                        {all ? null : (
                            <>
                                <input
                                    value={search}
                                    onChange={(event) => setSearch(event.target.value)}
                                    placeholder={t(`settings.ms.${noun}.search` as MessageKey)}
                                    className="w-full border-b border-(--line) bg-transparent px-3 py-2 text-sm outline-none"
                                    autoFocus
                                />
                                <div className="max-h-52 overflow-y-auto p-1.5">
                                    {loading ? <p className="px-2 py-1.5 text-sm text-(--ink-soft)">{t(`settings.ms.${noun}.loading` as MessageKey)}</p> : null}
                                    {!loading && shown.length === 0 ? <p className="px-2 py-1.5 text-sm text-(--ink-soft)">{t(`settings.ms.${noun}.none` as MessageKey)}</p> : null}
                                    {shown.map((tag) => (
                                        <label key={tag.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-(--chip)">
                                            <input type="checkbox" checked={selected.includes(tag.id)} onChange={() => toggle(tag.id)} className="h-4 w-4 rounded border-(--line)" />
                                            <span className="text-sm">{tag.name}</span>
                                        </label>
                                    ))}
                                </div>
                            </>
                        )}
                        <div className="flex justify-end border-t border-(--line) px-3 py-1.5">
                            <button type="button" onClick={() => setOpen(false)} className="text-sm font-medium text-(--brand)">
                                {t("settings.done")}
                            </button>
                        </div>
                    </div>
                ) : null}
            </div>
            <p className="mt-1 text-xs text-(--ink-soft)">
                {hideAll
                    ? selected.length > 0
                        ? tn("settings.pricelistLimit", selected.length)
                        : t("settings.nothingSelectedThisUser")
                    : all
                    ? t("settings.thisUserSeesAll")
                    : selected.length > 0
                      ? tn("settings.tagLimit", selected.length)
                      : t("settings.nothingSelectedTag")}
            </p>
            {error ? <p className="mt-1 text-xs text-red-600">{error}</p> : null}
        </div>
    );
}

function EditUserModal({
    target,
    form,
    onChange,
    saving,
    error,
    onSubmit,
    onClose,
}: {
    target: UserRow;
    form: { email: string; role: Role; password: string };
    onChange: (next: { email: string; role: Role; password: string }) => void;
    saving: boolean;
    error: string | null;
    onSubmit: (event: FormEvent) => void;
    onClose: () => void;
}) {
    const { t } = useI18n();
    return (
        <ModalShell title={t("settings.editUser2")} subtitle={target.email} onClose={onClose}>
            <form onSubmit={onSubmit} className="space-y-4">
                <label className="block">
                    <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.email")}</span>
                    <input
                        type="email"
                        value={form.email}
                        onChange={(event) => onChange({ ...form, email: event.target.value })}
                        required
                        className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                    />
                </label>

                <label className="block">
                    <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.role")}</span>
                    <Select2
                        value={form.role}
                        onChange={(next) => onChange({ ...form, role: next as Role })}
                        options={ROLE_OPTIONS.map((option) => ({ value: option.value, label: t(option.label) }))}
                    />
                </label>

                <label className="block">
                    <span className="mb-1 block text-sm text-(--ink-soft)">{t("settings.newPasswordOptional")}</span>
                    <input
                        type="password"
                        value={form.password}
                        onChange={(event) => onChange({ ...form, password: event.target.value })}
                        minLength={6}
                        placeholder={t("settings.leaveBlankToKeep")}
                        className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                    />
                </label>

                {error ? <p className="text-sm text-red-600">{error}</p> : null}

                <button
                    type="submit"
                    disabled={saving}
                    className="w-full rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                >
                    {saving ? t("settings.saving") : t("settings.saveChanges")}
                </button>
            </form>
        </ModalShell>
    );
}

function DeleteUserModal({
    target,
    saving,
    error,
    onConfirm,
    onClose,
}: {
    target: UserRow;
    saving: boolean;
    error: string | null;
    onConfirm: () => void;
    onClose: () => void;
}) {
    const { t } = useI18n();
    return (
        <ModalShell title={t("settings.deleteUser")} onClose={onClose}>
            <p className="text-sm">
                {t("settings.confirmDelete", { email: target.email })}
            </p>

            {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

            <div className="mt-5 flex items-center gap-2.5">
                <button
                    type="button"
                    onClick={onConfirm}
                    disabled={saving}
                    className="rounded-xl bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                >
                    {saving ? t("settings.deleting") : t("settings.deleteUser")}
                </button>
                <button
                    type="button"
                    onClick={onClose}
                    disabled={saving}
                    className="rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink)"
                >
                    {t("settings.cancel")}
                </button>
            </div>
        </ModalShell>
    );
}
