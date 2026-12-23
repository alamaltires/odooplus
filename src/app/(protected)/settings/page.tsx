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
import { Select2, type Select2Option } from "@/components/select2";
import { ActivityLogSection } from "@/components/activity-log-section";
import { logActivity } from "@/lib/client-activity";

type Role = "admin" | "purchase" | "salesperson" | "sales_manager" | "accountant" | "manager" | "store" | "customer_service" | "user";

const ROLE_LABELS: Record<Role, string> = {
    admin: "admin",
    purchase: "purchase",
    salesperson: "salesperson",
    sales_manager: "sales manager",
    accountant: "accountant",
    manager: "manager",
    store: "store",
    customer_service: "customer service",
    user: "user (sales orders only)",
};

const ROLE_OPTIONS: Select2Option[] = [
    { value: "purchase", label: "Purchase" },
    { value: "salesperson", label: "Salesperson" },
    { value: "sales_manager", label: "Sales Manager" },
    { value: "accountant", label: "Accountant" },
    { value: "manager", label: "Manager" },
    { value: "store", label: "Store" },
    { value: "customer_service", label: "Customer Service" },
    { value: "user", label: "User (Fast Orders only)" },
    { value: "admin", label: "Admin" },
];

type UserRow = { id: string; email: string; role: Role; createdAt: string | null; enabledApps: string[] | null; salesTeamId: number | null; customerTags: { all: boolean; ids: number[] } | null; allowedPricelistIds: number[] | null; showAllDocuments: boolean; seeAllDocuments: boolean };
type CustomerTag = { id: number; name: string };

const initialState: OdooUserCredentials = {
    username: "",
    password: "",
};

const initialSystemState = { url: "", db: "" };

type SettingsTab = "login" | "connection" | "po" | "users" | "activity";

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string; icon: LucideIcon; adminOnly: boolean }> = [
    { id: "users", label: "Users", icon: Users, adminOnly: true },
    { id: "activity", label: "Activity Log", icon: History, adminOnly: true },
    { id: "login", label: "My Odoo Login", icon: UserRound, adminOnly: false },
    { id: "connection", label: "Odoo Connection", icon: Plug, adminOnly: true },
    { id: "po", label: "PO Tracking Password", icon: KeyRound, adminOnly: true },
];

export default function SettingsPage() {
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
            throw new Error("User not authenticated");
        }

        return current.getIdToken();
    }, []);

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
                throw new Error(result.error ?? "Failed to load users.");
            }

            setUsers(result.users ?? []);
        } catch (error) {
            setUsersMessage(error instanceof Error ? error.message : "Failed to load users.");
        } finally {
            setUsersLoading(false);
        }
    }, [getBearerToken]);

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
                .catch((error) => setMessage(error instanceof Error ? `Failed to load settings: ${error.message}` : "Failed to load settings."))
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
                .catch((error) => setSystemMessage(error instanceof Error ? error.message : "Failed to load system settings."))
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
    }, [tab, user, role, loadUsers]);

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
            setMessage("Settings saved successfully.");
        } catch (error) {
            setMessage(error instanceof Error ? error.message : "Failed to save settings.");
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
            setSystemMessage("System Odoo connection saved successfully.");
        } catch (error) {
            setSystemMessage(error instanceof Error ? error.message : "Failed to save system settings.");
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
            setSandboxMessage("Sandbox connection saved.");
        } catch (error) {
            setSandboxMessage(error instanceof Error ? error.message : "Failed to save the sandbox settings.");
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
            setPoPasswordMessage(result.isSet ? "PO Tracking update password saved." : "Password removed — PO Tracking updates are no longer protected.");
        } catch (error) {
            setPoPasswordMessage(error instanceof Error ? error.message : "Failed to save the password.");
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
                throw new Error(result.error ?? "Failed to create user.");
            }

            setUsersMessage("User created successfully.");
            setNewUser({ email: "", password: "", role: "purchase" });
            await loadUsers();
        } catch (error) {
            setUsersMessage(error instanceof Error ? error.message : "Failed to create user.");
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
            .catch((loadError) => setPricelistsError(loadError instanceof Error ? loadError.message : "Failed to load pricelists."))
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
            .catch((loadError) => setTagsError(loadError instanceof Error ? loadError.message : "Failed to load customer tags."))
            .finally(() => setTagsLoading(false));

        if (target.role === "sales_manager") {
            setSalesTeamsLoading(true);
            setSalesTeamsError(null);
            getSalesTeams()
                .then((data) => setSalesTeams(data.teams))
                .catch((loadError) =>
                    setSalesTeamsError(loadError instanceof Error ? loadError.message : "Failed to load sales teams.")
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
                throw new Error(result.error ?? "Failed to update permissions.");
            }

            setPermissionsUser(null);
            await loadUsers();
        } catch (error) {
            setPermissionsError(error instanceof Error ? error.message : "Failed to update permissions.");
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
                throw new Error(result.error ?? "Failed to update user.");
            }

            setEditingUser(null);
            await loadUsers();
        } catch (error) {
            setEditError(error instanceof Error ? error.message : "Failed to update user.");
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
                throw new Error(result.error ?? "Failed to delete user.");
            }

            setDeletingUser(null);
            await loadUsers();
        } catch (error) {
            setDeleteError(error instanceof Error ? error.message : "Failed to delete user.");
        } finally {
            setDeleteSaving(false);
        }
    }

    return (
        <section className="max-w-5xl space-y-6">
            <nav className="flex flex-wrap gap-1 rounded-2xl border border-(--line) bg-(--card) p-1.5" aria-label="Settings sections" role="tablist">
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
                            {item.label}
                        </button>
                    );
                })}
            </nav>

            {role === "admin" && tab === "connection" ? (
                <article className="rounded-3xl border border-(--line) bg-(--card) p-6">
                    <h1 className="font-display text-2xl">System Odoo Connection</h1>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        The Odoo URL and Database are shared by every user in this app — set them once here. Each
                        user still logs in with their own username and password below.
                    </p>

                    <form onSubmit={handleSystemSubmit} className="mt-6 grid gap-4 sm:grid-cols-2">
                        <label className="sm:col-span-2">
                            <span className="mb-1 block text-sm text-(--ink-soft)">Odoo URL</span>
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
                            <span className="mb-1 block text-sm text-(--ink-soft)">Database</span>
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
                            {systemSaving ? "Saving..." : "Save System Settings"}
                        </button>
                    </form>

                    {systemMessage ? <p className="mt-4 text-sm text-(--ink-soft)">{systemMessage}</p> : null}

                </article>
            ) : null}

            {role === "admin" && tab === "connection" ? (
                <article className="mt-6 rounded-3xl border border-violet-200 bg-(--card) p-6">
                    <h2 className="font-display text-2xl">Sandbox Odoo</h2>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        A test Odoo (for example an odoo.sh staging branch) you can switch to for testing. It is a switch
                        in <strong>this browser only</strong> — other users keep working on the live system, and it only
                        works for admins. Accounts sign in to the sandbox with the same Odoo username and password they
                        already saved, and you can also use it while logged in as another user.
                    </p>

                    <form onSubmit={handleSandboxSubmit} className="mt-4 grid gap-4 sm:grid-cols-2">
                        <label className="sm:col-span-2">
                            <span className="mb-1 block text-sm text-(--ink-soft)">Sandbox Odoo URL</span>
                            <input
                                value={sandboxValues.url}
                                onChange={(event) => setSandboxValues((prev) => ({ ...prev, url: event.target.value }))}
                                placeholder="https://your-staging-instance.odoo.com"
                                required
                                className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                            />
                        </label>
                        <label className="sm:col-span-2">
                            <span className="mb-1 block text-sm text-(--ink-soft)">Sandbox Database</span>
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
                            {sandboxSaving ? "Saving..." : "Save Sandbox Settings"}
                        </button>
                    </form>
                    {sandboxMessage ? <p className="mt-3 text-sm text-(--ink-soft)">{sandboxMessage}</p> : null}

                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-violet-50 px-4 py-3">
                        <div>
                            <p className="text-sm font-medium">
                                This browser is using: {sandboxOn ? "the Sandbox Odoo" : "the live Odoo"}
                            </p>
                            <p className="text-xs text-(--ink-soft)">
                                {sandboxSaved ? "Switching reloads the page." : "Save the sandbox URL and database first."}
                            </p>
                        </div>
                        <button
                            type="button"
                            disabled={!sandboxSaved}
                            onClick={() => toggleSandbox(!sandboxOn)}
                            className={`rounded-xl px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60 ${sandboxOn ? "bg-slate-700" : "bg-violet-600"}`}
                        >
                            {sandboxOn ? "Switch back to live" : "Use sandbox in this browser"}
                        </button>
                    </div>
                </article>
            ) : null}

            {role === "admin" && tab === "po" ? (
                <article className="rounded-3xl border border-(--line) bg-(--card) p-6">
                    <h2 className="font-display text-2xl">PO Tracking Update Password</h2>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        Updating shipment tracking uses paid API requests. Set a password that users must enter before
                        they can update. {poPasswordSet ? "A password is currently set." : "No password is set, so anyone can update."}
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
                            placeholder={poPasswordSet ? "New password" : "Password"}
                            autoComplete="new-password"
                            className="min-w-60 flex-1 rounded-xl border border-(--line) bg-white px-4 py-2.5"
                        />
                        <button
                            type="submit"
                            disabled={poPasswordSaving || !poPassword}
                            className="rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                        >
                            {poPasswordSaving ? "Saving..." : poPasswordSet ? "Change password" : "Set password"}
                        </button>
                        {poPasswordSet ? (
                            <button
                                type="button"
                                onClick={() => void handlePoPassword(true)}
                                disabled={poPasswordSaving}
                                className="rounded-xl border border-(--line) bg-white px-4 py-2.5 font-medium disabled:opacity-70"
                            >
                                Remove password
                            </button>
                        ) : null}
                    </form>
                    {poPasswordMessage ? <p className="mt-4 text-sm text-(--ink-soft)">{poPasswordMessage}</p> : null}
                </article>
            ) : null}

            {tab === "login" ? (
            <article className="rounded-3xl border border-(--line) bg-(--card) p-6">
                <h1 className="font-display text-2xl">Your Odoo Login</h1>
                <p className="mt-1 text-sm text-(--ink-soft)">
                    This app connects to Odoo as you, so you see exactly what your Odoo access rights allow. Enter
                    your real Odoo email and password below &mdash; this is separate from your OdooPlus sign-in, so
                    the two don&apos;t need to match. If your Odoo user has two-factor authentication enabled, use an
                    Odoo API key as the password instead. The URL and Database are configured system-wide by an
                    admin.
                </p>

                {loading ? <p className="mt-4 text-sm text-(--ink-soft)">Loading your saved login...</p> : null}

                <form onSubmit={handleSubmit} className="mt-6 grid gap-4 sm:grid-cols-2">
                    <label>
                        <span className="mb-1 block text-sm text-(--ink-soft)">Username</span>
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
                        <span className="mb-1 block text-sm text-(--ink-soft)">Password</span>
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
                        {saving ? "Saving..." : "Save Settings"}
                    </button>
                </form>

                {message ? <p className="mt-4 text-sm text-(--ink-soft)">{message}</p> : null}
            </article>
            ) : null}

            {role === "admin" && tab === "users" ? (
                <article className="rounded-3xl border border-(--line) bg-(--card) p-6">
                    <h2 className="font-display text-2xl">User Management</h2>
                    <p className="mt-1 text-sm text-(--ink-soft)">
                        Create app accounts with any email and password you like &mdash; these sign people into
                        OdooPlus only and are unrelated to Odoo. Each person then connects their own account to Odoo
                        by entering their real Odoo email and password under &quot;Your Odoo Login&quot; in Settings,
                        so they see exactly what their own Odoo access rights allow.
                    </p>

                    <form onSubmit={handleCreateUser} className="mt-5 grid gap-4 md:grid-cols-4">
                        <label className="md:col-span-2">
                            <span className="mb-1 block text-sm text-(--ink-soft)">Email</span>
                            <input
                                type="email"
                                value={newUser.email}
                                onChange={(event) => setNewUser((prev) => ({ ...prev, email: event.target.value }))}
                                required
                                className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                            />
                        </label>
                        <label>
                            <span className="mb-1 block text-sm text-(--ink-soft)">Password</span>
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
                            <span className="mb-1 block text-sm text-(--ink-soft)">Role</span>
                            <Select2
                                value={newUser.role}
                                onChange={(next) => setNewUser((prev) => ({ ...prev, role: next as Role }))}
                                options={ROLE_OPTIONS}
                            />
                        </label>

                        <button
                            type="submit"
                            disabled={creatingUser}
                            className="md:col-span-4 rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                        >
                            {creatingUser ? "Creating user..." : "Add User"}
                        </button>
                    </form>

                    {usersMessage ? <p className="mt-4 text-sm text-(--ink-soft)">{usersMessage}</p> : null}

                    <div className="mt-5 overflow-hidden rounded-xl border border-(--line)">
                        <table className="w-full border-collapse text-left text-sm">
                            <thead className="bg-(--chip) text-(--ink-soft)">
                                <tr>
                                    <th className="px-4 py-3 font-medium">Email</th>
                                    <th className="px-4 py-3 font-medium">Role</th>
                                    <th className="px-4 py-3 font-medium">Created At</th>
                                    <th className="px-4 py-3 font-medium">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {users.map((item) => (
                                    <tr key={item.id} className="border-t border-(--line)">
                                        <td className="px-4 py-3">{item.email || "-"}</td>
                                        <td className="px-4 py-3 uppercase">{ROLE_LABELS[item.role] ?? item.role}</td>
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
                                                            .catch((error) => setUsersMessage(error instanceof Error ? error.message : "Failed to log in as user."))
                                                            .finally(() => setImpersonatingId(null));
                                                    }}
                                                    disabled={item.id === user?.uid || item.role === "admin" || impersonatingId !== null}
                                                    title={item.role === "admin" ? "Cannot log in as another admin" : "Log in as this user"}
                                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-amber-600 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-40"
                                                >
                                                    <UserCheck className="h-4 w-4" aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => openPermissions(item)}
                                                    title={item.role === "admin" ? "Customer tags (admins always have access to every app)" : "Manage app permissions"}
                                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-(--line) bg-white text-(--brand) hover:bg-(--chip) disabled:cursor-not-allowed disabled:opacity-40"
                                                >
                                                    <Shield className="h-4 w-4" aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => openEdit(item)}
                                                    title="Edit user"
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
                                                    title={item.id === user?.uid ? "You cannot delete your own account" : "Delete user"}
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
                                            No users found in Firestore users collection.
                                        </td>
                                    </tr>
                                ) : null}
                                {usersLoading ? (
                                    <tr>
                                        <td className="px-4 py-3 text-(--ink-soft)" colSpan={4}>
                                            Loading users...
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
                        aria-label="Close"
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
    const isAdmin = target.role === "admin";
    const isOverride = target.enabledApps !== null;

    return (
        <ModalShell title="App Permissions" subtitle={target.email} onClose={onClose}>
            <p className="text-sm text-(--ink-soft)">
                {isAdmin ? (
                    <>Admins always have access to every app. You can still limit which customers {target.email} sees below.</>
                ) : (
                    <>
                        Choose which apps {target.email} can access. This overrides the default apps for the{" "}
                        <span className="font-medium">{ROLE_LABELS[target.role] ?? target.role}</span> role.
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
                        <span className="text-sm">{app.label}</span>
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
                    <span className="font-medium">See all documents</span>
                    <span className="mt-0.5 block text-xs text-(--ink-soft)">
                        For customer service. On: every sales order, quotation and invoice of every salesperson, assigned or not, whatever the customer tags.
                        Off: the usual limits below apply.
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
                    <span className="font-medium">Include unassigned customers&apos; documents</span>
                    <span className="mt-0.5 block text-xs text-(--ink-soft)">
                        For salesperson accounts. Off: only customers assigned to this user (and their orders, quotations and invoices).
                        On: also customers with no assigned salesperson. Both are limited to the customer tags above.
                    </span>
                </span>
            </label>

            <TagMultiSelect
                label="Allowed pricelists"
                allLabel="All pricelists"
                defaultLabel="All pricelists (no limit)"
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
                    <span className="mb-1 block text-sm font-medium">Sales Team</span>
                    <Select2
                        value={salesTeamId}
                        onChange={onSalesTeamChange}
                        options={[
                            { value: "", label: "All salespeople (no team)" },
                            ...salesTeams.map((team) => ({ value: String(team.id), label: team.name })),
                        ]}
                        loading={salesTeamsLoading}
                        placeholder="All salespeople (no team)"
                    />
                    <p className="mt-1 text-xs text-(--ink-soft)">
                        When a team is selected, this manager only sees that team&apos;s members in the Salesperson lists.
                    </p>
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
                    {saving ? "Saving..." : "Save Permissions"}
                </button>
                <button
                    type="button"
                    onClick={onReset}
                    disabled={saving || !isOverride || isAdmin}
                    title={isOverride ? "Revert to the role's default apps" : "Already using role defaults"}
                    className="rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink) disabled:cursor-not-allowed disabled:opacity-50"
                >
                    Reset to Role Default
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
    label = "Customer tags",
    allLabel = "All customers",
    defaultLabel = "Default (Customer ACT)",
    noun = "tags",
    hideAll = false,
}: {
    label?: string;
    allLabel?: string;
    defaultLabel?: string;
    noun?: string;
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
                    className="flex min-h-10 w-full items-center justify-between gap-2 rounded-xl border border-(--line) bg-white px-3 py-1.5 text-left text-sm"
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
                            <span className="text-(--ink-soft)">{loading ? `Loading ${noun}...` : defaultLabel}</span>
                        )}
                    </span>
                    <ChevronDown className={`h-4 w-4 shrink-0 text-(--ink-soft) transition ${open ? "rotate-180" : ""}`} />
                </button>
                {open ? (
                    <div className="absolute z-20 mt-1 w-full rounded-xl border border-(--line) bg-white shadow-lg">
                        {hideAll ? null : (
                            <label className="flex cursor-pointer items-center gap-2.5 border-b border-(--line) px-3 py-2 hover:bg-(--chip)">
                                <input type="checkbox" checked={all} onChange={(event) => onAll(event.target.checked)} className="h-4 w-4 rounded border-(--line)" />
                                <span className="text-sm font-medium">All customers (every tag)</span>
                            </label>
                        )}
                        {all ? null : (
                            <>
                                <input
                                    value={search}
                                    onChange={(event) => setSearch(event.target.value)}
                                    placeholder={`Search ${noun}...`}
                                    className="w-full border-b border-(--line) bg-transparent px-3 py-2 text-sm outline-none"
                                    autoFocus
                                />
                                <div className="max-h-52 overflow-y-auto p-1.5">
                                    {loading ? <p className="px-2 py-1.5 text-sm text-(--ink-soft)">Loading {noun}...</p> : null}
                                    {!loading && shown.length === 0 ? <p className="px-2 py-1.5 text-sm text-(--ink-soft)">No {noun} found.</p> : null}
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
                                Done
                            </button>
                        </div>
                    </div>
                ) : null}
            </div>
            <p className="mt-1 text-xs text-(--ink-soft)">
                {hideAll
                    ? selected.length > 0
                        ? `This user can only use the ${selected.length} selected pricelist${selected.length === 1 ? "" : "s"} in the Price List Request.`
                        : "Nothing selected: this user can use every pricelist."
                    : all
                    ? "This user sees all customers."
                    : selected.length > 0
                      ? `This user sees customers with any of the ${selected.length} selected tag${selected.length === 1 ? "" : "s"}.`
                      : "Nothing selected: this user sees only the default \"Customer ACT\" tag."}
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
    return (
        <ModalShell title="Edit User" subtitle={target.email} onClose={onClose}>
            <form onSubmit={onSubmit} className="space-y-4">
                <label className="block">
                    <span className="mb-1 block text-sm text-(--ink-soft)">Email</span>
                    <input
                        type="email"
                        value={form.email}
                        onChange={(event) => onChange({ ...form, email: event.target.value })}
                        required
                        className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                    />
                </label>

                <label className="block">
                    <span className="mb-1 block text-sm text-(--ink-soft)">Role</span>
                    <Select2
                        value={form.role}
                        onChange={(next) => onChange({ ...form, role: next as Role })}
                        options={ROLE_OPTIONS}
                    />
                </label>

                <label className="block">
                    <span className="mb-1 block text-sm text-(--ink-soft)">New Password (optional)</span>
                    <input
                        type="password"
                        value={form.password}
                        onChange={(event) => onChange({ ...form, password: event.target.value })}
                        minLength={6}
                        placeholder="Leave blank to keep current password"
                        className="w-full rounded-xl border border-(--line) bg-white px-4 py-2.5"
                    />
                </label>

                {error ? <p className="text-sm text-red-600">{error}</p> : null}

                <button
                    type="submit"
                    disabled={saving}
                    className="w-full rounded-xl bg-(--brand) px-4 py-2.5 font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                >
                    {saving ? "Saving..." : "Save Changes"}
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
    return (
        <ModalShell title="Delete User" onClose={onClose}>
            <p className="text-sm">
                Are you sure you want to delete <span className="font-medium">{target.email}</span>? This removes
                their login and profile permanently and cannot be undone.
            </p>

            {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}

            <div className="mt-5 flex items-center gap-2.5">
                <button
                    type="button"
                    onClick={onConfirm}
                    disabled={saving}
                    className="rounded-xl bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-70"
                >
                    {saving ? "Deleting..." : "Delete User"}
                </button>
                <button
                    type="button"
                    onClick={onClose}
                    disabled={saving}
                    className="rounded-xl border border-(--line) bg-white px-4 py-2 text-sm font-medium text-(--ink)"
                >
                    Cancel
                </button>
            </div>
        </ModalShell>
    );
}
