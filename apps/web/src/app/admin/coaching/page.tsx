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
  isTestCoach,
  type CoachSummary,
} from "@/components/admin/coachAdminShared";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { CoachActionsMenu } from "@/components/admin/CoachActionsMenu";
import { CoachApplicationsSection } from "@/components/admin/CoachApplicationsSection";
import { CoachingEscrowSection } from "@/components/admin/CoachingEscrowSection";
import { CoachingPayoutsSection } from "@/components/admin/CoachingPayoutsSection";
import { CoachingSubscribersSection } from "@/components/admin/CoachingSubscribersSection";
import { CoachingLinkHealthPanel } from "@/components/admin/CoachingLinkHealthPanel";
import { CreatorsSection } from "@/components/admin/CreatorsSection";
import { AdminReferralsDashboard } from "@/components/admin/AdminReferralsDashboard";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return coachAdminApi<T>(path, init);
}

type CoachingTab =
  | "coaches"
  | "applications"
  | "subscribers"
  | "link-health"
  | "creators"
  | "payouts"
  | "referrals";

function parseCoachingTab(search: string): CoachingTab {
  const tab = new URLSearchParams(search).get("tab");
  if (tab === "applications") return "applications";
  if (tab === "subscribers") return "subscribers";
  if (tab === "link-health") return "link-health";
  if (tab === "creators") return "creators";
  if (tab === "payouts") return "payouts";
  if (tab === "referrals") return "referrals";
  return "coaches";
}

function coachingTabHref(tab: CoachingTab): string {
  if (tab === "applications") return "/admin/coaching?tab=applications";
  if (tab === "subscribers") return "/admin/coaching?tab=subscribers";
  if (tab === "link-health") return "/admin/coaching?tab=link-health";
  if (tab === "creators") return "/admin/coaching?tab=creators";
  if (tab === "payouts") return "/admin/coaching?tab=payouts";
  if (tab === "referrals") return "/admin/coaching?tab=referrals";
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
  const [isTest, setIsTest] = useState(false);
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
          listed_in_discover: !isTest,
        }),
      });
      setName("");
      setEmail("");
      setHandle("");
      setBrand("");
      setPassword("");
      setIsTest(false);
      setSuccess(isTest ? "Test coach created (hidden from Discover)." : "Coach created.");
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

  const toggleTestCoach = async (c: CoachSummary) => {
    setError(null);
    const nextListed = isTestCoach(c);
    try {
      await api(`${COACHES_API_BASE}/${c.id}`, {
        method: "PATCH",
        body: JSON.stringify({ listed_in_discover: nextListed }),
      });
      setSuccess(
        nextListed
          ? `${c.name ?? c.email} is now shown in Discover.`
          : `${c.name ?? c.email} marked as test coach (hidden from Discover).`,
      );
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
      <div className="mx-auto flex min-h-screen w-full max-w-7xl flex-col px-4 py-8 sm:px-6 lg:px-8">
        <AdminPageHeader
          title="Coaching"
          actions={
            tab === "coaches" && !loading ? (
              <p className="text-sm text-text-muted">
                {coaches.length} coach{coaches.length === 1 ? "" : "es"}
                <span className="mx-1.5 text-border-soft">·</span>
                {activeCount} active
              </p>
            ) : undefined
          }
        >
          <nav className="mt-5 flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "coaches", label: "Coaches" },
                { id: "applications", label: "Applications" },
                { id: "subscribers", label: "Subscribers" },
                { id: "link-health", label: "Link health" },
                { id: "creators", label: "Creators" },
                { id: "payouts", label: "Payouts" },
                { id: "referrals", label: "Referrals" },
              ] as { id: CoachingTab; label: string }[]
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  window.history.replaceState(null, "", coachingTabHref(t.id));
                }}
                className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                  tab === t.id
                    ? "bg-primary text-black"
                    : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </AdminPageHeader>

        {tab === "applications" ? (
          <div className="mt-6 pb-10">
            <CoachApplicationsSection />
          </div>
        ) : tab === "subscribers" ? (
          <div className="mt-6 pb-10">
            <CoachingSubscribersSection />
          </div>
        ) : tab === "link-health" ? (
          <div className="mt-6 pb-10">
            <CoachingLinkHealthPanel />
          </div>
        ) : tab === "creators" ? (
          <div className="mt-6 pb-10">
            <CreatorsSection />
          </div>
        ) : tab === "payouts" ? (
          <div className="mt-6 space-y-8 pb-10">
            <CoachingEscrowSection />
            <CoachingPayoutsSection />
          </div>
        ) : tab === "referrals" ? (
          <div className="mt-6 pb-10">
            <AdminReferralsDashboard embedded />
          </div>
        ) : (
          <>
        {(error || success) && (
          <div
            className={`mt-5 rounded-lg border px-3 py-2 text-[13px] ${
              error
                ? "border-red-500/40 bg-red-500/10 text-red-300"
                : "border-primary/30 bg-primary/10 text-primary"
            }`}
          >
            {error ?? success}
          </div>
        )}

        <div className="mt-5 grid gap-4 pb-10 lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start">
          <aside className="lg:sticky lg:top-6">
            <form
              onSubmit={createMode === "one" ? createCoach : createManyCoaches}
              className="overflow-hidden rounded-xl border border-border-soft bg-surface"
            >
              <div className="flex items-center justify-between gap-3 border-b border-border-soft px-4 py-3">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">
                  New coach{createMode === "many" ? "es" : ""}
                </h2>
                <div className="flex gap-0.5 rounded-lg bg-surface-muted p-0.5">
                  {(["one", "many"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setCreateMode(m)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                        createMode === m
                          ? "bg-surface text-text-primary shadow-sm"
                          : "text-text-muted hover:text-text-primary"
                      }`}
                    >
                      {m === "one" ? "One" : "Many"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4">
              {createMode === "one" ? (
                <>
                  <p className="text-[12px] leading-relaxed text-text-muted">
                    Password can be set now or later from the coach page.
                  </p>

                  <div className="mt-3 flex flex-col gap-3">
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
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-soft bg-surface-muted/50 px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={isTest}
                        onChange={(e) => setIsTest(e.target.checked)}
                        className="mt-0.5 h-3.5 w-3.5 accent-primary"
                      />
                      <span>
                        <span className="block text-[12.5px] font-semibold text-text-primary">
                          Test coach
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-text-muted">
                          Hide from Discover. Can still log into Coach Hub and mint claim codes.
                        </span>
                      </span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={saving || !name.trim() || !email.trim()}
                    className="mt-4 w-full rounded-lg bg-primary px-4 py-2 text-[13px] font-semibold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {saving ? "Creating…" : isTest ? "Create test coach" : "Create coach"}
                  </button>
                </>
              ) : (
                <>
                  <p className="text-[12px] leading-relaxed text-text-muted">
                    One coach per line:{" "}
                    <code className="rounded border border-border-soft bg-surface-muted px-1 py-0.5 font-mono text-[10px] text-text-primary">
                      name, email, handle, brand
                    </code>
                  </p>

                  <textarea
                    className={`${inputCls} mt-3 min-h-[148px] resize-y font-mono text-xs`}
                    value={bulkText}
                    onChange={(e) => setBulkText(e.target.value)}
                    placeholder={"Jacob Oestreicher, jacob@example.com, jacob, JO Coaching\nJane Doe, jane@example.com"}
                  />

                  <p className="mt-2 text-[11px] text-text-muted">
                    {validBulkRows.length} valid
                    {parsedBulkRows.length !== validBulkRows.length
                      ? ` · ${parsedBulkRows.length - validBulkRows.length} skipped`
                      : ""}
                  </p>

                  <button
                    type="submit"
                    disabled={saving || validBulkRows.length === 0}
                    className="mt-3 w-full rounded-lg bg-primary px-4 py-2 text-[13px] font-semibold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {saving
                      ? "Creating…"
                      : `Create ${validBulkRows.length || ""} coach${validBulkRows.length === 1 ? "" : "es"}`.trim()}
                  </button>
                </>
              )}
              </div>
            </form>
          </aside>

          <section className="overflow-hidden rounded-xl border border-border-soft bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft px-4 py-3">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">
                All coaches
              </h2>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={loading}
                className="rounded-lg px-2.5 py-1 text-[12px] font-medium text-text-muted transition hover:bg-surface-muted hover:text-text-primary disabled:opacity-50"
              >
                {loading ? "Refreshing…" : "Refresh"}
              </button>
            </div>

            {selected.size > 0 ? (
              <div className="flex flex-wrap items-center gap-2 border-b border-border-soft bg-surface-muted px-4 py-2">
                <span className="text-[12px] font-medium text-text-primary">
                  {selected.size} selected
                </span>
                <span className="h-3.5 w-px bg-border-soft" />
                <button
                  type="button"
                  onClick={() => void bulkSetActive(true)}
                  disabled={bulkRunning}
                  className="rounded-lg border border-border-soft bg-surface px-2.5 py-1 text-[11px] font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-50"
                >
                  Activate
                </button>
                <button
                  type="button"
                  onClick={() => void bulkSetActive(false)}
                  disabled={bulkRunning}
                  className="rounded-lg border border-border-soft bg-surface px-2.5 py-1 text-[11px] font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-50"
                >
                  Deactivate
                </button>
                <button
                  type="button"
                  onClick={bulkDelete}
                  disabled={bulkRunning}
                  className="rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
                >
                  {bulkRunning ? "Working…" : "Delete"}
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  disabled={bulkRunning}
                  className="ml-auto px-2.5 py-1 text-[11px] font-medium text-text-muted transition hover:text-text-primary disabled:opacity-50"
                >
                  Clear
                </button>
              </div>
            ) : null}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="border-b border-border-soft text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                  <tr>
                    <th className="w-10 px-4 py-2">
                      <input
                        type="checkbox"
                        aria-label="Select all coaches"
                        checked={allSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = selected.size > 0 && !allSelected;
                        }}
                        onChange={toggleSelectAll}
                        disabled={coaches.length === 0}
                        className="h-3.5 w-3.5 cursor-pointer accent-primary"
                      />
                    </th>
                    <th className="px-4 py-2">Coach</th>
                    <th className="px-4 py-2">Password</th>
                    <th className="px-4 py-2">Status</th>
                    <th className="w-12 px-4 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={5}>
                        <EmptyState message="Loading coaches…" />
                      </td>
                    </tr>
                  ) : coaches.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <EmptyState message="No coaches yet. Create one using the form." />
                      </td>
                    </tr>
                  ) : (
                    coaches.map((c) => (
                      <tr
                        key={c.id}
                        onClick={() => router.push(`/admin/coaching/${c.id}`)}
                        className={`cursor-pointer border-b border-border-soft transition last:border-0 hover:bg-surface-muted/60 ${
                          selected.has(c.id) ? "bg-primary/5" : ""
                        }`}
                      >
                        <td
                          className="w-10 px-4 py-2.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            aria-label={`Select ${c.name ?? c.email ?? "coach"}`}
                            checked={selected.has(c.id)}
                            onChange={() => toggleSelect(c.id)}
                            className="h-3.5 w-3.5 cursor-pointer accent-primary"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
                              {coachInitials(c)}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-[13.5px] font-semibold text-text-primary">
                                {c.name ?? "Unnamed"}
                              </div>
                              <div className="truncate text-[12px] text-text-muted">
                                {c.email ?? "—"}
                                {c.handle ? <> · @{c.handle}</> : null}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {c.has_password ? (
                            <span className="text-[12px] text-text-secondary">Set</span>
                          ) : (
                            <span className="text-[12px] text-text-muted">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex flex-wrap items-center gap-1.5 text-[12px] font-medium">
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  c.active ? "bg-emerald-400" : "bg-border-soft"
                                }`}
                              />
                              <span className={c.active ? "text-text-secondary" : "text-text-muted"}>
                                {c.active ? "Active" : "Inactive"}
                              </span>
                            </span>
                            {isTestCoach(c) ? (
                              <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                                Test
                              </span>
                            ) : null}
                          </span>
                        </td>
                        <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                          <CoachActionsMenu
                            variant="icon"
                            active={c.active}
                            isTest={isTestCoach(c)}
                            deleting={deletingId === c.id}
                            onPassword={() => openPasswordDialog(c)}
                            onToggleActive={() => void toggleActive(c)}
                            onToggleTest={() => void toggleTestCoach(c)}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
          onClick={() => !passwordSaving && setPasswordTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-border-soft bg-surface p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              className="text-base font-bold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Set password
            </h3>
            <p className="mt-1 text-[13px] text-text-secondary">
              For {passwordTarget.name ?? passwordTarget.email}
            </p>
            <input
              className={`${inputCls} mt-3`}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="min 6 characters"
              autoFocus
              autoComplete="new-password"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={passwordSaving}
                onClick={() => setPasswordTarget(null)}
                className="rounded-lg px-3 py-1.5 text-[13px] text-text-secondary transition hover:bg-surface-muted hover:text-text-primary disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={passwordSaving || newPassword.trim().length < 6}
                onClick={() => void savePassword()}
                className="rounded-lg bg-primary px-3 py-1.5 text-[13px] font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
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
  "w-full rounded-lg border border-border-soft bg-surface-muted px-3 py-2 text-sm text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary";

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
      <span className="mb-1 flex items-center gap-1 text-[12px] font-medium text-text-secondary">
        {label}
        {required ? <span className="text-primary">*</span> : null}
      </span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-text-muted">{hint}</span> : null}
    </label>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <p className="max-w-xs text-[13px] text-text-muted">{message}</p>
    </div>
  );
}
