"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

interface Coach {
  id: string;
  name: string | null;
  email: string | null;
  handle: string | null;
  brand_name: string | null;
  active: boolean | null;
  created_at: string | null;
  has_password: boolean;
}

interface CoachDetailCoach extends Coach {
  has_passcode: boolean;
  bio: string | null;
  pitch: string | null;
  photo_url: string | null;
  timezone: string | null;
  onboarded_at: string | null;
  password_set_at: string | null;
  founder_price_cents: number | null;
  steady_price_cents: number | null;
  cohort_cap: number | null;
  one_on_one_capacity: number | null;
  one_on_one_price_cents: number | null;
  is_accepting_one_on_one: boolean | null;
}

interface CoachOnboarding {
  coach_id: string;
  primary_platform: string | null;
  other_platforms: string[];
  audience_size: string | null;
  audience_asks: string | null;
  specialties: string[];
  experience_level: string | null;
  who_you_help: string | null;
  coaching_style: string | null;
  offer_goal: string | null;
  offer_level: string | null;
  offer_length_weeks: number | null;
  offer_days_per_week: number | null;
  offer_is_paid: boolean | null;
  offer_price_cents: number | null;
  raw: Record<string, unknown>;
  created_at: string | null;
  updated_at: string | null;
}

interface CoachStats {
  clients_total: number;
  clients_active: number;
  clients_waitlist: number;
  clients_paused: number;
  clients_cancelled: number;
  programs_count: number;
}

interface CoachDetail {
  coach: CoachDetailCoach;
  onboarding: CoachOnboarding | null;
  stats: CoachStats;
}

const BASE = "/api/admin/coaching/coaches";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      msg = JSON.parse(text).detail || msg;
    } catch {
      if (text) msg = text;
    }
    throw new Error(msg);
  }
  return (text ? JSON.parse(text) : null) as T;
}

function coachInitials(c: Coach): string {
  const source = c.name?.trim() || c.email?.trim() || c.handle?.trim() || "?";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export default function AdminCoachingPage() {
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [handle, setHandle] = useState("");
  const [brand, setBrand] = useState("");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const [passwordTarget, setPasswordTarget] = useState<Coach | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CoachDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCoaches(await api<Coach[]>(BASE));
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
      await api(BASE, {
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

  const openPasswordDialog = (c: Coach) => {
    setPasswordTarget(c);
    setNewPassword("");
    setError(null);
  };

  const fetchDetail = useCallback(async (coachId: string) => {
    setDetailLoading(true);
    try {
      setDetail(await api<CoachDetail>(`${BASE}/${coachId}`));
    } catch (e) {
      setDetail(null);
      setError(e instanceof Error ? e.message : "Failed to load coach details.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleRowClick = (coachId: string) => {
    if (expandedId === coachId) {
      setExpandedId(null);
      setDetail(null);
      return;
    }
    setExpandedId(coachId);
    void fetchDetail(coachId);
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
      await api(`${BASE}/${passwordTarget.id}/password`, {
        method: "POST",
        body: JSON.stringify({ password: pc }),
      });
      setPasswordTarget(null);
      setNewPassword("");
      setSuccess(`Password updated for ${passwordTarget.name ?? passwordTarget.email}.`);
      await refresh();
      if (expandedId === passwordTarget.id) {
        void fetchDetail(passwordTarget.id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to set password.");
    } finally {
      setPasswordSaving(false);
    }
  };

  const toggleActive = async (c: Coach) => {
    setError(null);
    try {
      await api(`${BASE}/${c.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active: !c.active }),
      });
      await refresh();
      if (expandedId === c.id) {
        void fetchDetail(c.id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update coach.");
    }
  };

  const deleteCoach = async (c: Coach) => {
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
      await api(`${BASE}/${c.id}`, { method: "DELETE" });
      setSuccess(`${label} deleted.`);
      if (expandedId === c.id) {
        setExpandedId(null);
        setDetail(null);
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete coach.");
    } finally {
      setDeletingId(null);
    }
  };

  const activeCount = coaches.filter((c) => c.active).length;

  return (
    <div className="min-h-screen bg-bg">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,90,20,0.07),transparent_50%)]" />

      <div className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col px-5 py-8 sm:px-8 lg:px-10">
        <header className="border-b border-border-soft pb-8">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
            Coaching admin
          </p>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1
                className="text-3xl font-bold tracking-tight text-text-primary sm:text-4xl"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Coaches
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary">
                Create coaches and set their dashboard password. Coaches sign in at{" "}
                <code className="rounded-md bg-surface-muted px-1.5 py-0.5 text-xs text-text-primary">
                  /coaching/dashboard
                </code>
                .
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatPill label="Total" value={loading ? "—" : String(coaches.length)} />
              <StatPill label="Active" value={loading ? "—" : String(activeCount)} />
            </div>
          </div>
          <nav className="mt-5 flex flex-wrap gap-4 text-sm">
            <Link
              href="/admin/dashboard"
              className="font-medium text-text-muted transition hover:text-text-primary"
            >
              ← Admin dashboard
            </Link>
          </nav>
        </header>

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

        <div className="mt-8 grid flex-1 gap-8 pb-10 lg:grid-cols-[minmax(300px,380px)_1fr] lg:items-start">
          <aside className="lg:sticky lg:top-8">
            <form
              onSubmit={createCoach}
              className="rounded-2xl border border-border-soft bg-surface p-6 shadow-[0_24px_80px_rgba(0,0,0,0.35)]"
            >
              <h2
                className="text-lg font-bold text-text-primary"
                style={{ fontFamily: "var(--font-display)" }}
              >
                New coach
              </h2>
              <p className="mt-1 text-xs text-text-muted">
                Password can be set now or later from the table.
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
            </form>
          </aside>

          <section className="flex min-h-[min(60vh,720px)] flex-col overflow-hidden rounded-2xl border border-border-soft bg-surface shadow-[0_24px_80px_rgba(0,0,0,0.35)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft bg-surface-muted/50 px-5 py-4 sm:px-6">
              <div>
                <h2
                  className="text-lg font-bold text-text-primary"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  All coaches
                </h2>
                <p className="mt-0.5 text-xs text-text-muted">
                  Click a coach to view full profile, onboarding, and stats.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={loading}
                className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary disabled:opacity-50"
              >
                {loading ? "Refreshing…" : "Refresh"}
              </button>
            </div>

            <div className="flex-1 overflow-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="sticky top-0 z-10 bg-surface text-text-muted">
                  <tr className="border-b border-border-soft">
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
                      <CoachRow
                        key={c.id}
                        coach={c}
                        isExpanded={expandedId === c.id}
                        detail={expandedId === c.id ? detail : null}
                        detailLoading={expandedId === c.id && detailLoading}
                        deletingId={deletingId}
                        onClick={() => handleRowClick(c.id)}
                        onPassword={() => openPasswordDialog(c)}
                        onToggleActive={() => void toggleActive(c)}
                        onDelete={() => void deleteCoach(c)}
                      />
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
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

function CoachRow({
  coach: c,
  isExpanded,
  detail,
  detailLoading,
  deletingId,
  onClick,
  onPassword,
  onToggleActive,
  onDelete,
}: {
  coach: Coach;
  isExpanded: boolean;
  detail: CoachDetail | null;
  detailLoading: boolean;
  deletingId: string | null;
  onClick: () => void;
  onPassword: () => void;
  onToggleActive: () => void;
  onDelete: () => void;
}) {
  return (
    <>
      <tr
        onClick={onClick}
        className={`cursor-pointer border-b border-border-soft/60 transition last:border-0 hover:bg-surface-muted/30 ${
          isExpanded ? "bg-surface-muted/40" : ""
        }`}
      >
        <td className="px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-bold text-primary-soft-text">
              {coachInitials(c)}
            </div>
            <div className="min-w-0">
              <div className="truncate font-semibold text-text-primary">
                {c.name ?? "Unnamed"}
              </div>
              <div className="truncate text-xs text-text-muted">{c.email ?? "—"}</div>
              {c.brand_name ? (
                <div className="truncate text-xs text-text-secondary">{c.brand_name}</div>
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
          <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={onPassword}
              className="rounded-lg border border-border-soft px-2.5 py-1.5 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
            >
              Password
            </button>
            <button
              type="button"
              onClick={onToggleActive}
              className="rounded-lg border border-border-soft px-2.5 py-1.5 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
            >
              {c.active ? "Deactivate" : "Activate"}
            </button>
            <button
              type="button"
              disabled={deletingId === c.id}
              onClick={onDelete}
              className="rounded-lg border border-red-500/30 px-2.5 py-1.5 text-xs font-medium text-red-300 transition hover:border-red-400/50 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deletingId === c.id ? "Deleting…" : "Delete"}
            </button>
          </div>
        </td>
      </tr>

      {isExpanded ? (
        <tr className="border-b border-border-soft/60">
          <td colSpan={5} className="bg-surface-muted/30 px-5 py-6 sm:px-6">
            {detailLoading ? (
              <p className="text-sm text-text-muted">Loading coach details…</p>
            ) : detail ? (
              <CoachDetailPanel detail={detail} />
            ) : (
              <p className="text-sm text-red-300">Failed to load coach details.</p>
            )}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function CoachDetailPanel({ detail }: { detail: CoachDetail }) {
  const c = detail.coach;
  const ob = detail.onboarding;
  const stats = detail.stats;

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <section className="rounded-xl border border-border-soft bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Profile
        </h3>
        <dl className="mt-4 space-y-3 text-sm">
          <DetailField label="ID" value={c.id} mono />
          <DetailField label="Name" value={c.name} />
          <DetailField label="Email" value={c.email} />
          <DetailField label="Handle" value={c.handle ? `@${c.handle}` : null} />
          <DetailField label="Brand" value={c.brand_name} />
          <DetailField label="Timezone" value={c.timezone} />
          <DetailField label="Bio" value={c.bio} />
          <DetailField label="Pitch" value={c.pitch} />
          <DetailField label="Created" value={formatDateTime(c.created_at)} />
          <DetailField label="Onboarded" value={formatDateTime(c.onboarded_at)} />
          <DetailField label="Password set" value={formatDateTime(c.password_set_at)} />
          <DetailField
            label="Dashboard password"
            value={c.has_password ? "Set" : "Not set"}
          />
          <DetailField
            label="Passcode"
            value={c.has_passcode ? "Set" : "Not set"}
          />
          <DetailField
            label="Status"
            value={c.active ? "Active" : "Inactive"}
            badge={
              c.active
                ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400"
                : "border-border-soft bg-surface-muted text-text-muted"
            }
          />
        </dl>
      </section>

      <section className="rounded-xl border border-border-soft bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Business
        </h3>
        <dl className="mt-4 space-y-3 text-sm">
          <DetailField
            label="Founder price"
            value={formatCents(c.founder_price_cents)}
          />
          <DetailField
            label="Steady price"
            value={formatCents(c.steady_price_cents)}
          />
          <DetailField label="Cohort cap" value={formatNumber(c.cohort_cap)} />
          <DetailField
            label="1:1 capacity"
            value={formatNumber(c.one_on_one_capacity)}
          />
          <DetailField
            label="1:1 price"
            value={formatCents(c.one_on_one_price_cents)}
          />
          <DetailField
            label="Accepting 1:1"
            value={
              c.is_accepting_one_on_one == null
                ? null
                : c.is_accepting_one_on_one
                  ? "Yes"
                  : "No"
            }
          />
        </dl>

        <h3 className="mt-6 text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Stats
        </h3>
        <dl className="mt-4 space-y-3 text-sm">
          <DetailField label="Total clients" value={String(stats.clients_total)} />
          <DetailField label="Active clients" value={String(stats.clients_active)} />
          <DetailField label="Waitlist" value={String(stats.clients_waitlist)} />
          <DetailField label="Paused" value={String(stats.clients_paused)} />
          <DetailField label="Cancelled" value={String(stats.clients_cancelled)} />
          <DetailField label="Programs" value={String(stats.programs_count)} />
        </dl>
      </section>

      <section className="rounded-xl border border-border-soft bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Onboarding
        </h3>
        {ob ? (
          <dl className="mt-4 space-y-3 text-sm">
            <DetailField label="Platforms" value={listJoin(ob.other_platforms)} />
            <DetailField
              label="Platform handles"
              value={formatPlatformHandles(ob.raw)}
            />
            <DetailField label="Primary platform" value={ob.primary_platform} />
            <DetailField label="Audience size" value={ob.audience_size} />
            <DetailField label="Audience asks" value={ob.audience_asks} />
            <DetailField label="Specialties" value={listJoin(ob.specialties)} />
            <DetailField label="Experience" value={ob.experience_level} />
            <DetailField label="Who you help" value={ob.who_you_help} />
            <DetailField label="Coaching style" value={ob.coaching_style} />
            <DetailField label="Offer goal" value={ob.offer_goal} />
            <DetailField label="Offer level" value={ob.offer_level} />
            <DetailField
              label="Offer length"
              value={
                ob.offer_length_weeks != null
                  ? `${ob.offer_length_weeks} weeks`
                  : null
              }
            />
            <DetailField
              label="Days per week"
              value={
                ob.offer_days_per_week != null ? String(ob.offer_days_per_week) : null
              }
            />
            <DetailField
              label="Paid offer"
              value={
                ob.offer_is_paid == null ? null : ob.offer_is_paid ? "Yes" : "No"
              }
            />
            <DetailField
              label="Offer price"
              value={formatCents(ob.offer_price_cents)}
            />
            <DetailField label="Saved" value={formatDateTime(ob.updated_at)} />
          </dl>
        ) : (
          <p className="mt-4 text-sm text-text-muted">No onboarding answers yet.</p>
        )}
      </section>
    </div>
  );
}

function DetailField({
  label,
  value,
  mono = false,
  badge,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
  badge?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="shrink-0 text-text-muted">{label}</dt>
      {badge && value ? (
        <dd>
          <span
            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] ${badge}`}
          >
            {value}
          </span>
        </dd>
      ) : (
        <dd
          className={`min-w-0 break-words text-right ${mono ? "font-mono text-xs" : ""} ${
            value ? "text-text-primary" : "text-text-muted"
          }`}
        >
          {value || "—"}
        </dd>
      )}
    </div>
  );
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatCents(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

function formatNumber(value: number | null | undefined): string {
  if (value == null) return "—";
  return String(value);
}

function listJoin(items: string[] | null | undefined): string | null {
  if (!items?.length) return null;
  return items.join(", ");
}

function formatPlatformHandles(
  raw: Record<string, unknown> | null | undefined,
): string | null {
  const handles = raw?.platform_handles;
  if (!handles || typeof handles !== "object" || Array.isArray(handles)) return null;

  const lines = Object.entries(handles as Record<string, string>)
    .filter(([, handle]) => handle?.trim())
    .map(([platform, handle]) => {
      const label =
        platform === "instagram"
          ? "Instagram"
          : platform === "tiktok"
            ? "TikTok"
            : platform === "youtube"
              ? "YouTube"
              : "Other";
      const value =
        platform === "other" ? handle.trim() : `@${handle.trim().replace(/^@/, "")}`;
      return `${label}: ${value}`;
    });

  return lines.length ? lines.join(" · ") : null;
}
