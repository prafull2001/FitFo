"use client";

import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import {
  COACHES_API_BASE,
  coachAdminApi,
  coachInitials,
  type CoachSummary,
} from "@/components/admin/coachAdminShared";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { CoachActionsMenu } from "@/components/admin/CoachActionsMenu";
import { CoachApplicationsSection } from "@/components/admin/CoachApplicationsSection";
import { CoachingSubscribersSection } from "@/components/admin/CoachingSubscribersSection";
import { CreatorsSection } from "@/components/admin/CreatorsSection";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return coachAdminApi<T>(path, init);
}

type CoachingTab = "coaches" | "applications" | "subscribers" | "creators";

function parseCoachingTab(search: string): CoachingTab {
  const tab = new URLSearchParams(search).get("tab");
  if (tab === "applications") return "applications";
  if (tab === "subscribers") return "subscribers";
  if (tab === "creators") return "creators";
  return "coaches";
}

function coachingTabHref(tab: CoachingTab): string {
  if (tab === "applications") return "/admin/coaching?tab=applications";
  if (tab === "subscribers") return "/admin/coaching?tab=subscribers";
  if (tab === "creators") return "/admin/coaching?tab=creators";
  return "/admin/coaching";
}

export default function AdminCoachingPage() {
  const router = useRouter();
  const [tab, setTab] = useState<CoachingTab>(() => {
    if (typeof window === "undefined") return "coaches";
    return parseCoachingTab(window.location.search);
  });
  const [coaches, setCoaches] = useState<CoachSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [handle, setHandle] = useState("");
  const [brand, setBrand] = useState("");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const [passwordTarget, setPasswordTarget] = useState<CoachSummary | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Bulk selection + actions over the existing per-coach endpoints.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkRunning, setBulkRunning] = useState(false);

  // "one" = single coach form; "many" = paste multiple to create at once.
  const [createMode, setCreateMode] = useState<"one" | "many">("one");
  const [bulkText, setBulkText] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await api<CoachSummary[]>(COACHES_API_BASE);
      setCoaches(next);
      // Drop any selected ids that no longer exist after the refresh.
      setSelected((prev) => {
        if (prev.size === 0) return prev;
        const alive = new Set(next.map((c) => c.id));
        const pruned = new Set([...prev].filter((id) => alive.has(id)));
        return pruned.size === prev.size ? prev : pruned;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load coaches.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!success) return;
    const t = window.setTimeout(() => setSuccess(null), 4000);
    return () => window.clearTimeout(t);
  }, [success]);

  const createCoach = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || saving) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await api(COACHES_API_BASE, {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          handle: handle.trim() || undefined,
          brand_name: brand.trim() || undefined,
          password: password.trim() || undefined,
        }),
      });
      setName("");
      setEmail("");
      setHandle("");
      setBrand("");
      setPassword("");
      setSuccess("Coach created.");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create coach.");
    } finally {
      setSaving(false);
    }
  };

  const openPasswordDialog = (c: CoachSummary) => {
    setPasswordTarget(c);
    setNewPassword("");
    setError(null);
  };

  const savePassword = async () => {
    if (!passwordTarget || passwordSaving) return;
    const pc = newPassword.trim();
    if (pc.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    setPasswordSaving(true);
    setError(null);
    try {
      await api(`${COACHES_API_BASE}/${passwordTarget.id}/password`, {
        method: "POST",
        body: JSON.stringify({ password: pc }),
      });
      setPasswordTarget(null);
      setNewPassword("");
      setSuccess(`Password updated for ${passwordTarget.name ?? passwordTarget.email}.`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to set password.");
    } finally {
      setPasswordSaving(false);
    }
  };

  const toggleActive = async (c: CoachSummary) => {
    setError(null);
    try {
      await api(`${COACHES_API_BASE}/${c.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !c.active }),
      });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update coach.");
    }
  };

  const deleteCoach = async (c: CoachSummary) => {
    const label = c.name ?? c.email ?? "this coach";
    if (
      !window.confirm(
        `Delete ${label}? This permanently removes the coach and their coaching data.`,
      )
    ) {
      return;
    }

    setDeletingId(c.id);
    setError(null);
    setSuccess(null);
    try {
      await api(`${COACHES_API_BASE}/${c.id}`, { method: "DELETE" });
      setSuccess(`${label} deleted.`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete coach.");
    } finally {
      setDeletingId(null);
    }
  };

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelected((prev) =>
      prev.size === coaches.length ? new Set() : new Set(coaches.map((c) => c.id)),
    );
  };

  const clearSelection = () => setSelected(new Set());

  const selectedCoaches = coaches.filter((c) => selected.has(c.id));

  // Run an action across every selected coach, tolerating partial failures.
  const runBulk = async (
    verb: string,
    action: (c: CoachSummary) => Promise<unknown>,
  ) => {
    if (bulkRunning || selectedCoaches.length === 0) return;
    setBulkRunning(true);
    setError(null);
    setSuccess(null);
    const results = await Promise.allSettled(selectedCoaches.map((c) => action(c)));
    const failed = results.filter((r) => r.status === "rejected").length;
    const ok = results.length - failed;
    await refresh();
    if (failed === 0) {
      setSuccess(`${verb} ${ok} coach${ok === 1 ? "" : "es"}.`);
      setSelected(new Set());
    } else {
      setError(`${verb} ${ok} coach${ok === 1 ? "" : "es"}, ${failed} failed.`);
    }
    setBulkRunning(false);
  };

  const bulkSetActive = (active: boolean) =>
    runBulk(active ? "Activated" : "Deactivated", (c) =>
      api(`${COACHES_API_BASE}/${c.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active }),
      }),
    );

  const bulkDelete = () => {
    const n = selectedCoaches.length;
    if (n === 0) return;
    if (
      !window.confirm(
        `Delete ${n} coach${n === 1 ? "" : "es"}? This permanently removes them and their coaching data.`,
      )
    ) {
      return;
    }
    void runBulk("Deleted", (c) => api(`${COACHES_API_BASE}/${c.id}`, { method: "DELETE" }));
  };

  // Parse "name, email, handle, brand" lines for the bulk-create textarea.
  const parsedBulkRows = bulkText
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [bname, bemail, bhandle, bbrand] = line.split(",").map((p) => p.trim());
      return { name: bname || "", email: bemail || "", handle: bhandle || "", brand: bbrand || "" };
    });
  const validBulkRows = parsedBulkRows.filter((r) => r.name && r.email.includes("@"));

  const createManyCoaches = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || validBulkRows.length === 0) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    const results = await Promise.allSettled(
      validBulkRows.map((r) =>
        api(COACHES_API_BASE, {
          method: "POST",
          body: JSON.stringify({
            name: r.name,
            email: r.email,
            handle: r.handle || undefined,
            brand_name: r.brand || undefined,
          }),
        }),
      ),
    );
    const failed = results.filter((x) => x.status === "rejected").length;
    const ok = results.length - failed;
    await refresh();
    if (failed === 0) {
      setBulkText("");
      setSuccess(`Created ${ok} coach${ok === 1 ? "" : "es"}.`);
    } else {
      setError(`Created ${ok} coach${ok === 1 ? "" : "es"}, ${failed} failed.`);
    }
    setSaving(false);
  };

  const activeCount = coaches.filter((c) => c.active).length;
  const allSelected = coaches.length > 0 && selected.size === coaches.length;

  return (
    <div className="min-h-screen bg-bg">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,90,20,0.07),transparent_50%)]" />

      <div className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col px-5 py-8 sm:px-8 lg:px-10">
        <AdminPageHeader
          title="Coaching"
          actions={
            tab === "coaches" ? (
              <>
                <StatPill label="Total" value={loading ? "—" : String(coaches.length)} />
                <StatPill label="Active" value={loading ? "—" : String(activeCount)} />
              </>
            ) : undefined
          }
        />

        <div className="mt-6 inline-flex rounded-xl border border-border-soft bg-surface-muted p-1 text-sm font-semibold">
          {(
            [
              { id: "coaches", label: "Coaches" },
              { id: "applications", label: "Applications" },
              { id: "subscribers", label: "Subscribers" },
              { id: "creators", label: "Creators" },
            ] as { id: CoachingTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                window.history.replaceState(null, "", coachingTabHref(t.id));
              }}
              className={`rounded-lg px-4 py-1.5 transition ${
                tab === t.id
                  ? "bg-primary text-black"
                  : "text-text-secondary hover:text-text-primary"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === "applications" ? (
          <div className="mt-6 pb-10">
            <CoachApplicationsSection />
          </div>
        ) : tab === "subscribers" ? (
          <div className="mt-6 pb-10">
            <CoachingSubscribersSection />
          </div>
        ) : tab === "creators" ? (
          <div className="mt-6 pb-10">
            <CreatorsSection />
          </div>
        ) : (
          <>
        {(error || success) && (
          <div
            className={`mt-6 rounded-xl border px-4 py-3 text-sm ${
              error
                ? "border-red-500/30 bg-red-500/10 text-red-300"
                : "border-primary/30 bg-primary-soft text-primary-soft-text"
            }`}
          >
            {error ?? success}
          </div>
        )}

        <div className="mt-8 grid gap-8 pb-10 lg:grid-cols-[minmax(300px,380px)_1fr] lg:items-start">
          <aside className="lg:sticky lg:top-8">
            <form
              onSubmit={createMode === "one" ? createCoach : createManyCoaches}
              className="rounded-2xl border border-border-soft bg-surface p-6 shadow-[0_24px_80px_rgba(0,0,0,0.35)]"
            >
              <div className="flex items-center justify-between gap-3">
                <h2
                  className="text-lg font-bold text-text-primary"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  New coach{createMode === "many" ? "es" : ""}
                </h2>
                <div className="inline-flex rounded-lg border border-border-soft bg-surface-muted p-0.5 text-xs font-semibold">
                  {(["one", "many"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setCreateMode(m)}
                      className={`rounded-md px-2.5 py-1 transition ${
                        createMode === m
                          ? "bg-primary text-black"
                          : "text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {m === "one" ? "One" : "Many"}
                    </button>
                  ))}
                </div>
              </div>

              {createMode === "one" ? (
                <>
                  <p className="mt-1 text-xs text-text-muted">
                    Password can be set now or later from the coach page.
                  </p>

                  <div className="mt-5 flex flex-col gap-4">
                    <Field label="Name" required>
                      <input
                        className={inputCls}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Jacob Oestreicher"
                        autoComplete="name"
                      />
                    </Field>
                    <Field label="Email" required>
                      <input
                        className={inputCls}
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="coach@example.com"
                        autoComplete="email"
                      />
                    </Field>
                    <Field label="Handle">
                      <input
                        className={inputCls}
                        value={handle}
                        onChange={(e) => setHandle(e.target.value)}
                        placeholder="jacob"
                      />
                    </Field>
                    <Field label="Brand name">
                      <input
                        className={inputCls}
                        value={brand}
                        onChange={(e) => setBrand(e.target.value)}
                        placeholder="JO Coaching"
                      />
                    </Field>
                    <Field label="Password" hint="Optional · min 6 characters">
                      <input
                        className={inputCls}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••"
                        autoComplete="new-password"
                      />
                    </Field>
                  </div>

                  <button
                    type="submit"
                    disabled={saving || !name.trim() || !email.trim()}
                    className="mt-6 w-full rounded-xl bg-primary px-4 py-3 text-sm font-bold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {saving ? "Creating…" : "Create coach"}
                  </button>
                </>
              ) : (
                <>
                  <p className="mt-1 text-xs text-text-muted">
                    One coach per line, comma-separated:{" "}
                    <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-text-primary">
                      name, email, handle, brand
                    </code>
                    . Handle &amp; brand optional.
                  </p>

                  <textarea
                    className={`${inputCls} mt-4 min-h-[180px] resize-y font-mono text-xs`}
                    value={bulkText}
                    onChange={(e) => setBulkText(e.target.value)}
                    placeholder={"Jacob Oestreicher, jacob@example.com, jacob, JO Coaching\nJane Doe, jane@example.com"}
                  />

                  <p className="mt-2 text-[11px] text-text-muted">
                    {validBulkRows.length} valid
                    {parsedBulkRows.length !== validBulkRows.length
                      ? ` · ${parsedBulkRows.length - validBulkRows.length} skipped (need name + email)`
                      : ""}
                  </p>

                  <button
                    type="submit"
                    disabled={saving || validBulkRows.length === 0}
                    className="mt-4 w-full rounded-xl bg-primary px-4 py-3 text-sm font-bold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {saving
                      ? "Creating…"
                      : `Create ${validBulkRows.length || ""} coach${validBulkRows.length === 1 ? "" : "es"}`.trim()}
                  </button>
                </>
              )}
            </form>
          </aside>

          <section className="rounded-2xl border border-border-soft bg-surface shadow-[0_24px_80px_rgba(0,0,0,0.35)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft bg-surface-muted/50 px-5 py-4 sm:px-6">
              <h2
                className="text-lg font-bold text-text-primary"
                style={{ fontFamily: "var(--font-display)" }}
              >
                All coaches
              </h2>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={loading}
                className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-50"
              >
                {loading ? "Refreshing…" : "Refresh"}
              </button>
            </div>

            {selected.size > 0 ? (
              <div className="flex flex-wrap items-center gap-2 border-b border-border-soft bg-primary-soft/40 px-5 py-3 sm:px-6">
                <span className="text-xs font-semibold text-text-primary">
                  {selected.size} selected
                </span>
                <span className="mx-1 h-4 w-px bg-border-soft" />
                <button
                  type="button"
                  onClick={() => void bulkSetActive(true)}
                  disabled={bulkRunning}
                  className="rounded-lg border border-border-soft bg-surface px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-50"
                >
                  Activate
                </button>
                <button
                  type="button"
                  onClick={() => void bulkSetActive(false)}
                  disabled={bulkRunning}
                  className="rounded-lg border border-border-soft bg-surface px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-50"
                >
                  Deactivate
                </button>
                <button
                  type="button"
                  onClick={bulkDelete}
                  disabled={bulkRunning}
                  className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
                >
                  {bulkRunning ? "Working…" : "Delete"}
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  disabled={bulkRunning}
                  className="ml-auto rounded-lg px-3 py-1.5 text-xs font-medium text-text-muted transition hover:text-text-primary disabled:opacity-50"
                >
                  Clear
                </button>
              </div>
            ) : null}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="sticky top-0 z-10 bg-surface text-text-muted">
                  <tr className="border-b border-border-soft">
                    <th className="w-10 px-5 py-3 sm:pl-6 sm:pr-0">
                      <input
                        type="checkbox"
                        aria-label="Select all coaches"
                        checked={allSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = selected.size > 0 && !allSelected;
                        }}
                        onChange={toggleSelectAll}
                        disabled={coaches.length === 0}
                        className="h-4 w-4 cursor-pointer accent-primary"
                      />
                    </th>
                    <th className="px-5 py-3 font-medium sm:px-6">Coach</th>
                    <th className="px-5 py-3 font-medium sm:px-6">Handle</th>
                    <th className="px-5 py-3 font-medium sm:px-6">Password</th>
                    <th className="px-5 py-3 font-medium sm:px-6">Status</th>
                    <th className="px-5 py-3 font-medium sm:px-6">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6}>
                        <EmptyState message="Loading coaches…" />
                      </td>
                    </tr>
                  ) : coaches.length === 0 ? (
                    <tr>
                      <td colSpan={6}>
                        <EmptyState message="No coaches yet. Create one using the form." />
                      </td>
                    </tr>
                  ) : (
                    coaches.map((c) => (
                      <tr
                        key={c.id}
                        onClick={() => router.push(`/admin/coaching/${c.id}`)}
                        className={`cursor-pointer border-b border-border-soft/60 transition last:border-0 hover:bg-surface-muted/30 ${
                          selected.has(c.id) ? "bg-primary-soft/20" : ""
                        }`}
                      >
                        <td
                          className="w-10 px-5 py-4 sm:pl-6 sm:pr-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select ${c.name ?? c.email ?? "coach"}`}
                            checked={selected.has(c.id)}
                            onChange={() => toggleSelect(c.id)}
                            className="h-4 w-4 cursor-pointer accent-primary"
                          />
                        </td>
                        <td className="px-5 py-4 sm:px-6">
                          <div className="flex items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-bold text-primary-soft-text">
                              {coachInitials(c)}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-text-primary">
                                {c.name ?? "Unnamed"}
                              </div>
                              <div className="truncate text-xs text-text-muted">
                                {c.email ?? "—"}
                              </div>
                              {c.brand_name ? (
                                <div className="truncate text-xs text-text-secondary">
                                  {c.brand_name}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-4 text-text-secondary sm:px-6">
                          {c.handle ? (
                            <span className="font-mono text-xs">@{c.handle}</span>
                          ) : (
                            <span className="text-text-muted">—</span>
                          )}
                        </td>
                        <td className="px-5 py-4 sm:px-6">
                          {c.has_password ? (
                            <span className="inline-flex items-center rounded-full bg-primary-soft px-2.5 py-1 text-xs font-semibold text-primary-soft-text">
                              Set
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full border border-border-soft px-2.5 py-1 text-xs text-text-muted">
                              Not set
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-4 sm:px-6">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${
                              c.active
                                ? "bg-emerald-500/15 text-emerald-400"
                                : "bg-surface-muted text-text-muted"
                            }`}
                          >
                            {c.active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="px-5 py-4 sm:px-6">
                          <CoachActionsMenu
                            variant="icon"
                            active={c.active}
                            deleting={deletingId === c.id}
                            onPassword={() => openPasswordDialog(c)}
                            onToggleActive={() => void toggleActive(c)}
                            onDelete={() => void deleteCoach(c)}
                          />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
          </>
        )}
      </div>

      {passwordTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm"
          onClick={() => !passwordSaving && setPasswordTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-border-soft bg-surface p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              className="text-lg font-bold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Set password
            </h3>
            <p className="mt-1 text-sm text-text-secondary">
              For {passwordTarget.name ?? passwordTarget.email}
            </p>
            <input
              className={`${inputCls} mt-4`}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="min 6 characters"
              autoFocus
              autoComplete="new-password"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={passwordSaving}
                onClick={() => setPasswordTarget(null)}
                className="rounded-lg border border-border-soft px-4 py-2 text-sm text-text-secondary transition hover:text-text-primary disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={passwordSaving || newPassword.trim().length < 6}
                onClick={() => void savePassword()}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-black transition hover:bg-primary-bright disabled:opacity-50"
              >
                {passwordSaving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const inputCls =
  "w-full rounded-xl border border-border-soft bg-surface-muted px-3 py-2.5 text-sm text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary focus:ring-1 focus:ring-primary/30";

function Field({
  label,
  children,
  required,
  hint,
}: {
  label: string;
  children: ReactNode;
  required?: boolean;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-text-secondary">
        {label}
        {required ? <span className="text-primary">*</span> : null}
      </span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-text-muted">{hint}</span> : null}
    </label>
  );
}

function StatPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border-soft bg-surface px-3 py-2 text-center">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
        {label}
      </div>
      <div
        className="mt-0.5 text-lg font-bold text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {value}
      </div>
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-muted text-lg text-text-muted">
        ◎
      </div>
      <p className="mt-4 max-w-xs text-sm text-text-muted">{message}</p>
    </div>
  );
}
