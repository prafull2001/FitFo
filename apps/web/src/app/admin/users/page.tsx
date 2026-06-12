"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { SITE_LOGO_SRC } from "@/lib/siteUrls";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

// ── Types ────────────────────────────────────────────────────────────────

interface Profile {
  id: string;
  full_name: string | null;
  username: string | null;
  instagram_handle: string | null;
  phone: string | null;
  email: string | null;
  apple_user_id: string | null;
  avatar_url: string | null;
  free_access_started_at: string | null;
  creator_pass_code: string | null;
  creator_pass_redeemed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface RevenueCatUser {
  subscription_status: string;
  product_id: string | null;
  trial_started_at: string | null;
  expires_at: string | null;
  last_event_type: string | null;
  last_event_at: string | null;
}

interface SubscriptionState {
  status: string;
  period_type: string | null;
  product_id: string | null;
  trial_start_at: string | null;
  trial_end_at: string | null;
  current_period_start_at: string | null;
  current_period_end_at: string | null;
  next_charge_amount_micros: number | null;
  next_charge_currency: string | null;
  cancel_reason: string | null;
  cancelled_at: string | null;
  last_event_type: string | null;
  last_event_at: string | null;
}

interface Onboarding {
  goals: string | null;
  sex: string | null;
  training_split: string | null;
  days_per_week: number | null;
  weight_lbs: number | null;
  height_inches: number | null;
  experience_level: string | null;
  age: number | null;
  completed_at: string | null;
}

interface AdminUser {
  profile: Profile;
  revenuecat: RevenueCatUser | null;
  subscription: SubscriptionState | null;
  onboarding: Onboarding | null;
  workout_count: number;
}

interface DetailUser {
  profile: Profile & Record<string, unknown>;
  revenuecat: RevenueCatUser | null;
  subscription: SubscriptionState | null;
  onboarding: Onboarding | null;
  recent_workouts: { id: string; title: string | null; completed_at: string | null }[];
  saved_routines: { id: string; title: string | null; created_at: string }[];
}

// ── Helpers ──────────────────────────────────────────────────────────────

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function subStatusColor(status: string | undefined | null): string {
  switch (status) {
    case "active":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
    case "trialing":
      return "border-sky-500/30 bg-sky-500/10 text-sky-300";
    case "cancelled":
      return "border-amber-500/30 bg-amber-500/10 text-amber-300";
    case "expired":
      return "border-red-500/30 bg-red-500/10 text-red-300";
    default:
      return "border-white/10 bg-white/5 text-text-muted";
  }
}

function displayName(p: Profile): string {
  return p.full_name || p.username || p.phone || p.email || p.id.slice(0, 8);
}

function resolveSubStatus(u: AdminUser): string {
  if (u.profile.creator_pass_redeemed_at) return "creator_pass";
  if (u.profile.free_access_started_at) return "free_access";
  return u.subscription?.status || u.revenuecat?.subscription_status || "unknown";
}

function formatMicros(micros: number | null, currency: string | null): string {
  if (micros == null) return "—";
  const amount = micros / 1_000_000;
  const cur = currency || "USD";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${cur}`;
  }
}

// ── Page ─────────────────────────────────────────────────────────────────

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailUser | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  const PAGE_SIZE = 50;

  const posthogProjectUrl =
    (typeof window !== "undefined" ? "" : "") ||
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_URL?.trim() ||
    "";

  useEffect(() => {
    debounceRef.current = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(debounceRef.current);
  }, [search]);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
      });
      if (debouncedSearch) params.set("search", debouncedSearch);
      const res = await fetch(`${API_BASE}/admin/users?${params}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
        throw new Error(body.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setUsers(data.users);
      setTotal(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, page]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch]);

  const fetchDetail = useCallback(async (userId: string) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`${API_BASE}/admin/users/${userId}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setDetail(await res.json());
    } catch {
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleRowClick = (userId: string) => {
    if (expandedId === userId) {
      setExpandedId(null);
      setDetail(null);
    } else {
      setExpandedId(userId);
      void fetchDetail(userId);
    }
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <main className="mx-auto max-w-[1600px] px-4 py-10 sm:px-6 lg:px-10">
      {/* Header */}
      <div className="flex flex-col gap-6 border-b border-border-soft pb-8 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-4">
          <Image
            src={SITE_LOGO_SRC}
            alt=""
            width={48}
            height={48}
            className="mt-0.5 rounded-xl"
          />
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">
              Internal
            </p>
            <h1
              className="mt-1 text-3xl font-bold text-text-primary sm:text-4xl"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Users
            </h1>
            <p className="mt-2 max-w-xl text-sm text-text-secondary">
              Every Fitfo account with Supabase profile, RevenueCat subscription,
              and workout history in one view.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/admin/dashboard"
            className="rounded-full border border-border-soft bg-surface-muted px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:border-primary/35"
          >
            App health
          </Link>
          <Link
            href="/admin/review"
            className="rounded-full border border-border-soft bg-surface-muted px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:border-primary/35"
          >
            Corpus review
          </Link>
        </div>
      </div>

      {/* Search + stats */}
      <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <input
            type="text"
            placeholder="Search by name, phone, email, username…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full max-w-md rounded-xl border border-border bg-surface-muted px-4 py-2.5 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-primary-bright sm:w-96"
          />
          {loading ? (
            <span className="text-xs text-text-muted">Loading…</span>
          ) : null}
        </div>
        <p className="text-sm text-text-muted">
          {total.toLocaleString()} user{total === 1 ? "" : "s"}
          {debouncedSearch ? ` matching "${debouncedSearch}"` : ""}
        </p>
      </div>

      {error ? (
        <div className="mt-6 rounded-xl border border-red-700/60 bg-red-950/40 p-4 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {/* Table */}
      <div className="mt-6 overflow-x-auto rounded-2xl border border-border bg-surface">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr className="border-b border-border-soft bg-surface-muted/60 text-xs uppercase tracking-[0.14em] text-text-muted">
              <th className="px-4 py-3 font-semibold">User</th>
              <th className="px-4 py-3 font-semibold">Phone / Email</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold text-right">Workouts</th>
              <th className="px-4 py-3 font-semibold">Signed up</th>
              <th className="px-4 py-3 font-semibold">Last active</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const status = resolveSubStatus(u);
              const isExpanded = expandedId === u.profile.id;
              return (
                <UserRow
                  key={u.profile.id}
                  user={u}
                  status={status}
                  isExpanded={isExpanded}
                  detail={isExpanded ? detail : null}
                  detailLoading={isExpanded && detailLoading}
                  posthogProjectUrl={posthogProjectUrl}
                  onClick={() => handleRowClick(u.profile.id)}
                />
              );
            })}
            {users.length === 0 && !loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-text-muted">
                  No users found.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 ? (
        <div className="mt-4 flex items-center justify-between">
          <button
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="rounded-lg border border-border px-4 py-2 text-sm text-text-secondary hover:text-text-primary disabled:opacity-40"
          >
            ← Previous
          </button>
          <span className="text-sm text-text-muted">
            Page {page + 1} of {totalPages}
          </span>
          <button
            disabled={page >= totalPages - 1}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-border px-4 py-2 text-sm text-text-secondary hover:text-text-primary disabled:opacity-40"
          >
            Next →
          </button>
        </div>
      ) : null}
    </main>
  );
}

// ── Row component ────────────────────────────────────────────────────────

function UserRow({
  user: u,
  status,
  isExpanded,
  detail,
  detailLoading,
  posthogProjectUrl,
  onClick,
}: {
  user: AdminUser;
  status: string;
  isExpanded: boolean;
  detail: DetailUser | null;
  detailLoading: boolean;
  posthogProjectUrl: string;
  onClick: () => void;
}) {
  const p = u.profile;
  return (
    <>
      <tr
        onClick={onClick}
        className={`cursor-pointer border-b border-border-soft transition-colors hover:bg-surface-muted/50 ${isExpanded ? "bg-surface-muted/40" : ""}`}
      >
        <td className="px-4 py-3">
          <div className="flex items-center gap-3">
            {p.avatar_url ? (
              <img
                src={p.avatar_url}
                alt=""
                className="h-8 w-8 rounded-full object-cover"
              />
            ) : (
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
                {(p.full_name || p.username || "?")[0]?.toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate font-medium text-text-primary">
                {displayName(p)}
              </p>
              {p.username ? (
                <p className="truncate text-xs text-text-muted">@{p.username}</p>
              ) : null}
            </div>
          </div>
        </td>
        <td className="px-4 py-3">
          <p className="truncate text-text-primary">{p.phone || "—"}</p>
          <p className="truncate text-xs text-text-muted">{p.email || "—"}</p>
        </td>
        <td className="px-4 py-3">
          <span
            className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] ${subStatusColor(status)}`}
          >
            {status.replace(/_/g, " ")}
          </span>
        </td>
        <td className="px-4 py-3 text-right tabular-nums text-text-primary">
          {u.workout_count}
        </td>
        <td className="px-4 py-3 text-text-secondary">{formatDate(p.created_at)}</td>
        <td className="px-4 py-3 text-text-secondary">{formatDate(p.updated_at)}</td>
      </tr>

      {isExpanded ? (
        <tr className="border-b border-border-soft">
          <td colSpan={6} className="bg-surface-muted/30 px-6 py-6">
            {detailLoading ? (
              <p className="text-sm text-text-muted">Loading details…</p>
            ) : detail ? (
              <UserDetail
                detail={detail}
                posthogProjectUrl={posthogProjectUrl}
              />
            ) : (
              <p className="text-sm text-red-400">Failed to load user details.</p>
            )}
          </td>
        </tr>
      ) : null}
    </>
  );
}

// ── Detail panel ─────────────────────────────────────────────────────────

function UserDetail({
  detail,
  posthogProjectUrl,
}: {
  detail: DetailUser;
  posthogProjectUrl: string;
}) {
  const p = detail.profile;
  const sub = detail.subscription;
  const rc = detail.revenuecat;
  const ob = detail.onboarding;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {/* Profile card */}
      <section className="rounded-xl border border-border bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Supabase Profile
        </h3>
        <dl className="mt-4 space-y-3 text-sm">
          <Field label="ID" value={p.id} mono />
          <Field label="Name" value={p.full_name} />
          <Field label="Username" value={p.username ? `@${p.username}` : null} />
          <Field label="Phone" value={p.phone} />
          <Field label="Email" value={p.email} />
          <Field label="Instagram" value={p.instagram_handle ? `@${p.instagram_handle}` : null} />
          <Field label="Apple ID" value={p.apple_user_id} mono />
          <Field label="Created" value={formatDateTime(p.created_at)} />
          <Field label="Updated" value={formatDateTime(p.updated_at)} />
          {p.creator_pass_code ? (
            <Field label="Creator pass" value={`${p.creator_pass_code} (redeemed ${formatDate(p.creator_pass_redeemed_at)})`} />
          ) : null}
          {p.free_access_started_at ? (
            <Field label="Free access" value={formatDate(p.free_access_started_at)} />
          ) : null}
        </dl>

        {/* External links */}
        <div className="mt-5 flex flex-wrap gap-2">
          {posthogProjectUrl ? (
            <a
              href={`${posthogProjectUrl}/person/${p.id}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-full border border-border-soft bg-surface-raised px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-primary/40"
            >
              PostHog →
            </a>
          ) : null}
          <a
            href={`https://app.revenuecat.com/customers/${p.id}`}
            target="_blank"
            rel="noreferrer"
            className="rounded-full border border-border-soft bg-surface-raised px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-primary/40"
          >
            RevenueCat →
          </a>
        </div>
      </section>

      {/* Subscription card */}
      <section className="rounded-xl border border-border bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Subscription
        </h3>
        {sub ? (
          <dl className="mt-4 space-y-3 text-sm">
            <Field label="Status" value={sub.status} badge={subStatusColor(sub.status)} />
            <Field label="Period type" value={sub.period_type} />
            <Field label="Product" value={sub.product_id} />
            <Field label="Trial start" value={formatDateTime(sub.trial_start_at)} />
            <Field label="Trial end" value={formatDateTime(sub.trial_end_at)} />
            <Field label="Period start" value={formatDateTime(sub.current_period_start_at)} />
            <Field label="Period end" value={formatDateTime(sub.current_period_end_at)} />
            <Field
              label="Next charge"
              value={formatMicros(sub.next_charge_amount_micros, sub.next_charge_currency)}
            />
            {sub.cancel_reason ? (
              <Field label="Cancel reason" value={sub.cancel_reason} />
            ) : null}
            {sub.cancelled_at ? (
              <Field label="Cancelled at" value={formatDateTime(sub.cancelled_at)} />
            ) : null}
            <Field label="Last event" value={sub.last_event_type} />
            <Field label="Last event at" value={formatDateTime(sub.last_event_at)} />
          </dl>
        ) : rc ? (
          <dl className="mt-4 space-y-3 text-sm">
            <Field label="Status" value={rc.subscription_status} badge={subStatusColor(rc.subscription_status)} />
            <Field label="Product" value={rc.product_id} />
            <Field label="Trial started" value={formatDateTime(rc.trial_started_at)} />
            <Field label="Expires" value={formatDateTime(rc.expires_at)} />
            <Field label="Last event" value={rc.last_event_type} />
          </dl>
        ) : (
          <p className="mt-4 text-sm text-text-muted">No subscription data.</p>
        )}

        {ob ? (
          <>
            <h3 className="mt-6 text-xs font-bold uppercase tracking-[0.2em] text-primary">
              Onboarding
            </h3>
            <dl className="mt-4 space-y-3 text-sm">
              <Field label="Goals" value={ob.goals} />
              <Field label="Sex" value={ob.sex} />
              <Field label="Split" value={ob.training_split} />
              <Field label="Days/week" value={ob.days_per_week != null ? String(ob.days_per_week) : null} />
              <Field label="Weight" value={ob.weight_lbs != null ? `${ob.weight_lbs} lbs` : null} />
              <Field label="Height" value={ob.height_inches != null ? `${Math.floor(ob.height_inches / 12)}'${ob.height_inches % 12}"` : null} />
              <Field label="Experience" value={ob.experience_level} />
              <Field label="Age" value={ob.age != null ? String(ob.age) : null} />
              <Field label="Completed" value={formatDateTime(ob.completed_at)} />
            </dl>
          </>
        ) : null}
      </section>

      {/* Activity card */}
      <section className="rounded-xl border border-border bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Recent Workouts
        </h3>
        {detail.recent_workouts.length > 0 ? (
          <ul className="mt-4 space-y-2">
            {detail.recent_workouts.map((w) => (
              <li
                key={w.id}
                className="flex items-center justify-between rounded-lg bg-surface-muted px-3 py-2"
              >
                <span className="truncate text-sm text-text-primary">
                  {w.title || "Untitled"}
                </span>
                <span className="shrink-0 text-xs text-text-muted">
                  {formatDate(w.completed_at)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-text-muted">No completed workouts.</p>
        )}

        <h3 className="mt-6 text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Saved Routines
        </h3>
        {detail.saved_routines.length > 0 ? (
          <ul className="mt-4 space-y-2">
            {detail.saved_routines.map((r) => (
              <li
                key={r.id}
                className="flex items-center justify-between rounded-lg bg-surface-muted px-3 py-2"
              >
                <span className="truncate text-sm text-text-primary">
                  {r.title || "Untitled"}
                </span>
                <span className="shrink-0 text-xs text-text-muted">
                  {formatDate(r.created_at)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-text-muted">No saved routines.</p>
        )}
      </section>
    </div>
  );
}

// ── Field component ──────────────────────────────────────────────────────

function Field({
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
          className={`text-right ${mono ? "font-mono text-xs" : ""} ${value ? "text-text-primary" : "text-text-muted"}`}
        >
          {value || "—"}
        </dd>
      )}
    </div>
  );
}
