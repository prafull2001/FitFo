"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { SITE_LOGO_SRC } from "@/lib/siteUrls";

const ADMIN_USERS_API = "/api/admin/users";
const PAGE_SIZE = 50;
const INSTAGRAM_DM_MESSAGE = `Hey bro, this is Nirv from the Fitfo team.

Just wanted to reach out personally and see if you've got any feedback. What's working, what's not, what you wanna see us build next.

We're just getting started and your support genuinely means a lot.

Appreciate you and keep crushing it 🤝`;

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
  creator_code_trial_code?: string | null;
  creator_code_trial_expires_at?: string | null;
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
  goals: string[] | string | null;
  sex: string | null;
  training_split: string | null;
  custom_split_notes?: string | null;
  days_per_week: number | null;
  weight_lbs: number | null;
  height_inches: number | null;
  experience_level: string | null;
  age: number | null;
  birth_date?: string | null;
  completed_at: string | null;
}

interface Activity {
  workout_count: number;
  saved_count: number;
  import_count: number;
  last_workout_at: string | null;
  last_import_at: string | null;
  last_active_at: string | null;
}

interface Outreach {
  instagram_dm_url: string | null;
  instagram_profile_url: string | null;
  revenuecat_customer_url: string | null;
  posthog_person_url: string | null;
}

interface AdminUser {
  profile: Profile;
  revenuecat: RevenueCatUser | null;
  subscription: SubscriptionState | null;
  onboarding: Onboarding | null;
  activity: Activity;
  outreach: Outreach;
  workout_count: number;
}

interface DetailUser extends AdminUser {
  profile: Profile & Record<string, unknown>;
  subscription_fetch_error?: string | null;
  recent_workouts: {
    id: string;
    title: string | null;
    completed_at: string | null;
    created_at: string | null;
  }[];
  saved_routines: {
    id: string;
    title: string | null;
    created_at: string | null;
    saved_at?: string | null;
  }[];
  recent_imports: {
    id: string;
    source_url: string | null;
    status: string | null;
    created_at: string | null;
    updated_at: string | null;
  }[];
}

type SortField =
  | "signed_up"
  | "last_active"
  | "workouts"
  | "imports"
  | "subscription"
  | "instagram";
type SortDirection = "asc" | "desc";

// ── Helpers ──────────────────────────────────────────────────────────────

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "-";
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "2-digit" }),
  });
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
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
    case "creator_pass":
    case "free_access":
      return "border-violet-500/30 bg-violet-500/10 text-violet-200";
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
  if (micros == null) return "-";
  const amount = micros / 1_000_000;
  const cur = currency || "USD";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: cur,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${cur}`;
  }
}

function goalsLabel(goals: Onboarding["goals"]): string | null {
  if (Array.isArray(goals)) return goals.join(", ");
  return goals;
}

function defaultDirection(field: SortField): SortDirection {
  return field === "instagram" || field === "subscription" ? "asc" : "desc";
}

function copyTextWithSelection(text: string): boolean {
  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.setAttribute("readonly", "");
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  textArea.style.top = "0";
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();

  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(textArea);
  }
}

async function copyInstagramDmMessage(): Promise<boolean> {
  if (copyTextWithSelection(INSTAGRAM_DM_MESSAGE)) {
    return true;
  }
  if (!navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(INSTAGRAM_DM_MESSAGE);
    return true;
  } catch {
    return false;
  }
}

function openInstagramDmWithMessage(
  event: React.MouseEvent<HTMLAnchorElement>,
  href: string,
  options: {
    onCopyResult?: (copied: boolean) => void;
    stopPropagation?: boolean;
  } = {},
): void {
  event.preventDefault();
  if (options.stopPropagation) {
    event.stopPropagation();
  }

  const copyResult = copyInstagramDmMessage();
  window.open(href, "_blank", "noopener,noreferrer");
  void copyResult.then((copied) => options.onCopyResult?.(copied));
}

async function readApiError(res: Response): Promise<string> {
  const body = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
  return typeof body.detail === "string" ? body.detail : `HTTP ${res.status}`;
}

// ── Page ─────────────────────────────────────────────────────────────────

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sort, setSort] = useState<SortField>("workouts");
  const [direction, setDirection] = useState<SortDirection>("desc");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailUser | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [dmNotice, setDmNotice] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const listKeyRef = useRef("");
  const fetchGenerationRef = useRef(0);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    debounceRef.current = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(debounceRef.current);
  }, [search]);

  const listKey = `${debouncedSearch}|${sort}|${direction}`;

  const fetchUsersPage = useCallback(
    async (offset: number, append: boolean) => {
      const generation = fetchGenerationRef.current;
      if (append) {
        if (loadingMoreRef.current) {
          return;
        }
        loadingMoreRef.current = true;
        setLoadingMore(true);
      } else {
        loadingMoreRef.current = false;
        setLoading(true);
      }
      setError(null);
      try {
        const params = new URLSearchParams({
          limit: String(PAGE_SIZE),
          offset: String(offset),
          sort,
          direction,
        });
        if (debouncedSearch) params.set("search", debouncedSearch);

        const res = await fetch(`${ADMIN_USERS_API}?${params}`, {
          cache: "no-store",
        });
        if (generation !== fetchGenerationRef.current) {
          return;
        }
        if (res.status === 401) {
          setNeedsLogin(true);
          setUsers([]);
          setTotal(0);
          return;
        }
        if (!res.ok) {
          throw new Error(await readApiError(res));
        }
        const data = (await res.json()) as { users: AdminUser[]; total: number };
        if (generation !== fetchGenerationRef.current) {
          return;
        }
        setUsers((current) =>
          append ? [...current, ...data.users] : data.users,
        );
        setTotal(data.total);
        setNeedsLogin(false);
      } catch (err) {
        if (generation !== fetchGenerationRef.current) {
          return;
        }
        setError(err instanceof Error ? err.message : String(err));
        if (!append) {
          setUsers([]);
          setTotal(0);
        }
      } finally {
        if (generation === fetchGenerationRef.current) {
          if (append) {
            loadingMoreRef.current = false;
            setLoadingMore(false);
          } else {
            setLoading(false);
          }
        }
      }
    },
    [debouncedSearch, direction, sort],
  );

  useEffect(() => {
    if (listKeyRef.current !== listKey) {
      listKeyRef.current = listKey;
      fetchGenerationRef.current += 1;
      setUsers([]);
      setTotal(0);
      setExpandedId(null);
      setDetail(null);
      void fetchUsersPage(0, false);
    }
  }, [fetchUsersPage, listKey]);

  const hasMore = users.length < total;

  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node || !hasMore || loading || loadingMore) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (
          !entries[0]?.isIntersecting ||
          loadingMoreRef.current ||
          loading ||
          loadingMore
        ) {
          return;
        }
        void fetchUsersPage(users.length, true);
      },
      { rootMargin: "240px 0px" },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [fetchUsersPage, hasMore, loading, loadingMore, users.length]);

  const fetchDetail = useCallback(async (userId: string) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`${ADMIN_USERS_API}/${userId}`, {
        cache: "no-store",
      });
      if (res.status === 401) {
        setNeedsLogin(true);
        setDetail(null);
        return;
      }
      if (!res.ok) {
        const body = await res.text();
        console.error("[admin/users] detail fetch failed", {
          userId,
          status: res.status,
          body,
        });
        throw new Error(`HTTP ${res.status}`);
      }
      const detail = (await res.json()) as DetailUser;
      if (detail.subscription_fetch_error) {
        console.error("[admin/users] subscription fetch failed", {
          userId,
          error: detail.subscription_fetch_error,
          revenuecat: detail.revenuecat,
          subscription: detail.subscription,
        });
      }
      setDetail(detail);
    } catch (error) {
      console.error("[admin/users] detail fetch error", { userId, error });
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleSort = (field: SortField) => {
    if (sort === field) {
      setDirection((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }
    setSort(field);
    setDirection(defaultDirection(field));
  };

  const handleRowClick = (userId: string) => {
    if (expandedId === userId) {
      setExpandedId(null);
      setDetail(null);
    } else {
      setExpandedId(userId);
      void fetchDetail(userId);
    }
  };

  const handleInstagramDmClick = useCallback(
    (
      event: React.MouseEvent<HTMLAnchorElement>,
      href: string,
      options: { stopPropagation?: boolean } = {},
    ) => {
      openInstagramDmWithMessage(event, href, {
        ...options,
        onCopyResult: (copied) => {
          setDmNotice(
            copied
              ? "Message copied. Paste it into the Instagram DM."
              : "Instagram opened. Copy failed, so paste the template manually.",
          );
          window.setTimeout(() => setDmNotice(null), 5000);
        },
      });
    },
    [],
  );

  if (needsLogin) {
    return <AdminLoginPanel onAuthenticated={() => void fetchUsersPage(0, false)} />;
  }

  return (
    <main className="mx-auto max-w-[1600px] px-4 py-10 sm:px-6 lg:px-10">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft pb-8">
        <h1
          className="text-3xl font-bold text-text-primary sm:text-4xl"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Users
        </h1>
        <Link
          href="/admin/cancellations"
          className="cta-lift inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-primary/25 ring-2 ring-primary/40 transition hover:bg-primary-bright hover:shadow-primary/40"
        >
          View cancellations →
        </Link>
      </div>

      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <label className="block w-full sm:max-w-xl">
          <span className="sr-only">Search users</span>
          <input
            type="text"
            placeholder="Search name, phone, email, username, Instagram..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 w-full rounded-lg border border-border bg-surface-muted px-4 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-primary-bright"
          />
        </label>
        <p className="text-sm text-text-muted sm:text-right">
          {loading && users.length === 0
            ? "Loading..."
            : `${total.toLocaleString()} user${total === 1 ? "" : "s"}`}
          {!loading || users.length > 0
            ? debouncedSearch
              ? ` matching "${debouncedSearch}"`
              : " · top users first"
            : null}
          {users.length > 0 && total > users.length
            ? ` · showing ${users.length.toLocaleString()}`
            : null}
        </p>
      </div>

      {error ? (
        <div className="mt-6 rounded-lg border border-red-700/60 bg-red-950/40 p-4 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {dmNotice ? (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg border border-primary/30 bg-surface-raised px-4 py-3 text-sm font-medium text-text-primary shadow-2xl">
          {dmNotice}
        </div>
      ) : null}

      <div className="mt-6 overflow-hidden rounded-lg border border-border bg-surface">
        <table className="w-full table-fixed text-left text-xs">
          <colgroup>
            <col className="w-[19%]" />
            <col className="w-[17%]" />
            <col className="w-[12%]" />
            <col className="w-[10%]" />
            <col className="w-[7%]" />
            <col className="w-[8%]" />
            <col className="w-[9%]" />
            <col className="w-[9%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-border-soft bg-surface-muted/60 text-[10px] uppercase tracking-wide text-text-muted">
              <th className="px-2 py-2 font-semibold">User</th>
              <th className="px-2 py-2 font-semibold">Contact</th>
              <th className="px-2 py-2 font-semibold">
                <SortButton
                  field="instagram"
                  label="IG"
                  sort={sort}
                  direction={direction}
                  onSort={handleSort}
                />
              </th>
              <th className="px-2 py-2 font-semibold">
                <SortButton
                  field="subscription"
                  label="Status"
                  sort={sort}
                  direction={direction}
                  onSort={handleSort}
                />
              </th>
              <th className="px-2 py-2 text-right font-semibold">
                <SortButton
                  field="workouts"
                  label="Wk"
                  sort={sort}
                  direction={direction}
                  onSort={handleSort}
                  align="right"
                />
              </th>
              <th className="px-2 py-2 text-right font-semibold">
                <SortButton
                  field="imports"
                  label="Imp"
                  sort={sort}
                  direction={direction}
                  onSort={handleSort}
                  align="right"
                />
              </th>
              <th className="px-2 py-2 font-semibold">
                <SortButton
                  field="signed_up"
                  label="Joined"
                  sort={sort}
                  direction={direction}
                  onSort={handleSort}
                />
              </th>
              <th className="px-2 py-2 font-semibold">
                <SortButton
                  field="last_active"
                  label="Active"
                  sort={sort}
                  direction={direction}
                  onSort={handleSort}
                />
              </th>
            </tr>
          </thead>
          <tbody>
            {loading && users.length === 0
              ? Array.from({ length: 8 }).map((_, index) => (
                  <tr key={`skeleton-${index}`} className="border-b border-border-soft">
                    <td colSpan={8} className="px-2 py-3">
                      <div className="h-7 animate-pulse rounded bg-surface-muted/80" />
                    </td>
                  </tr>
                ))
              : null}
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
                  onClick={() => handleRowClick(u.profile.id)}
                  onInstagramDmClick={handleInstagramDmClick}
                />
              );
            })}
            {users.length === 0 && !loading ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-text-muted">
                  No users found.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {hasMore ? (
        <div
          ref={loadMoreRef}
          className="mt-4 flex items-center justify-center py-4 text-sm text-text-muted"
        >
          {loadingMore ? "Loading more users..." : "Scroll for more"}
        </div>
      ) : users.length > 0 ? (
        <p className="mt-4 text-center text-sm text-text-muted">
          All {total.toLocaleString()} users loaded.
        </p>
      ) : null}
    </main>
  );
}

// ── Login ────────────────────────────────────────────────────────────────

function AdminLoginPanel({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        throw new Error(await readApiError(res));
      }
      setPassword("");
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-16">
      <div className="rounded-lg border border-border bg-surface p-6">
        <div className="flex items-center gap-3">
          <Image src={SITE_LOGO_SRC} alt="" width={40} height={40} />
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">
              Internal
            </p>
            <h1
              className="text-2xl font-bold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Admin login
            </h1>
          </div>
        </div>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="block">
            <span className="mb-2 block text-sm font-medium text-text-secondary">
              Admin password
            </span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              className="h-11 w-full rounded-lg border border-border bg-surface-muted px-4 text-sm text-text-primary outline-none focus:border-primary-bright"
            />
          </label>
          {error ? (
            <p className="rounded-lg border border-red-700/60 bg-red-950/40 px-3 py-2 text-sm text-red-300">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={submitting || !password}
            className="h-11 w-full rounded-lg bg-primary px-4 text-sm font-bold text-white transition-colors hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? "Checking..." : "Log in"}
          </button>
        </form>
      </div>
    </main>
  );
}

// ── Table Controls ───────────────────────────────────────────────────────

function SortButton({
  field,
  label,
  sort,
  direction,
  onSort,
  align = "left",
}: {
  field: SortField;
  label: string;
  sort: SortField;
  direction: SortDirection;
  onSort: (field: SortField) => void;
  align?: "left" | "right";
}) {
  const active = sort === field;
  const arrow = active ? (direction === "asc" ? "^" : "v") : "";
  return (
    <button
      type="button"
      onClick={() => onSort(field)}
      className={`inline-flex w-full items-center gap-0.5 text-[10px] font-semibold uppercase tracking-wide transition-colors hover:text-text-primary ${
        align === "right" ? "justify-end" : "justify-start"
      } ${active ? "text-primary-soft-text" : "text-text-muted"}`}
    >
      <span>{label}</span>
      {arrow ? <span aria-hidden>{arrow}</span> : null}
    </button>
  );
}

// ── Row component ────────────────────────────────────────────────────────

function UserRow({
  user: u,
  status,
  isExpanded,
  detail,
  detailLoading,
  onClick,
  onInstagramDmClick,
}: {
  user: AdminUser;
  status: string;
  isExpanded: boolean;
  detail: DetailUser | null;
  detailLoading: boolean;
  onClick: () => void;
  onInstagramDmClick: (
    event: React.MouseEvent<HTMLAnchorElement>,
    href: string,
    options?: { stopPropagation?: boolean },
  ) => void;
}) {
  const p = u.profile;
  const instagram = p.instagram_handle ? `@${p.instagram_handle}` : "-";
  return (
    <>
      <tr
        onClick={onClick}
        className={`cursor-pointer border-b border-border-soft transition-colors hover:bg-surface-muted/50 ${isExpanded ? "bg-surface-muted/40" : ""}`}
      >
        <td className="px-2 py-2">
          <div className="flex items-center gap-2">
            {p.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={p.avatar_url}
                alt=""
                className="h-7 w-7 shrink-0 rounded-full object-cover"
              />
            ) : (
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">
                {(p.full_name || p.username || "?")[0]?.toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate font-medium text-text-primary">
                {displayName(p)}
              </p>
              {p.username ? (
                <p className="truncate text-[10px] text-text-muted">@{p.username}</p>
              ) : null}
            </div>
          </div>
        </td>
        <td className="px-2 py-2">
          <p className="truncate text-text-primary">{p.phone || p.email || "-"}</p>
          {p.phone && p.email ? (
            <p className="truncate text-[10px] text-text-muted">{p.email}</p>
          ) : null}
        </td>
        <td className="px-2 py-2">
          <div className="flex min-w-0 items-center gap-1">
            <span
              className={`truncate ${p.instagram_handle ? "text-text-primary" : "text-text-muted"}`}
              title={instagram}
            >
              {p.instagram_handle ? `@${p.instagram_handle}` : "-"}
            </span>
            {u.outreach.instagram_dm_url ? (
              <a
                href={u.outreach.instagram_dm_url}
                target="_blank"
                rel="noreferrer noopener"
                title="Copy message and open Instagram DM"
                onClick={(event) =>
                  onInstagramDmClick(event, u.outreach.instagram_dm_url!, {
                    stopPropagation: true,
                  })
                }
                className="shrink-0 rounded-full border border-border-soft px-1.5 py-0.5 text-[10px] font-semibold text-primary transition-colors hover:border-primary/40"
              >
                DM
              </a>
            ) : null}
          </div>
        </td>
        <td className="px-2 py-2">
          <span
            className={`inline-flex max-w-full truncate rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${subStatusColor(status)}`}
            title={status.replace(/_/g, " ")}
          >
            {status.replace(/_/g, " ")}
          </span>
        </td>
        <td className="px-2 py-2 text-right tabular-nums text-text-primary">
          {u.activity.workout_count}
        </td>
        <td className="px-2 py-2 text-right tabular-nums text-text-primary">
          {u.activity.import_count}
          <span className="text-[10px] text-text-muted">/{u.activity.saved_count}</span>
        </td>
        <td className="whitespace-nowrap px-2 py-2 text-text-secondary">
          {formatShortDate(p.created_at)}
        </td>
        <td className="whitespace-nowrap px-2 py-2 text-text-secondary">
          {formatShortDate(u.activity.last_active_at)}
        </td>
      </tr>

      {isExpanded ? (
        <tr className="border-b border-border-soft">
          <td colSpan={8} className="bg-surface-muted/30 px-4 py-5">
            {detailLoading ? (
              <p className="text-sm text-text-muted">Loading details...</p>
            ) : detail ? (
              <UserDetail
                detail={detail}
                onInstagramDmClick={onInstagramDmClick}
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
  onInstagramDmClick,
}: {
  detail: DetailUser;
  onInstagramDmClick: (
    event: React.MouseEvent<HTMLAnchorElement>,
    href: string,
    options?: { stopPropagation?: boolean },
  ) => void;
}) {
  const p = detail.profile;
  const sub = detail.subscription;
  const rc = detail.revenuecat;
  const ob = detail.onboarding;

  return (
    <div className="grid gap-5 lg:grid-cols-4">
      <section className="rounded-lg border border-border bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Profile
        </h3>
        <dl className="mt-4 space-y-3 text-sm">
          <Field label="ID" value={p.id} mono />
          <Field label="Name" value={p.full_name} />
          <Field label="Username" value={p.username ? `@${p.username}` : null} />
          <Field label="Phone" value={p.phone} />
          <Field label="Email" value={p.email} />
          <Field
            label="Instagram"
            value={p.instagram_handle ? `@${p.instagram_handle}` : null}
          />
          <Field label="Apple ID" value={p.apple_user_id} mono />
          <Field label="Created" value={formatDateTime(p.created_at)} />
          <Field label="Updated" value={formatDateTime(p.updated_at)} />
          {p.creator_pass_code ? (
            <Field
              label="Creator pass"
              value={`${p.creator_pass_code} (${formatDate(p.creator_pass_redeemed_at)})`}
            />
          ) : null}
          {p.creator_code_trial_code ? (
            <Field
              label="Creator code"
              value={`${p.creator_code_trial_code} (${formatDate(p.creator_code_trial_expires_at)})`}
            />
          ) : null}
          {p.free_access_started_at ? (
            <Field label="Free access" value={formatDate(p.free_access_started_at)} />
          ) : null}
        </dl>

        <div className="mt-5 flex flex-wrap gap-2">
          {detail.outreach.instagram_dm_url ? (
            <ExternalPill
              href={detail.outreach.instagram_dm_url}
              label="DM"
              onClick={(event) =>
                onInstagramDmClick(event, detail.outreach.instagram_dm_url!)
              }
              title="Copy message and open Instagram DM"
            />
          ) : null}
          {detail.outreach.instagram_profile_url ? (
            <ExternalPill
              href={detail.outreach.instagram_profile_url}
              label="Instagram"
            />
          ) : null}
          {detail.outreach.posthog_person_url ? (
            <ExternalPill href={detail.outreach.posthog_person_url} label="PostHog" />
          ) : null}
          {detail.outreach.revenuecat_customer_url ? (
            <ExternalPill
              href={detail.outreach.revenuecat_customer_url}
              label="RevenueCat"
            />
          ) : null}
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-5">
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
            <Field
              label="Period start"
              value={formatDateTime(sub.current_period_start_at)}
            />
            <Field
              label="Period end"
              value={formatDateTime(sub.current_period_end_at)}
            />
            <Field
              label="Next charge"
              value={formatMicros(
                sub.next_charge_amount_micros,
                sub.next_charge_currency,
              )}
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
            <Field
              label="Status"
              value={rc.subscription_status}
              badge={subStatusColor(rc.subscription_status)}
            />
            <Field label="Product" value={rc.product_id} />
            <Field label="Trial started" value={formatDateTime(rc.trial_started_at)} />
            <Field label="Expires" value={formatDateTime(rc.expires_at)} />
            <Field label="Last event" value={rc.last_event_type} />
            <Field label="Last event at" value={formatDateTime(rc.last_event_at)} />
          </dl>
        ) : (
          <p className="mt-4 text-sm text-text-muted">No subscription data.</p>
        )}
      </section>

      <section className="rounded-lg border border-border bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Activity
        </h3>
        <dl className="mt-4 space-y-3 text-sm">
          <Field label="Completed" value={String(detail.activity.workout_count)} />
          <Field label="Imports" value={String(detail.activity.import_count)} />
          <Field label="Saved" value={String(detail.activity.saved_count)} />
          <Field
            label="Last workout"
            value={formatDateTime(detail.activity.last_workout_at)}
          />
          <Field
            label="Last import"
            value={formatDateTime(detail.activity.last_import_at)}
          />
          <Field
            label="Last active"
            value={formatDateTime(detail.activity.last_active_at)}
          />
        </dl>

        {ob ? (
          <>
            <h3 className="mt-6 text-xs font-bold uppercase tracking-[0.2em] text-primary">
              Onboarding
            </h3>
            <dl className="mt-4 space-y-3 text-sm">
              <Field label="Goals" value={goalsLabel(ob.goals)} />
              <Field label="Sex" value={ob.sex} />
              <Field label="Split" value={ob.training_split} />
              <Field label="Custom split" value={ob.custom_split_notes} />
              <Field
                label="Days/week"
                value={ob.days_per_week != null ? String(ob.days_per_week) : null}
              />
              <Field
                label="Weight"
                value={ob.weight_lbs != null ? `${ob.weight_lbs} lbs` : null}
              />
              <Field
                label="Height"
                value={
                  ob.height_inches != null
                    ? `${Math.floor(ob.height_inches / 12)}'${ob.height_inches % 12}"`
                    : null
                }
              />
              <Field label="Experience" value={ob.experience_level} />
              <Field label="Age" value={ob.age != null ? String(ob.age) : null} />
              <Field label="Birth date" value={ob.birth_date} />
              <Field label="Completed" value={formatDateTime(ob.completed_at)} />
            </dl>
          </>
        ) : null}
      </section>

      <section className="rounded-lg border border-border bg-surface p-5">
        <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
          Recent
        </h3>
        <RecentList
          title="Workouts"
          empty="No completed workouts."
          items={detail.recent_workouts.map((workout) => ({
            id: workout.id,
            label: workout.title || "Untitled",
            meta: formatDate(workout.completed_at || workout.created_at),
          }))}
        />
        <RecentList
          title="Imports"
          empty="No imports."
          items={detail.recent_imports.map((item) => ({
            id: item.id,
            label: item.status || "import",
            meta: formatDate(item.created_at),
          }))}
        />
        <RecentList
          title="Saved"
          empty="No saved routines."
          items={detail.saved_routines.map((routine) => ({
            id: routine.id,
            label: routine.title || "Untitled",
            meta: formatDate(routine.saved_at || routine.created_at),
          }))}
        />
      </section>
    </div>
  );
}

function ExternalPill({
  href,
  label,
  onClick,
  title,
}: {
  href: string;
  label: string;
  onClick?: (event: React.MouseEvent<HTMLAnchorElement>) => void;
  title?: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      title={title}
      onClick={onClick}
      className="rounded-full border border-border-soft bg-surface-raised px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-primary/40"
    >
      {label}
    </a>
  );
}

function RecentList({
  title,
  empty,
  items,
}: {
  title: string;
  empty: string;
  items: { id: string; label: string; meta: string }[];
}) {
  return (
    <div className="mt-4">
      <h4 className="text-xs font-semibold uppercase tracking-[0.16em] text-text-muted">
        {title}
      </h4>
      {items.length > 0 ? (
        <ul className="mt-2 space-y-2">
          {items.slice(0, 5).map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-lg bg-surface-muted px-3 py-2"
            >
              <span className="truncate text-sm text-text-primary">
                {item.label}
              </span>
              <span className="shrink-0 text-xs text-text-muted">{item.meta}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-text-muted">{empty}</p>
      )}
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
          className={`min-w-0 break-words text-right ${mono ? "font-mono text-xs" : ""} ${value ? "text-text-primary" : "text-text-muted"}`}
        >
          {value || "-"}
        </dd>
      )}
    </div>
  );
}
