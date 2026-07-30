"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CreditCard,
  Flame,
  KeyRound,
  LayoutGrid,
  MessageCircle,
  type LucideIcon,
} from "lucide-react";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { AdminDetailModal } from "@/components/admin/AdminDetailModal";
import {
  UserCoachingPanel,
  type CoachingStatus,
} from "@/components/admin/UserCoachingPanel";
import {
  AccountRecoveryPanel,
  type AuthSummary,
  type LoginCredential,
  type UsernameAlias,
} from "@/components/admin/AccountRecoveryPanel";
import { SignInMethodsPanel } from "@/components/admin/SignInMethodsPanel";
import { MergeAccountsPanel } from "@/components/admin/MergeAccountsPanel";
import { SubscriptionAccessPanel } from "@/components/admin/SubscriptionAccessPanel";
import { StreakRestorePanel } from "@/components/admin/StreakRestorePanel";
import { AdminConfirmModal } from "@/components/admin/AdminConfirmModal";
import {
  GiveProByUsernamePanel,
  grantPermanentProByUserId,
} from "@/components/admin/GiveProByUsernamePanel";
import { useCallback, useEffect, useRef, useState, Suspense, type ReactNode } from "react";

import { SITE_LOGO_SRC } from "@/lib/siteUrls";
import {
  formatIntakeChoice,
  formatIntakeEquipment,
  formatIntakeExperience,
  formatIntakeGoal,
  TRAINING_SPLIT_LABELS,
} from "@/lib/clientIntakeDisplay";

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
  google_user_id?: string | null;
  avatar_url: string | null;
  free_access_started_at: string | null;
  creator_pass_code: string | null;
  creator_pass_redeemed_at: string | null;
  creator_code_trial_code?: string | null;
  creator_code_trial_expires_at?: string | null;
  referral_code?: string | null;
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

interface AppActivity {
  app_version: string | null;
  platform: string | null;
  last_seen_at: string | null;
}

interface AppVersionAdoption {
  available: boolean;
  days: number;
  total_active_users: number;
  newest_version: string | null;
  newest_version_users: number;
  newest_version_adoption: number | null;
  versions: {
    app_version: string;
    platform: string;
    users: number;
  }[];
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
  app_activity?: AppActivity | null;
  outreach: Outreach;
  workout_count: number;
}

interface DetailUser extends AdminUser {
  profile: Profile & Record<string, unknown>;
  auth?: AuthSummary;
  username_aliases?: UsernameAlias[];
  login_credentials?: LoginCredential[];
  credentials_limit?: number;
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
  engagement_intel?: EngagementIntel;
  coaching?: CoachingStatus | null;
}

interface EngagementIntel {
  verdict: string;
  severity: "healthy" | "low" | "medium" | "high";
  funnel_stage: string;
  why_not_using: string[];
  timing: {
    days_since_signup: number | null;
    days_since_last_active: number | null;
    days_since_last_workout: number | null;
    days_idle: number | null;
    hours_signup_to_onboarding: number | null;
    hours_onboarding_to_first_workout: number | null;
    hours_signup_to_first_workout: number | null;
    time_to_first_workout_bucket: string;
    time_to_first_workout_label: string;
  };
  counts: {
    workouts_completed: number;
    saved_routines: number;
    saved_non_import: number;
    imports: number;
    failed_imports: number;
    scheduled_workouts: number;
    coach_messages: number;
    push_tokens: number;
    friends: number;
    referrals_made: number;
  };
  signals: {
    onboarding_completed: boolean;
    has_push_token: boolean;
    has_active_session: boolean;
    has_abandoned_session: boolean;
    has_saved_but_never_worked_out: boolean;
    has_imported_but_never_worked_out: boolean;
    has_scheduled_workout: boolean;
    used_coach: boolean;
    subscription_status: string;
    was_referred: boolean;
    referred_others: boolean;
    has_cancellation_feedback: boolean;
    has_instagram: boolean;
    has_email: boolean;
    timezone: string | null;
  };
  streak: { current_days: number; longest_days: number };
  acquisition: {
    channel: string;
    referral_code: string | null;
    referred_by_user_id: string | null;
    referrals_made: number;
  };
  onboarding_commitment: {
    goals: string[] | string | null;
    days_per_week: number | null;
    experience_level: string | null;
    training_split: string | null;
    available_equipment: string[] | null;
  };
  active_session: {
    title: string | null;
    started_at: string | null;
    last_seen_at: string | null;
    is_paused: boolean | null;
    completed_set_count: number | null;
    total_set_count: number | null;
  } | null;
  recent_ingestion_jobs: {
    id: string;
    status: string | null;
    source_url: string | null;
    error: string | null;
    created_at: string | null;
  }[];
  cancellation_feedback: {
    id: string;
    cancel_reason: string | null;
    wants_cancellation: boolean | null;
    created_at: string | null;
  }[];
  upcoming_scheduled: {
    id: string;
    scheduled_for: string | null;
    created_at: string | null;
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

// Adult height band (matches API clamps) — impossible legacy values (e.g. a
// lone "6" stored as inches) render as "—" instead of 0'6".
function formatHeightInchesGuarded(inches: number | null | undefined): string | null {
  if (inches == null || !Number.isFinite(inches)) return null;
  const rounded = Math.round(inches);
  if (rounded < 36 || rounded > 96) return null;
  return `${Math.floor(rounded / 12)}'${rounded % 12}"`;
}

function goalsLabel(goals: Onboarding["goals"] | string[] | string | null): string | null {
  if (Array.isArray(goals)) {
    const labeled = goals
      .map((g) => formatIntakeGoal(String(g)))
      .filter((g): g is string => Boolean(g));
    return labeled.length ? labeled.join(", ") : null;
  }
  return formatIntakeGoal(goals ?? null);
}

function severityAccent(severity: EngagementIntel["severity"]): string {
  switch (severity) {
    case "healthy":
      return "border-l-emerald-500/60";
    case "low":
      return "border-l-amber-500/60";
    case "medium":
      return "border-l-orange-500/60";
    case "high":
      return "border-l-red-500/60";
    default:
      return "border-l-border";
  }
}

function frictionChips(intel: EngagementIntel): { label: string; warn: boolean }[] {
  const s = intel.signals;
  const chips: { label: string; warn: boolean }[] = [];

  if (s.onboarding_completed) chips.push({ label: "Onboarded", warn: false });
  if (s.has_active_session) chips.push({ label: "Live session", warn: false });
  if (s.has_abandoned_session) chips.push({ label: "Abandoned workout", warn: true });
  if (!s.has_push_token) chips.push({ label: "No push", warn: true });
  if (s.onboarding_completed && !s.used_coach) {
    chips.push({ label: "No coach", warn: true });
  }
  if (!s.has_instagram && !s.has_email) {
    chips.push({ label: "Can't reach", warn: true });
  }
  if (intel.counts.failed_imports > 0) {
    chips.push({ label: `${intel.counts.failed_imports} failed import`, warn: true });
  }
  if (s.has_cancellation_feedback) {
    chips.push({ label: "Churn feedback", warn: true });
  }
  if (s.was_referred) chips.push({ label: "Referred in", warn: false });
  if (s.referred_others) chips.push({ label: "Referred out", warn: false });

  return chips.slice(0, 6);
}

function onboardingSummary(commitment: EngagementIntel["onboarding_commitment"]): string {
  const parts = [
    goalsLabel(commitment.goals),
    formatIntakeChoice(TRAINING_SPLIT_LABELS, commitment.training_split),
    commitment.days_per_week != null ? `${commitment.days_per_week}d/wk` : null,
    formatIntakeExperience(commitment.experience_level),
  ].filter(Boolean);
  return parts.join(" · ");
}

function formatDays(value: number | null | undefined): string {
  if (value == null) return "-";
  if (value < 1) return "<1d";
  return `${Math.round(value)}d`;
}

function formatHours(value: number | null | undefined): string {
  if (value == null) return "-";
  if (value < 1) return `${Math.round(value * 60)}m`;
  if (value < 48) return `${Math.round(value)}h`;
  return `${Math.round(value / 24)}d`;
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

type SubscriptionStatusFilter =
  | "active"
  | "trialing"
  | "cancelled"
  | "expired"
  | "creator_pass"
  | "free_access"
  | "unknown";

type TriFilter = "any" | "yes" | "no";

interface ListFilters {
  subscriptions: SubscriptionStatusFilter[];
  instagram: TriFilter;
  workouts: TriFilter;
  imports: TriFilter;
  email: TriFilter;
  phone: TriFilter;
  onboarding: TriFilter;
}

const DEFAULT_LIST_FILTERS: ListFilters = {
  subscriptions: [],
  instagram: "any",
  workouts: "any",
  imports: "any",
  email: "any",
  phone: "any",
  onboarding: "any",
};

const SUBSCRIPTION_FILTER_OPTIONS: { id: SubscriptionStatusFilter; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "trialing", label: "Trialing" },
  { id: "cancelled", label: "Cancelled" },
  { id: "expired", label: "Expired" },
  { id: "creator_pass", label: "Creator pass" },
  { id: "free_access", label: "Free access" },
  { id: "unknown", label: "Unknown" },
];

const TRI_FILTER_OPTIONS: { key: keyof Omit<ListFilters, "subscriptions">; label: string }[] = [
  { key: "instagram", label: "Instagram" },
  { key: "workouts", label: "Workouts" },
  { key: "imports", label: "Imports" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "onboarding", label: "Onboarded" },
];

function triFilterToParam(value: TriFilter): boolean | undefined {
  if (value === "yes") return true;
  if (value === "no") return false;
  return undefined;
}

function appendTriFilter(params: URLSearchParams, key: string, value: TriFilter) {
  const parsed = triFilterToParam(value);
  if (parsed !== undefined) params.set(key, String(parsed));
}

function appendListFilters(params: URLSearchParams, filters: ListFilters) {
  if (filters.subscriptions.length > 0) {
    params.set("subscription_status", filters.subscriptions.join(","));
  }
  appendTriFilter(params, "has_instagram", filters.instagram);
  appendTriFilter(params, "has_workouts", filters.workouts);
  appendTriFilter(params, "has_imports", filters.imports);
  appendTriFilter(params, "has_email", filters.email);
  appendTriFilter(params, "has_phone", filters.phone);
  appendTriFilter(params, "has_onboarding", filters.onboarding);
}

function listFiltersActive(filters: ListFilters): boolean {
  return (
    filters.subscriptions.length > 0 ||
    TRI_FILTER_OPTIONS.some(({ key }) => filters[key] !== "any")
  );
}

// ── Page ─────────────────────────────────────────────────────────────────

type UserFilter = "all" | "top";

export default function AdminUsersPage() {
  return (
    <Suspense
      fallback={
        <main className={ADMIN_PAGE_MAIN_CLASS}>
          <p className="text-sm text-text-muted">Loading users…</p>
        </main>
      }
    >
      <AdminUsersPageInner />
    </Suspense>
  );
}

function AdminUsersPageInner() {
  const searchParams = useSearchParams();
  const deepLinkUserId = searchParams.get("user")?.trim() || null;
  const deepLinkQuery = searchParams.get("q")?.trim() || null;
  const deepLinkApplied = useRef(false);

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [versionAdoption, setVersionAdoption] =
    useState<AppVersionAdoption | null>(null);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState(deepLinkUserId ?? deepLinkQuery ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(
    deepLinkUserId ?? deepLinkQuery ?? "",
  );
  const [filter, setFilter] = useState<UserFilter>("all");
  const [listFilters, setListFilters] = useState<ListFilters>(DEFAULT_LIST_FILTERS);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailUser | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [dmNotice, setDmNotice] = useState<string | null>(null);
  const [giveProTarget, setGiveProTarget] = useState<{
    userId: string;
    username: string;
  } | null>(null);
  const [giveProBusy, setGiveProBusy] = useState(false);
  const [giveProNotice, setGiveProNotice] = useState<{
    tone: "ok" | "err";
    text: string;
  } | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const sort: SortField = filter === "top" ? "workouts" : "signed_up";
  const direction: SortDirection = "desc";

  useEffect(() => {
    debounceRef.current = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(debounceRef.current);
  }, [search]);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 90_000);
    try {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(page * PAGE_SIZE),
        sort,
        direction,
      });
      if (debouncedSearch) params.set("search", debouncedSearch);
      appendListFilters(params, listFilters);

      const res = await fetch(`${ADMIN_USERS_API}?${params}`, {
        cache: "no-store",
        signal: controller.signal,
      });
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
      setUsers(data.users);
      setTotal(data.total);
      setNeedsLogin(false);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        setError("Request timed out. Try fewer filters or search by email/name.");
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
      setUsers([]);
      setTotal(0);
    } finally {
      window.clearTimeout(timeout);
      setLoading(false);
    }
  }, [debouncedSearch, direction, listFilters, page, sort]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `${ADMIN_USERS_API}/app-version-adoption?days=30`,
          { cache: "no-store" },
        );
        if (res.status === 401) {
          if (!cancelled) setNeedsLogin(true);
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as AppVersionAdoption;
        if (!cancelled) setVersionAdoption(data);
      } catch {
        // Adoption strip is best-effort; list still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setPage(0);
  }, [debouncedSearch, filter, listFilters]);

  const fetchDetail = useCallback(async (userId: string, options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false;
    if (!silent) {
      setDetailLoading(true);
    }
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
      if (!silent) {
        setDetailLoading(false);
      }
    }
  }, []);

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

  const confirmGivePro = async () => {
    if (!giveProTarget) return;
    const target = giveProTarget;
    setGiveProBusy(true);
    setGiveProNotice(null);
    try {
      const data = await grantPermanentProByUserId(target.userId);
      setGiveProNotice({
        tone: "ok",
        text: data.already_had_pass
          ? `@${target.username} already has permanent FitFo Pro.`
          : data.notified
            ? `Gave permanent FitFo Pro to @${target.username}. They were notified.`
            : `Gave permanent FitFo Pro to @${target.username}.`,
      });
      setGiveProTarget(null);
      void fetchUsers();
      if (expandedId === target.userId) {
        void fetchDetail(target.userId, { silent: true });
      }
    } catch (err) {
      setGiveProNotice({
        tone: "err",
        text: err instanceof Error ? err.message : "Grant failed.",
      });
    } finally {
      setGiveProBusy(false);
    }
  };

  const handleRowClick = (userId: string) => {
    setExpandedId(userId);
    void fetchDetail(userId);
  };

  const closeDetailModal = () => {
    setExpandedId(null);
    setDetail(null);
  };

  // Deep-link from Churn board: /admin/users?user=<id> or ?q=<email>
  useEffect(() => {
    if (deepLinkApplied.current || loading || needsLogin) return;
    if (deepLinkUserId) {
      deepLinkApplied.current = true;
      setExpandedId(deepLinkUserId);
      void fetchDetail(deepLinkUserId);
      return;
    }
    if (deepLinkQuery && users.length > 0) {
      deepLinkApplied.current = true;
      const match = users.find((u) => u.profile.id);
      if (match) {
        setExpandedId(match.profile.id);
        void fetchDetail(match.profile.id);
      }
    }
  }, [
    deepLinkUserId,
    deepLinkQuery,
    loading,
    needsLogin,
    users,
    fetchDetail,
  ]);

  const totalPages = Math.ceil(total / PAGE_SIZE);

  if (needsLogin) {
    return <AdminLoginPanel onAuthenticated={fetchUsers} />;
  }

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS}>
      <AdminPageHeader
        title="Users"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <UsersSubNavLink href="/admin/board?s=hub">Data</UsersSubNavLink>
            <UsersSubNavLink href="/admin/power-users">Power users</UsersSubNavLink>
            <UsersSubNavLink href="/admin/churn">Churn</UsersSubNavLink>
            <UsersSubNavLink href="/admin/cancellations">Cancellations</UsersSubNavLink>
            <UsersSubNavLink href="/admin/exercise-suggestions">Suggestions</UsersSubNavLink>
            <UsersSubNavLink href="/admin/moderator-applications">Moderators</UsersSubNavLink>
          </div>
        }
      />

      <div className="mt-6 flex flex-col gap-5">
        <GiveProByUsernamePanel
          onGranted={() => {
            void fetchUsers();
            if (expandedId) void fetchDetail(expandedId, { silent: true });
          }}
        />

        {giveProNotice ? (
          <p
            className={`text-sm ${
              giveProNotice.tone === "ok" ? "text-emerald-400" : "text-red-400"
            }`}
          >
            {giveProNotice.text}
          </p>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <label className="block w-full sm:max-w-xl">
            <span className="sr-only">Search users</span>
            <input
              type="text"
              placeholder="Search name, @username, email, phone, Instagram, user ID, referral code..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-full rounded border border-border bg-transparent px-3 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-primary-bright"
            />
          </label>
          <p className="shrink-0 text-sm text-text-muted sm:text-right">
            {loading
              ? "Loading..."
              : `${total.toLocaleString()} user${total === 1 ? "" : "s"}`}
            {debouncedSearch ? ` matching "${debouncedSearch}"` : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <FilterChip
            active={filter === "all"}
            onClick={() => setFilter("all")}
            label="Recent signups"
          />
          <FilterChip
            active={filter === "top"}
            onClick={() => setFilter("top")}
            label="Top by workouts"
          />
          {listFiltersActive(listFilters) ? (
            <button
              type="button"
              onClick={() => {
                setPage(0);
                setListFilters(DEFAULT_LIST_FILTERS);
              }}
              className="px-2 py-1 text-sm text-text-muted underline-offset-2 hover:text-text-primary hover:underline"
            >
              Clear filters
            </button>
          ) : null}
        </div>

        <div className="space-y-3 border-t border-border-soft pt-4">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
            <p className="w-24 shrink-0 text-[10px] font-semibold uppercase tracking-[0.14em] text-text-muted">
              Subscription
            </p>
            <div className="flex min-w-0 flex-wrap gap-1.5">
              {SUBSCRIPTION_FILTER_OPTIONS.map((option) => {
                const active = listFilters.subscriptions.includes(option.id);
                return (
                  <FilterChip
                    key={option.id}
                    active={active}
                    onClick={() => {
                      setPage(0);
                      setListFilters((current) => ({
                        ...current,
                        subscriptions: active
                          ? current.subscriptions.filter((status) => status !== option.id)
                          : [...current.subscriptions, option.id],
                      }));
                    }}
                    label={option.label}
                  />
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
            <p className="w-24 shrink-0 text-[10px] font-semibold uppercase tracking-[0.14em] text-text-muted">
              Has
            </p>
            <div className="flex min-w-0 flex-wrap gap-1.5">
              {TRI_FILTER_OPTIONS.map((option) => (
                <TriFilterChip
                  key={option.key}
                  label={option.label}
                  value={listFilters[option.key]}
                  onChange={(value) => {
                    setPage(0);
                    setListFilters((current) => ({
                      ...current,
                      [option.key]: value,
                    }));
                  }}
                />
              ))}
            </div>
          </div>
          <p className="text-xs text-text-muted">
            Field chips cycle any → yes → no. Filters stack with search.
          </p>
        </div>
      </div>

      {error ? (
        <div className="mt-5 border border-red-700/50 px-3 py-2 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {dmNotice ? (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm border border-primary/30 bg-background px-4 py-3 text-sm font-medium text-text-primary shadow-lg">
          {dmNotice}
        </div>
      ) : null}

      {versionAdoption?.available ? (
        <div className="mt-5 grid gap-3 border border-border bg-surface/40 px-4 py-3 sm:grid-cols-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">
              Newest version (30d)
            </p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-text-primary">
              {versionAdoption.newest_version ?? "—"}
            </p>
            <p className="text-xs text-text-muted">
              {versionAdoption.newest_version_users.toLocaleString()} users on
              newest
            </p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">
              Adoption
            </p>
            <p className="mt-1 text-lg font-semibold tabular-nums text-text-primary">
              {versionAdoption.newest_version_adoption != null
                ? `${versionAdoption.newest_version_adoption}%`
                : "—"}
            </p>
            <p className="text-xs text-text-muted">
              newest ÷ {versionAdoption.total_active_users.toLocaleString()}{" "}
              active devices (API-seen)
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wide text-text-muted">
              Top versions
            </p>
            <ul className="mt-1 space-y-0.5 text-xs text-text-secondary">
              {versionAdoption.versions.slice(0, 4).map((row) => (
                <li
                  key={`${row.app_version}-${row.platform}`}
                  className="flex justify-between gap-2 tabular-nums"
                >
                  <span className="truncate">
                    {row.app_version}
                    <span className="text-text-muted"> · {row.platform}</span>
                  </span>
                  <span>{row.users.toLocaleString()}</span>
                </li>
              ))}
              {versionAdoption.versions.length === 0 ? (
                <li className="text-text-muted">
                  No version signals yet — needs a shipped build sending
                  X-App-Version.
                </li>
              ) : null}
            </ul>
          </div>
        </div>
      ) : null}

      <div className="mt-5 overflow-x-auto border border-border">
        <table className="w-full table-fixed text-left text-xs">
          <colgroup>
            <col className="w-[17%]" />
            <col className="w-[15%]" />
            <col className="w-[11%]" />
            <col className="w-[10%]" />
            <col className="w-[6%]" />
            <col className="w-[7%]" />
            <col className="w-[9%]" />
            <col className="w-[10%]" />
            <col className="w-[9%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-border-soft text-[10px] uppercase tracking-wide text-text-muted">
              <th className="px-2 py-2 font-semibold">User</th>
              <th className="px-2 py-2 font-semibold">Contact</th>
              <th className="px-2 py-2 font-semibold">IG</th>
              <th className="px-2 py-2 font-semibold">Status</th>
              <th className="px-2 py-2 text-right font-semibold">Wk</th>
              <th className="px-2 py-2 text-right font-semibold">Imp</th>
              <th className="px-2 py-2 font-semibold">App</th>
              <th className="px-2 py-2 font-semibold">Joined</th>
              <th className="px-2 py-2 font-semibold">Active</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={9} className="px-4 py-12 text-center text-text-muted">
                  Loading...
                </td>
              </tr>
            ) : null}
            {!loading
              ? users.map((u) => {
              const status = resolveSubStatus(u);
              const isSelected = expandedId === u.profile.id;
              return (
                <UserRow
                  key={u.profile.id}
                  user={u}
                  status={status}
                  isSelected={isSelected}
                  onClick={() => handleRowClick(u.profile.id)}
                  onInstagramDmClick={handleInstagramDmClick}
                  onGivePro={
                    u.profile.username
                      ? () =>
                          setGiveProTarget({
                            userId: u.profile.id,
                            username: u.profile.username!,
                          })
                      : undefined
                  }
                />
              );
            })
              : null}
            {!loading && users.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-12 text-center text-text-muted">
                  No users found.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {totalPages > 1 ? (
        <div className="mt-4 flex items-center justify-between">
          <button
            type="button"
            disabled={page === 0 || loading}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="rounded border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-40"
          >
            Previous
          </button>
          <span className="text-sm text-text-muted">
            Page {page + 1} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages - 1 || loading}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border border-border px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary disabled:opacity-40"
          >
            Next
          </button>
        </div>
      ) : null}

      <AdminDetailModal
        open={expandedId !== null}
        onClose={closeDetailModal}
        wide
        title={
          detail
            ? displayName(detail.profile)
            : expandedId
              ? "Loading user…"
              : "User"
        }
        subtitle={
          detail?.profile.username
            ? `@${detail.profile.username}`
            : detail?.profile.email ?? undefined
        }
      >
        {detailLoading ? (
          <p className="text-sm text-text-muted">Loading details…</p>
        ) : detail && expandedId ? (
          <UserDetail
            detail={detail}
            onInstagramDmClick={handleInstagramDmClick}
            onRecoveryUpdated={() => void fetchDetail(expandedId, { silent: true })}
            onGivePro={
              detail.profile.username
                ? () =>
                    setGiveProTarget({
                      userId: detail.profile.id,
                      username: detail.profile.username!,
                    })
                : undefined
            }
          />
        ) : expandedId ? (
          <p className="text-sm text-red-400">Failed to load user details.</p>
        ) : null}
      </AdminDetailModal>

      <AdminConfirmModal
        open={giveProTarget !== null}
        title="Give FitFo Pro?"
        confirmLabel="Give permanent Pro"
        busy={giveProBusy}
        onCancel={() => !giveProBusy && setGiveProTarget(null)}
        onConfirm={() => void confirmGivePro()}
      >
        {giveProTarget ? (
          <p>
            Grant permanent FitFo Pro to{" "}
            <span className="font-semibold text-text-primary">
              @{giveProTarget.username}
            </span>
            ? This does not expire.
          </p>
        ) : null}
      </AdminConfirmModal>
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

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded border px-2.5 py-1 text-sm font-medium transition ${
        active
          ? "border-primary/50 text-primary"
          : "border-border-soft text-text-secondary hover:border-border hover:text-text-primary"
      }`}
    >
      {label}
    </button>
  );
}

function TriFilterChip({
  label,
  value,
  onChange,
}: {
  label: string;
  value: TriFilter;
  onChange: (value: TriFilter) => void;
}) {
  const next: Record<TriFilter, TriFilter> = { any: "yes", yes: "no", no: "any" };
  const suffix = value === "yes" ? " ✓" : value === "no" ? " ✗" : "";
  const activeClass =
    value === "yes"
      ? "border-emerald-500/50 text-emerald-300"
      : value === "no"
        ? "border-red-500/50 text-red-300"
        : "border-border-soft text-text-secondary hover:border-border hover:text-text-primary";

  return (
    <button
      type="button"
      onClick={() => onChange(next[value])}
      className={`rounded border px-2.5 py-1 text-sm font-medium transition ${activeClass}`}
    >
      {label}
      {suffix}
    </button>
  );
}

// ── Row component ────────────────────────────────────────────────────────

function UserRow({
  user: u,
  status,
  isSelected,
  onClick,
  onInstagramDmClick,
  onGivePro,
}: {
  user: AdminUser;
  status: string;
  isSelected: boolean;
  onClick: () => void;
  onInstagramDmClick: (
    event: React.MouseEvent<HTMLAnchorElement>,
    href: string,
    options?: { stopPropagation?: boolean },
  ) => void;
  onGivePro?: () => void;
}) {
  const p = u.profile;
  const instagram = p.instagram_handle ? `@${p.instagram_handle}` : "-";
  return (
    <tr
      onClick={onClick}
      className={`cursor-pointer border-b border-border-soft transition-colors hover:bg-surface-muted/50 ${isSelected ? "bg-primary/10 ring-1 ring-inset ring-primary/25" : ""}`}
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
                onGivePro ? (
                  <button
                    type="button"
                    title="Give FitFo Pro"
                    onClick={(e) => {
                      e.stopPropagation();
                      onGivePro();
                    }}
                    className="truncate text-[10px] text-primary hover:underline"
                  >
                    @{p.username}
                  </button>
                ) : (
                  <p className="truncate text-[10px] text-text-muted">@{p.username}</p>
                )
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
          {u.app_activity?.app_version ? (
            <span title={u.app_activity.platform ?? undefined}>
              {u.app_activity.app_version}
              {u.app_activity.platform ? (
                <span className="text-[10px] text-text-muted">
                  {" "}
                  {u.app_activity.platform === "ios"
                    ? "iOS"
                    : u.app_activity.platform === "android"
                      ? "And"
                      : u.app_activity.platform}
                </span>
              ) : null}
            </span>
          ) : (
            <span className="text-text-muted">—</span>
          )}
        </td>
        <td className="whitespace-nowrap px-2 py-2 text-text-secondary">
          {formatShortDate(p.created_at)}
        </td>
        <td className="whitespace-nowrap px-2 py-2 text-text-secondary">
          {formatShortDate(u.activity.last_active_at)}
        </td>
      </tr>
  );
}

// ── Detail panel ─────────────────────────────────────────────────────────

type DetailTab = "overview" | "coaching" | "account" | "billing" | "streak";

const DETAIL_TABS: { id: DetailTab; label: string; icon: LucideIcon }[] = [
  { id: "overview", label: "Overview", icon: LayoutGrid },
  { id: "coaching", label: "Coaching", icon: MessageCircle },
  { id: "account", label: "Login & merge", icon: KeyRound },
  { id: "billing", label: "Pro & billing", icon: CreditCard },
  { id: "streak", label: "Streak", icon: Flame },
];

function UserDetail({
  detail,
  onInstagramDmClick,
  onRecoveryUpdated,
  onGivePro,
}: {
  detail: DetailUser;
  onInstagramDmClick: (
    event: React.MouseEvent<HTMLAnchorElement>,
    href: string,
    options?: { stopPropagation?: boolean },
  ) => void;
  onRecoveryUpdated: () => void;
  onGivePro?: () => void;
}) {
  const p = detail.profile;
  const status = resolveSubStatus(detail);
  const [tab, setTab] = useState<DetailTab>("overview");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold text-text-primary">
              {displayName(p)}
            </span>
            <span
              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${subStatusColor(status)}`}
            >
              {status.replace(/_/g, " ")}
            </span>
          </div>
          {p.username ? (
            onGivePro ? (
              <button
                type="button"
                title="Give FitFo Pro"
                onClick={onGivePro}
                className="text-xs text-primary hover:underline"
              >
                @{p.username}
              </button>
            ) : (
              <p className="text-xs text-text-muted">@{p.username}</p>
            )
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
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
          <Link
            href={`/admin/board?s=hub&user=${encodeURIComponent(p.id)}`}
            className="inline-flex items-center rounded-full border border-border-soft bg-surface-raised px-3 py-1 text-xs font-semibold text-text-primary transition hover:border-primary/40 hover:text-primary"
          >
            Data dump
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border-soft bg-surface-muted/40 p-1">
        {DETAIL_TABS.map((t) => {
          const active = tab === t.id;
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
                active
                  ? "bg-primary/15 text-primary"
                  : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
              }`}
            >
              <Icon size={15} />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === "overview" ? <UserOverviewTab detail={detail} /> : null}

      {tab === "coaching" ? (
        <section className="rounded-lg border border-border bg-surface p-5">
          <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
            Coaching &amp; chat
          </h3>
          <p className="mt-1 text-sm text-text-muted">
            Community membership, roster links, and one-click repair for chat errors.
          </p>
          <div className="mt-4">
            <UserCoachingPanel
              userId={p.id}
              coaching={detail.coaching}
              onRepaired={() => onRecoveryUpdated()}
            />
          </div>
        </section>
      ) : null}

      {tab === "account" ? (
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-surface p-5">
            <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
              Sign-in methods
            </h3>
            <p className="mt-1 text-sm text-text-muted">
              Every way this account can log in — phone, Apple, Google, password,
              aliases, and extra login emails.
            </p>
            <div className="mt-4">
              <SignInMethodsPanel
                userId={p.id}
                profile={p}
                auth={detail.auth}
                usernameAliases={detail.username_aliases}
                loginCredentials={detail.login_credentials}
                credentialsLimit={detail.credentials_limit}
                onUpdated={onRecoveryUpdated}
              />
            </div>
          </section>
          <section className="rounded-lg border border-border bg-surface p-5">
            <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
              Login recovery
            </h3>
            <p className="mt-1 text-sm text-text-muted">
              Generate a temp login, email a reset link, or set a password directly.
            </p>
            <div className="mt-4">
              <AccountRecoveryPanel
                userId={p.id}
                profile={p}
                onUpdated={onRecoveryUpdated}
              />
            </div>
          </section>
          <MergeAccountsPanel
            keepUserId={p.id}
            keepUsername={p.username}
            onMerged={onRecoveryUpdated}
          />
        </div>
      ) : null}

      {tab === "billing" ? (
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-surface p-5">
            <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
              Pro invite (give a month, get a month)
            </h3>
            <p className="mt-2 text-xs text-text-muted">
              Member&apos;s personal code for fitfo.app/i/… — not the same as sidebar
              Codes or Give FitFo Pro.
            </p>
            <dl className="mt-4 space-y-3 text-sm">
              <ReferralInviteFields
                code={
                  p.referral_code ??
                  detail.engagement_intel?.acquisition.referral_code ??
                  null
                }
                referralsMade={
                  detail.engagement_intel?.acquisition.referrals_made ?? null
                }
              />
            </dl>
          </section>
          <SubscriptionAccessPanel userId={p.id} onUpdated={onRecoveryUpdated} />
        </div>
      ) : null}

      {tab === "streak" ? (
        <StreakRestorePanel userId={p.id} onUpdated={onRecoveryUpdated} />
      ) : null}
    </div>
  );
}

function UserOverviewTab({ detail }: { detail: DetailUser }) {
  const p = detail.profile;
  const sub = detail.subscription;
  const rc = detail.revenuecat;
  const ob = detail.onboarding;
  const intel = detail.engagement_intel;

  return (
    <div className="space-y-4">
      {intel ? <EngagementIntelPanel intel={intel} /> : null}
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
          <Field label="Google ID" value={p.google_user_id ?? null} mono />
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
          <ReferralInviteFields
            code={p.referral_code ?? intel?.acquisition.referral_code ?? null}
            referralsMade={intel?.acquisition.referrals_made ?? null}
          />
        </dl>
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
          <Field
            label="App version"
            value={
              detail.app_activity?.app_version
                ? `${detail.app_activity.app_version}${
                    detail.app_activity.platform
                      ? ` · ${detail.app_activity.platform}`
                      : ""
                  }`
                : null
            }
          />
          <Field
            label="App version seen"
            value={formatDateTime(detail.app_activity?.last_seen_at)}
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
              <Field
                label="Split"
                value={formatIntakeChoice(TRAINING_SPLIT_LABELS, ob.training_split)}
              />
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
                value={formatHeightInchesGuarded(ob.height_inches)}
              />
              <Field label="Experience" value={formatIntakeExperience(ob.experience_level)} />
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
    </div>
  );
}

function EngagementIntelPanel({ intel }: { intel: EngagementIntel }) {
  const timing = intel.timing;
  const counts = intel.counts;
  const chips = frictionChips(intel);
  const commitment = intel.onboarding_commitment;
  const summary = onboardingSummary(commitment);
  const topInsights = intel.why_not_using.slice(0, 4);
  const extraInsights = intel.why_not_using.length - topInsights.length;

  const stats = [
    ["Signup", formatDays(timing.days_since_signup)],
    ["Idle", formatDays(timing.days_idle)],
    ["→ onboard", formatHours(timing.hours_signup_to_onboarding)],
    ["1st workout", timing.time_to_first_workout_label],
    ["Workouts", String(counts.workouts_completed)],
    ["Imports", String(counts.imports)],
    ["Coach", String(counts.coach_messages)],
    [
      "Streak",
      `${intel.streak.current_days}/${intel.streak.longest_days}d`,
    ],
  ] as const;

  const alerts: string[] = [];
  if (intel.active_session) {
    alerts.push(
      `Live: ${intel.active_session.title || "Workout"} ${intel.active_session.completed_set_count ?? 0}/${intel.active_session.total_set_count ?? 0} sets`,
    );
  }
  if (intel.recent_ingestion_jobs.some((job) => job.status === "failed")) {
    alerts.push(
      `Failed import: ${intel.recent_ingestion_jobs
        .filter((job) => job.status === "failed")
        .map((job) => job.error || "error")
        .join(", ")}`,
    );
  }
  if (intel.cancellation_feedback.length > 0) {
    alerts.push(
      `Churn: ${intel.cancellation_feedback
        .map((row) => row.cancel_reason || "submitted")
        .join(", ")}`,
    );
  }

  return (
    <section
      className={`rounded-lg border border-border/60 border-l-2 bg-surface-muted/30 px-3 py-2.5 ${severityAccent(intel.severity)}`}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
          Drop-off
        </span>
        <span className="text-sm font-medium text-text">{intel.verdict}</span>
        <span className="text-[11px] text-text-muted">
          {intel.funnel_stage.replaceAll("_", " ")} · {intel.acquisition.channel}
          {intel.signals.timezone ? ` · ${intel.signals.timezone}` : ""}
        </span>
      </div>

      {chips.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {chips.map((chip) => (
            <span
              key={chip.label}
              className={`rounded px-1.5 py-0.5 text-[10px] ${
                chip.warn
                  ? "bg-red-500/10 text-red-200"
                  : "bg-white/5 text-text-muted"
              }`}
            >
              {chip.label}
            </span>
          ))}
        </div>
      ) : null}

      {topInsights.length > 0 ? (
        <ul className="mt-2 space-y-0.5 text-[11px] leading-snug text-text-secondary">
          {topInsights.map((line) => (
            <li key={line} className="truncate" title={line}>
              {line}
            </li>
          ))}
          {extraInsights > 0 ? (
            <li className="text-text-muted">+{extraInsights} more signals</li>
          ) : null}
        </ul>
      ) : (
        <p className="mt-2 text-[11px] text-text-muted">Looks engaged.</p>
      )}

      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-text-muted">
        {stats.map(([label, value]) => (
          <span key={label}>
            <span className="uppercase tracking-wide">{label}</span>{" "}
            <span className="font-medium text-text">{value}</span>
          </span>
        ))}
      </div>

      {summary ? (
        <p className="mt-1.5 truncate text-[10px] text-text-muted" title={summary}>
          Onboarding: <span className="text-text-secondary">{summary}</span>
          {commitment.available_equipment?.length ? (
            <>
              {" "}
              · {commitment.available_equipment.slice(0, 4).map(formatIntakeEquipment).join(", ")}
              {commitment.available_equipment.length > 4
                ? ` +${commitment.available_equipment.length - 4}`
                : ""}
            </>
          ) : null}
        </p>
      ) : null}

      {alerts.length > 0 ? (
        <div className="mt-1.5 space-y-0.5 text-[10px] text-amber-200/90">
          {alerts.map((line) => (
            <p key={line} className="truncate" title={line}>
              {line}
            </p>
          ))}
        </div>
      ) : null}
    </section>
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

// ── Users sub-pages ─────────────────────────────────────────────────────

function UsersSubNavLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="rounded border border-border px-2.5 py-1 text-sm text-text-secondary transition hover:text-text-primary"
    >
      {children}
    </Link>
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

const PRO_INVITE_WEB_ORIGIN =
  (process.env.NEXT_PUBLIC_WEB_URL || "https://www.fitfo.app").replace(/\/$/, "");

function proInviteLink(code: string): string {
  return `${PRO_INVITE_WEB_ORIGIN}/i/${encodeURIComponent(code)}`;
}

function ReferralInviteFields({
  code,
  referralsMade,
}: {
  code: string | null | undefined;
  referralsMade: number | null | undefined;
}) {
  const [copyHint, setCopyHint] = useState<string | null>(null);

  const copyValue = useCallback(async (label: string, text: string) => {
    let copied = copyTextWithSelection(text);
    if (!copied && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }
    setCopyHint(copied ? `${label} copied` : `Copy ${label.toLowerCase()} manually`);
    window.setTimeout(() => setCopyHint(null), 2200);
  }, []);

  const trimmed = (code || "").trim();
  const link = trimmed ? proInviteLink(trimmed) : null;
  const shareMessage = trimmed
    ? `Train with me on Fitfo — use my code ${trimmed} and we both get a free month of Pro. ${link}`
    : null;

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <dt className="shrink-0 text-text-muted">Pro invite code</dt>
        <dd className="min-w-0 text-right">
          {trimmed ? (
            <span className="font-mono text-xs text-text-primary">{trimmed}</span>
          ) : (
            <span className="text-text-muted">-</span>
          )}
        </dd>
      </div>
      {trimmed && link && shareMessage ? (
        <div className="flex flex-col items-end gap-1.5">
          <div className="flex flex-wrap justify-end gap-1.5">
            <button
              className="rounded border border-border bg-surface-muted/40 px-2 py-1 text-[11px] font-medium text-text-primary hover:bg-surface-muted"
              type="button"
              onClick={() => void copyValue("Code", trimmed)}
            >
              Copy code
            </button>
            <button
              className="rounded border border-border bg-surface-muted/40 px-2 py-1 text-[11px] font-medium text-text-primary hover:bg-surface-muted"
              type="button"
              onClick={() => void copyValue("Link", link)}
            >
              Copy link
            </button>
            <button
              className="rounded border border-primary/40 bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary hover:bg-primary/20"
              type="button"
              onClick={() => void copyValue("Message", shareMessage)}
            >
              Copy DM text
            </button>
          </div>
          <p className="max-w-[18rem] break-all text-right font-mono text-[10px] text-text-muted">
            {link}
          </p>
        </div>
      ) : null}
      {referralsMade != null ? (
        <Field label="Friends referred" value={String(referralsMade)} />
      ) : null}
      {copyHint ? (
        <p className="text-right text-[11px] text-primary">{copyHint}</p>
      ) : null}
    </>
  );
}
