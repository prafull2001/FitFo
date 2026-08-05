/**
 * Coaching API adapter — the single seam that replaces the old SPA's
 * `FN_BASE = ${SUPABASE_URL}/functions/v1` calls.
 *
 * As coaching endpoints are ported from Supabase Edge Functions into apps/api
 * (FastAPI, mounted under `/coaching/*`), screens call these helpers instead of
 * fetching Edge Functions directly. Response shapes mirror the Edge Functions
 * one-for-one so screens can move over without contract changes.
 */

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

/** Base for migrated coaching endpoints. Browser calls same-origin gateway (cookie session). */
export const COACHING_API_BASE =
  typeof window !== "undefined" ? "/api/coaching/gateway" : `${API_BASE}/coaching`;

function coachingRequestUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (typeof window !== "undefined") {
    return `${COACHING_API_BASE}${normalized}`;
  }
  return `${API_BASE}/coaching${normalized}`;
}

/**
 * Large binary uploads (VSL, etc.) must hit the API host directly.
 * The Next.js `/api/coaching/gateway` is a Vercel serverless function with a
 * ~4.5 MB body limit (`FUNCTION_PAYLOAD_TOO_LARGE`).
 */
function coachingBinaryUploadUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE.replace(/\/+$/, "")}/coaching${normalized}`;
}

// Auth storage keys carried over from the standalone SPA so a logged-in client
// session keeps working across the migration.
const CLIENT_TOKEN_KEY = "fca.client_token";
const COACH_PASSCODE_KEY = "fca.coach_passcode";
const COACH_TOKEN_KEY = "fca.coach_token";

export class CoachingApiError extends Error {
  /** Raw API detail before friendly formatting (e.g. `presale_full`). */
  readonly code: string;

  constructor(
    public status: number,
    message: string,
  ) {
    const code = message.trim();
    super(formatCoachingApiError(code));
    this.name = "CoachingApiError";
    this.code = code;
  }
}

const COACHING_API_ERROR_MESSAGES: Record<string, string> = {
  creator_brain_storage_unavailable:
    "Brain storage isn't set up yet. Apply migration 122 on Supabase, then try again.",
  email_required: "Enter a valid email so we can send your access code.",
  coach_required: "This checkout link is missing coach information.",
  coach_not_found: "This coach page could not be found.",
  offer_not_found: "That plan isn't available anymore. Pick another or try again.",
  billing_unavailable: "Payments are temporarily unavailable. Please try again soon.",
  checkout_failed: "We couldn't start checkout. Please try again in a moment.",
  coaching_price_unavailable: "Coaching isn't available for purchase right now.",
  presale_full: "This coaching group is full.",
  unauthorized: "That access code isn't right.",
  upstream_timeout:
    "This is taking longer than usual. Give it another try — large lead lists and charges can take up to a minute.",
  earnings_temporarily_unavailable:
    "Payout balances are temporarily unavailable. Try again in a moment.",
};

/** Turn FastAPI `detail` codes into copy buyers can act on. */
export function formatCoachingApiError(message: string): string {
  const trimmed = message.trim();
  if (trimmed.toLowerCase() === "internal server error") {
    return "Something went wrong on the server — try again in a moment.";
  }
  if (/FUNCTION_PAYLOAD_TOO_LARGE|Request Entity Too Large|payload too large/i.test(trimmed)) {
    return "That file is too large to upload this way. Use an MP4/MOV under 100 MB and try again.";
  }
  return COACHING_API_ERROR_MESSAGES[trimmed] ?? trimmed;
}

function extractApiErrorDetail(parsed: unknown): string {
  if (typeof parsed !== "object" || parsed === null) return "";
  const detail = (parsed as { detail?: unknown; error?: unknown }).detail
    ?? (parsed as { error?: unknown }).error;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0];
    if (typeof first === "object" && first !== null && "msg" in first) {
      return String((first as { msg: unknown }).msg);
    }
  }
  return "";
}

function readStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function getClientToken(): string | null {
  return readStorage(CLIENT_TOKEN_KEY);
}

export function getCoachPasscode(): string | null {
  return readStorage(COACH_PASSCODE_KEY);
}

export function getCoachToken(): string | null {
  return readStorage(COACH_TOKEN_KEY);
}

function setCoachToken(token: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COACH_TOKEN_KEY, token);
  } catch {
    /* ignore */
  }
}

export function clearCoachToken(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(COACH_TOKEN_KEY);
  } catch {
    /* ignore */
  }
  void fetch("/api/coaching/session", { method: "DELETE", credentials: "include" }).catch(
    () => undefined,
  );
}

async function persistCoachSession(token: string): Promise<void> {
  setCoachToken(token);
  syncCoachSessionCookie(token);
}

export function setCoachPasscode(passcode: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(COACH_PASSCODE_KEY, passcode);
  } catch {
    /* ignore */
  }
}

export function clearCoachPasscode(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(COACH_PASSCODE_KEY);
  } catch {
    /* ignore */
  }
}

type Auth = "public" | "client" | "coach";

interface RequestOptions extends Omit<RequestInit, "body"> {
  auth?: Auth;
  body?: unknown;
  /** Override default request timeout (ms). */
  timeoutMs?: number;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
/** LLM program generate/edit can take 30–90s; match backend OpenAI timeout budget. */
const AI_REQUEST_TIMEOUT_MS = 120_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new CoachingApiError(
        408,
        "Request timed out. The server may be slow — try again in a moment.",
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Sync httpOnly session cookie without blocking the dashboard shell. */
export function syncCoachSessionCookie(token: string): void {
  if (typeof window === "undefined") return;
  void fetch("/api/coaching/session", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  }).catch(() => undefined);
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { auth = "public", body, headers, timeoutMs, ...rest } = opts;

  const finalHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    ...(headers as Record<string, string> | undefined),
  };

  if (auth === "client") {
    const token = getClientToken();
    if (token) finalHeaders["X-Client-Token"] = token;
  } else if (auth === "coach") {
    const token = getCoachToken();
    if (token) {
      finalHeaders["X-Coach-Token"] = token;
    } else {
      const passcode = getCoachPasscode();
      if (passcode) finalHeaders["X-Coach-Passcode"] = passcode;
    }
  }

  const res = await fetchWithTimeout(
    coachingRequestUrl(path),
    {
      ...rest,
      credentials: "include",
      headers: finalHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
  );

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as unknown;
      const detail = extractApiErrorDetail(parsed);
      if (detail) message = detail;
    } catch {
      if (text) message = text;
    }
    throw new CoachingApiError(res.status, message);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

// ─── Ported endpoints ───────────────────────────────────────────────────

export interface CoachPublic {
  coach_id: string | null;
  brand_name: string;
  stripe_group_checkout_url: string | null;
  manychat_link: string | null;
  ig_handle: string | null;
  stripe_group_url: string | null;
  stripe_app_url: string | null;
  stripe_app_calls_url: string | null;
  stripe_solo_url: string | null;
  stripe_solo_calls_url: string | null;
  multi_tier_enabled: boolean;
  tier_configs?: unknown[];
  tier_feature_assignments?: unknown[];
  tier_features?: unknown[];
}

/** Public shop-front for the live coach (landing / pricing / checkout button). */
export function fetchCoachPublic(coachHandle?: string): Promise<CoachPublic> {
  const qs = coachHandle ? `?coach=${encodeURIComponent(coachHandle)}` : "";
  return request<CoachPublic>(`/me-coach-public${qs}`);
}

// ─── Storefront (fitfo.app/<handle> link-in-bio sales page) ──────────────

export type OfferType = "subscription" | "one_time" | "payment_plan" | "application";

export interface StorefrontOffer {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  offer_type: OfferType;
  amount_cents: number;
  currency: string;
  billing_interval: "month" | "year" | null;
  /** When billing_interval is month, charge every N months (default 1). */
  billing_interval_count?: number | null;
  installment_count: number | null;
  requires_application: boolean;
  capacity: number | null;
  stripe_price_id: string | null;
  sort_order: number;
  metadata?: Record<string, unknown> | null;
}

export interface StorefrontPublicProfile {
  display_name?: string;
  brand_name?: string;
  profile_photo_url?: string | null;
  bio?: string;
  one_line_promise?: string;
  primary_result?: string;
  proof_line?: string;
  ideal_client?: string;
  client_requirements?: string;
  best_for?: string[];
  testimonials?: string[];
  training_specialties?: string[];
  certifications?: string[];
  transformation_images?: string[];
  /** Optional VSL / sales video on the public page. */
  vsl_video_url?: string | null;
  years_training?: number | null;
  years_coaching?: number | null;
  clients_helped?: number | null;
  social_links?: {
    instagram_url?: string;
    tiktok_url?: string;
    youtube_url?: string;
    website_url?: string;
  };
  /** Coach-editable marketing landing overrides. */
  landing_copy?: CoachLandingCopyData | null;
}

export interface CoachStorefront {
  coach_id: string;
  handle: string;
  brand_name: string;
  name: string | null;
  public_profile: StorefrontPublicProfile;
  offers: StorefrontOffer[];
  /** True only when the coach's Connect onboarding is complete (can charge). */
  checkout_enabled: boolean;
  /** Flat price for the simple one-button "Buy coaching" path. */
  coaching_price_cents?: number;
  coaching_currency?: string;
  /** When true, the page collects presale interest (phone) instead of charging. */
  presale_enabled?: boolean;
  /**
   * Presale charge date (ISO). When set alongside presale_enabled, the page
   * captures the card now and Stripe auto-charges everyone on this date.
   */
  launch_at?: string | null;
  /**
   * One-time deposit charged today on card-reserve (cents). 0 / absent = $0
   * today setup mode. Jesse uses 100 ($1).
   */
  presale_deposit_cents?: number | null;
  /**
   * Self-serve 2-on-1 / community config (JSON snapshot the coach built in their
   * dashboard). Null/absent for solo storefronts. Presentational only.
   */
  coaching_duo?: StorefrontDuoConfig | null;
  /**
   * Photo to use for this route's share/preview image — always the URL coach's
   * own photo, even when the page mirrors another coach's community.
   */
  share_photo_url?: string | null;
  /** Real reserved / waitlist count (server). */
  presale_in_count?: number;
  /** Marketing "in" — rounded to 50 / 100 so scarcity ticks slowly. */
  presale_display_in?: number;
  /** Soft fill target (50 → 100 → +100). */
  presale_spot_cap?: number;
  /** Per-handle webinar RSVP landing (fitfo.app/<handle>/webinar). */
  webinar?: CoachWebinarPublic | null;
}

export interface CoachWebinarPublic {
  enabled: boolean;
  title?: string | null;
  description?: string | null;
  starts_at?: string | null;
  location?: string | null;
  cta_label?: string | null;
}

/** One coach shown in a storefront duo/community (render-time snapshot). */
export interface DuoCoachConfig {
  name: string;
  handle?: string;
  role?: string;
  specialty?: string;
  photoUrl?: string;
  href?: string;
  /** Source coach id when picked from the roster (lets us refresh photos later). */
  coachId?: string;
  /**
   * Invite lifecycle for a linked partner. Server-controlled: a newly-added
   * partner is "pending" until they accept; the owner is always "accepted".
   * Absent for manually-typed partners / legacy snapshots (treated as accepted).
   */
  status?: "pending" | "accepted" | "declined";
}

export interface StorefrontDuoConfig {
  enabled?: boolean;
  /** "equal" = co-hosts side by side; "lead" = this coach is the main photo. */
  layout?: "equal" | "lead";
  name?: string | null;
  headline?: string | null;
  tagline?: string | null;
  coaches: DuoCoachConfig[];
}

/** A coach in the public roster (for the dashboard duo/community picker). */
export interface PublicCoachListItem {
  id: string;
  handle: string | null;
  name: string | null;
  brand_name: string | null;
  avatar_url: string | null;
  specialty?: string | null;
  tagline?: string | null;
  /** false = test coach (hidden from Discover, still pickable as co-coach). */
  listed_in_discover?: boolean | null;
}

/** Discover-listed coaches only (excludes test coaches). */
export async function fetchPublicCoaches(): Promise<PublicCoachListItem[]> {
  const res = await request<{ coaches: PublicCoachListItem[] }>("/coaches");
  return res.coaches ?? [];
}

/**
 * Partner picker roster for community / 2-on-1 pages.
 * Includes test coaches (hidden from Discover). Coach auth required.
 */
export async function fetchPartnerPickCoaches(): Promise<PublicCoachListItem[]> {
  const res = await request<{ coaches: PublicCoachListItem[] }>("/me/partner-coaches", {
    auth: "coach",
  });
  return res.coaches ?? [];
}

/**
 * When the signed-in coach is a *member* of another coach's equal community
 * (rather than running their own), this describes that membership so the
 * dashboard can show it read-only — the owner manages the page.
 */
export interface CommunityMembership {
  owner_id?: string | null;
  owner_handle?: string | null;
  owner_name?: string | null;
  community_name?: string | null;
  duo: StorefrontDuoConfig;
}

export interface MyStorefrontDuo {
  /** The coach's own community config, when they run one (null otherwise). */
  duo: StorefrontDuoConfig | null;
  /** Set when the coach is a partner in someone else's equal community. */
  partnerOf: CommunityMembership | null;
  /**
   * Full co-coach picker roster (includes test coaches; no Discover duo collapse).
   * Prefer this over `/coaches` for Hub community builders.
   */
  partnerCandidates: PublicCoachListItem[];
}

/** The signed-in coach's saved community config + any community they belong to. */
export async function fetchMyStorefrontDuo(): Promise<MyStorefrontDuo> {
  const res = await request<{
    duo: StorefrontDuoConfig | null;
    partner_of?: CommunityMembership | null;
    partner_candidates?: PublicCoachListItem[];
  }>("/me/duo", { auth: "coach" });
  return {
    duo: res.duo ?? null,
    partnerOf: res.partner_of ?? null,
    partnerCandidates: res.partner_candidates ?? [],
  };
}

/** Save the storefront duo/community config for the signed-in coach. */
export async function saveMyStorefrontDuo(
  config: StorefrontDuoConfig,
): Promise<StorefrontDuoConfig> {
  const res = await request<{ duo: StorefrontDuoConfig }>("/me/duo", {
    method: "PUT",
    auth: "coach",
    body: config,
  });
  return res.duo;
}

/** A community invite awaiting the signed-in coach's response. */
export interface CommunityInvite {
  owner_id: string;
  owner_handle?: string | null;
  owner_name?: string | null;
  community_name?: string | null;
  layout?: "equal" | "lead";
}

/** Community invites another coach has sent the signed-in coach (pending only). */
export async function fetchMyCommunityInvites(): Promise<CommunityInvite[]> {
  const res = await request<{ invites: CommunityInvite[] }>("/me/duo/invites", {
    auth: "coach",
  });
  return res.invites ?? [];
}

/** Accept a community invite — the coach then appears on the shared page. */
export async function acceptCommunityInvite(ownerId: string): Promise<void> {
  await request(`/me/duo/invites/${encodeURIComponent(ownerId)}/accept`, {
    method: "POST",
    auth: "coach",
  });
}

/** Decline a community invite — the coach stays off the shared page. */
export async function declineCommunityInvite(ownerId: string): Promise<void> {
  await request(`/me/duo/invites/${encodeURIComponent(ownerId)}/decline`, {
    method: "POST",
    auth: "coach",
  });
}

/** Leave a community after accepting — removes the coach from the shared page. */
export async function leaveCommunityMembership(ownerId: string): Promise<void> {
  await request(`/me/duo/memberships/${encodeURIComponent(ownerId)}/leave`, {
    method: "POST",
    auth: "coach",
  });
}

/** Capture a pre-launch interest signup (phone, no payment). */
import type { PresaleAudienceQuizAnswers } from "@/lib/presaleAudienceQuiz";

export async function joinPresale(input: {
  handle: string;
  name?: string;
  phone: string;
  email?: string;
  source?: string;
  audience_quiz?: PresaleAudienceQuizAnswers;
}): Promise<{ ok: boolean; coach_id: string; is_new?: boolean; lead_id?: string | null }> {
  return request<{
    ok: boolean;
    coach_id: string;
    is_new?: boolean;
    lead_id?: string | null;
  }>("/presale", {
    method: "POST",
    body: input,
  });
}

/** Capture a pre-launch signup for the platform 2:1 coaching offer. */
export async function join2on1Presale(input: {
  name?: string;
  phone: string;
  email?: string;
  source?: string;
  audience_quiz?: PresaleAudienceQuizAnswers;
}): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>("/2on1-presale", {
    method: "POST",
    body: input,
  });
}

/** Soft-save JN apply progress (basics / struggle / why / commitment / plan) before payment. */
export async function save2on1ApplyProgress(input: {
  name?: string;
  phone: string;
  email?: string;
  source?: string;
  stage: "basics" | "struggle" | "why" | "commitment" | "plan" | "checkout";
  tier?: "starter" | "coaching" | "bundle";
  audience_quiz?: PresaleAudienceQuizAnswers;
}): Promise<{ ok: boolean; apply_stage?: string }> {
  return request<{ ok: boolean; apply_stage?: string }>("/2on1-presale/apply-progress", {
    method: "POST",
    body: input,
  });
}

export type TwoOnOnePresaleStats = {
  count: number;
  max: number;
  full: boolean;
};

export type PresaleSpotStats = {
  count: number;
  cap: number;
  full: boolean;
};

export type LandingDiscountPreview = {
  handle: string;
  code: string;
  discount_pct: number | null;
  discount_duration_months: number | null;
  /** Fixed first-invoice price for "$X first week" links. */
  intro_price_cents?: number | null;
  intro_days?: number | null;
};

/** Public preview for ?discount=CODE on coach landing pages. */
export async function previewLandingDiscount(
  handle: string,
  code: string,
): Promise<LandingDiscountPreview | null> {
  const encodedHandle = encodeURIComponent(handle);
  const encodedCode = encodeURIComponent(code.trim());
  const urls =
    typeof window !== "undefined"
      ? [
          `/api/coaching/public/${encodedHandle}/discount?code=${encodedCode}`,
          `${COACHING_API_BASE}/public/${encodedHandle}/discount?code=${encodedCode}`,
        ]
      : [`${COACHING_API_BASE}/public/${encodedHandle}/discount?code=${encodedCode}`];

  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        if (res.status === 404 || res.status === 409) return null;
        continue;
      }
      return (await res.json()) as LandingDiscountPreview;
    } catch {
      /* try next URL */
    }
  }
  return null;
}

/** Live signup counter for a coach presale page (e.g. 56 / 100). */
export async function fetchPresaleStats(handle: string): Promise<PresaleSpotStats> {
  const encoded = encodeURIComponent(handle);
  const urls =
    typeof window !== "undefined"
      ? [
          `/api/coaching/presale/stats/${encoded}`,
          `${COACHING_API_BASE}/presale/stats/${encoded}`,
        ]
      : [`${COACHING_API_BASE}/presale/stats/${encoded}`];

  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) continue;
      return (await res.json()) as PresaleSpotStats;
    } catch {
      /* try next URL */
    }
  }
  throw new CoachingApiError(502, "stats_failed");
}

export type TwoOnOneDiscountPreview = {
  code: string;
  discount_pct: number;
  /** null = permanent (baked into recurring price); 1 = first invoice only. */
  discount_duration_months: number | null;
};

/** Public preview for 2:1 / JN funnel discount codes (HALFOFF, drip, env). */
export async function preview2on1Discount(
  code: string,
): Promise<TwoOnOneDiscountPreview | null> {
  const encodedCode = encodeURIComponent(code.trim());
  const urls =
    typeof window !== "undefined"
      ? [
          `/api/coaching/2on1-presale/discount?code=${encodedCode}`,
          `${COACHING_API_BASE}/2on1-presale/discount?code=${encodedCode}`,
        ]
      : [`${COACHING_API_BASE}/2on1-presale/discount?code=${encodedCode}`];

  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        if (res.status === 404 || res.status === 409) return null;
        continue;
      }
      return (await res.json()) as TwoOnOneDiscountPreview;
    } catch {
      /* try next URL */
    }
  }
  return null;
}

/** Live signup count for the 2:1 presale (e.g. 391 people in). */
export async function fetch2on1PresaleStats(): Promise<TwoOnOnePresaleStats> {
  const urls =
    typeof window !== "undefined"
      ? ["/api/coaching/2on1-presale/stats", `${COACHING_API_BASE}/2on1-presale/stats`]
      : [`${COACHING_API_BASE}/2on1-presale/stats`];

  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) continue;
      return (await res.json()) as TwoOnOnePresaleStats;
    } catch {
      /* try next URL */
    }
  }
  throw new CoachingApiError(502, "stats_failed");
}

/** Server-side stats for SSR on the 2:1 presale page (returns null on failure). */
export async function fetch2on1PresaleStatsServer(): Promise<TwoOnOnePresaleStats | null> {
  const { SITE_URL } = await import("./siteUrls");
  const origin = SITE_URL.replace(/\/$/, "");
  const urls = [
    `${origin}/api/coaching/2on1-presale/stats`,
    `${COACHING_API_BASE}/2on1-presale/stats`,
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, { next: { revalidate: 15 } });
      if (!res.ok) continue;
      return (await res.json()) as TwoOnOnePresaleStats;
    } catch {
      /* try next URL */
    }
  }
  return null;
}

export async function fetchCheckoutStatus(sessionId: string): Promise<{
  ready: boolean;
  presale?: boolean;
  paid?: boolean;
  access_code?: string | null;
  launch_at?: string | null;
}> {
  return request(`/checkout/status?session_id=${encodeURIComponent(sessionId)}`);
}

/** Start a 2:1 coaching subscription for the chosen tier, charged immediately. */
export async function start2on1PresaleCheckout(input: {
  name?: string;
  phone: string;
  email: string;
  source?: string;
  tier?: "starter" | "coaching" | "bundle";
  discount_code?: string;
  audience_quiz?: PresaleAudienceQuizAnswers;
}): Promise<{
  session_id: string;
  // Stripe embedded checkout (default provider).
  client_secret?: string;
  publishable_key?: string;
  // Commas (Fanbasis) hosted checkout: redirect the buyer here instead.
  provider?: "stripe" | "commas";
  checkout_url?: string;
}> {
  return request("/2on1-presale/checkout", {
    method: "POST",
    body: input,
    // Commas session creation calls out to the provider with a 20s server-side
    // timeout; aborting client-side first would orphan a created session.
    timeoutMs: 30_000,
  });
}

export interface LaunchState {
  name: string | null;
  has_card: boolean;
  paid: boolean;
  access_code: string | null;
  billing_scheduled?: boolean;
  launch_at?: string | null;
}

/** Stamp that the lead opened their personal launch link; returns funnel state. */
export async function launchOpen(token: string): Promise<LaunchState> {
  return request("/2on1-launch/open", { method: "POST", body: { token } });
}

/** Track an iOS / Android store-button click on the launch page. */
export async function launchClick(
  token: string,
  store: "ios" | "android",
): Promise<{ ok: boolean }> {
  return request("/2on1-launch/click", { method: "POST", body: { token, store } });
}

/** Start the $100/mo launch subscription (charged now; saved card reused). */
export async function startLaunchCheckout(
  token: string,
  name?: string,
): Promise<{
  already_paid: boolean;
  billing_scheduled?: boolean;
  launch_at?: string | null;
  has_card?: boolean;
  access_code?: string | null;
  session_id?: string;
  client_secret?: string;
  publishable_key?: string;
}> {
  return request("/2on1-launch/checkout", {
    method: "POST",
    body: { token, name: name?.trim() || undefined },
  });
}

/** Server-side fetch for the public sales page. Returns null on 404. */
export async function fetchStorefront(handle: string): Promise<CoachStorefront | null> {
  const res = await fetch(`${COACHING_API_BASE}/storefront/${encodeURIComponent(handle)}`, {
    credentials: "include",
    // Community invites/accepts should reflect quickly on the public page.
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new CoachingApiError(res.status, `HTTP ${res.status}`);
  return res.json() as Promise<CoachStorefront>;
}

/**
 * Start embedded Stripe Checkout for an offer. Returns a client_secret the web
 * UI mounts with Stripe's EmbeddedCheckout (the buyer pays inside FitFo's UI).
 */
export async function startCheckout(
  offerId: string,
  email?: string,
  referralCode?: string,
  opts?: { communityInviteCode?: string; discountCode?: string },
): Promise<{ session_id: string; client_secret: string; publishable_key: string }> {
  return request<{ session_id: string; client_secret: string; publishable_key: string }>(
    "/checkout",
    {
      method: "POST",
      body: {
        offer_id: offerId,
        email,
        referral_code: referralCode,
        community_invite_code: opts?.communityInviteCode,
        discount_code: opts?.discountCode,
      },
    },
  );
}

/**
 * Start the simple one-button "Buy coaching" checkout for a coach (no offer
 * catalog required). Money lands in FitFo's platform balance; the webhook mints
 * a claim code the buyer redeems in the app.
 */
export async function startCoachingCheckout(
  handle: string,
  opts?: {
    email?: string;
    phone?: string;
    name?: string;
    fitfoUsername?: string;
    referralCode?: string;
    communityInviteCode?: string;
    discountCode?: string;
    audienceQuiz?: Partial<Record<string, string>>;
    /** Catalog offer id when the buyer picked a price tier. */
    offerId?: string;
  },
): Promise<{ session_id: string; client_secret: string; publishable_key: string }> {
  const body = {
    handle,
    email: opts?.email,
    phone: opts?.phone,
    name: opts?.name,
    fitfo_username: opts?.fitfoUsername,
    referral_code: opts?.referralCode,
    community_invite_code: opts?.communityInviteCode,
    discount_code: opts?.discountCode,
    audience_quiz: opts?.audienceQuiz,
  };
  const offerId = opts?.offerId?.trim() || undefined;
  try {
    return await request<{
      session_id: string;
      client_secret: string;
      publishable_key: string;
    }>("/checkout/coaching", {
      method: "POST",
      body: { ...body, offer_id: offerId },
    });
  } catch (err) {
    // Stale / mismatched catalog ids must not block Join — retry on the coach's
    // default priced offer (same path as checkout without a tier pick).
    if (offerId && err instanceof CoachingApiError && err.code === "offer_not_found") {
      return request<{
        session_id: string;
        client_secret: string;
        publishable_key: string;
      }>("/checkout/coaching", {
        method: "POST",
        body,
      });
    }
    throw err;
  }
}

export interface CoachDiscountLink {
  id: string;
  code: string;
  kind: string;
  discount_pct: number | null;
  discount_duration_months: number | null;
  intro_price_cents?: number | null;
  intro_days?: number | null;
  max_uses: number | null;
  used_count: number;
  active: boolean;
  expires_at: string | null;
  notes: string | null;
  created_at: string | null;
  url: string | null;
}

export function listDiscountLinks(): Promise<{ items: CoachDiscountLink[] }> {
  return request<{ items: CoachDiscountLink[] }>("/me/discount-links", {
    auth: "coach",
  });
}

export function createDiscountLink(input: {
  code: string;
  discount_pct?: number | null;
  discount_duration_months?: number | null;
  forever?: boolean;
  intro_price_cents?: number | null;
  intro_days?: number | null;
  max_uses?: number | null;
  notes?: string | null;
}): Promise<{ item: CoachDiscountLink }> {
  return request<{ item: CoachDiscountLink }>("/me/discount-links", {
    auth: "coach",
    method: "POST",
    body: input,
  });
}

export function deactivateDiscountLink(
  promoId: string,
): Promise<{ item: CoachDiscountLink }> {
  return request<{ item: CoachDiscountLink }>(
    `/me/discount-links/${encodeURIComponent(promoId)}/deactivate`,
    { auth: "coach", method: "POST" },
  );
}

export function activateDiscountLink(
  promoId: string,
): Promise<{ item: CoachDiscountLink }> {
  return request<{ item: CoachDiscountLink }>(
    `/me/discount-links/${encodeURIComponent(promoId)}/activate`,
    { auth: "coach", method: "POST" },
  );
}

export function deleteDiscountLink(promoId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(
    `/me/discount-links/${encodeURIComponent(promoId)}`,
    { auth: "coach", method: "DELETE" },
  );
}

// ─── Coaching referral links (trackable promo URLs) ─────────────────────

export interface CoachingReferralStats {
  clicks: number;
  signups: number;
  payments: number;
  payment_volume_cents: number;
  active_subscribers: number;
  mrr_cents: number;
  arr_cents: number;
  your_cut_cents: number;
  share_bps: number;
}

export interface CoachingReferralFunnel {
  clicks: number;
  signups: number;
  payments: number;
  click_to_signup_pct: number;
  signup_to_payment_pct: number;
}

export interface CoachingReferralTimeseries {
  days: string[];
  clicks: number[];
  payments: number[];
  revenue_cents: number[];
}

export interface CoachingReferralConverter {
  entitlement_id: string;
  name: string;
  email?: string | null;
  link_id: string;
  link_label?: string | null;
  link_code?: string | null;
  coach_handle?: string | null;
  converted_at?: string | null;
  payout_cents: number;
}

export interface CoachingReferralFormStep {
  step: string;
  sessions: number;
  drop_pct: number;
}

export interface CoachingReferralAnalytics {
  sessions: number;
  avg_dwell_seconds: number;
  devices: { label: string; count: number }[];
  countries: { label: string; count: number }[];
  form_steps: CoachingReferralFormStep[];
  hangups: CoachingReferralFormStep[];
}

export interface CoachingReferralLink {
  id: string;
  code: string;
  label: string;
  creator_name: string;
  creator_email?: string | null;
  coach_id: string;
  coach_handle: string;
  url: string;
  created_at?: string | null;
  stats?: CoachingReferralStats;
}

export type ReferralCsvPeriod = 7 | 60 | "lifetime";

export interface ReferralInteraction {
  id: string;
  kind: string;
  occurred_at?: string | null;
  identity: string;
  ip_address?: string | null;
  session_id?: string | null;
  code?: string | null;
  link_label?: string | null;
  device_type?: string | null;
  country_code?: string | null;
  region?: string | null;
  timezone?: string | null;
  event_type?: string | null;
  step?: string | null;
  duration_seconds?: number | null;
  referrer?: string | null;
  geo?: string | null;
}

export interface ReferralInteractionsResponse {
  interactions: ReferralInteraction[];
  total: number;
}

export interface CoachingReferralDashboard {
  view: "creator" | "coach";
  scope?: "all" | "link" | null;
  scoped_link_id?: string | null;
  creator_email?: string | null;
  coach_handle?: string | null;
  viewer_email?: string | null;
  payout_model?: "flat_per_conversion" | "arr_share" | null;
  payout_per_conversion_cents?: number | null;
  total_payout_cents?: number | null;
  processing_fee_bps_max?: number | null;
  share_bps: number;
  share_percent: number;
  totals: CoachingReferralStats & { link_count: number };
  own_totals?: (CoachingReferralStats & {
    link_count: number;
    gross_cut_cents?: number;
    net_cut_low_cents?: number;
    net_cut_high_cents?: number;
    processing_fee_bps_max?: number;
  }) | null;
  partner_totals?: (CoachingReferralStats & { link_count: number }) | null;
  funnel: CoachingReferralFunnel;
  own_funnel?: CoachingReferralFunnel | null;
  partner_funnel?: CoachingReferralFunnel | null;
  timeseries: CoachingReferralTimeseries;
  own_timeseries?: CoachingReferralTimeseries | null;
  links: CoachingReferralLink[];
  partner_links?: CoachingReferralLink[] | null;
  converters?: CoachingReferralConverter[] | null;
  analytics?: CoachingReferralAnalytics | null;
}

export const PUBLIC_REFERRAL_PAYOUT_CENTS = 2000;
export const PUBLIC_REFERRAL_MIN_PAYOUT_CONVERSIONS = 3;

export function referralPayoutCsvUrl(
  creatorEmail: string,
  options?: { days?: ReferralCsvPeriod; linkId?: string },
): string {
  const q = new URLSearchParams({ creator_email: creatorEmail.trim().toLowerCase() });
  if (options?.days && options.days !== "lifetime") {
    q.set("days", String(options.days));
  }
  if (options?.linkId) {
    q.set("link_id", options.linkId);
  }
  return `/api/coaching/gateway/referrals/export/payout?${q.toString()}`;
}

export function referralMasterCsvUrl(
  input:
    | { creatorEmail: string; days?: ReferralCsvPeriod; linkId?: string }
    | { coachHandle: string; viewerEmail: string; days?: ReferralCsvPeriod; linkId?: string },
): string {
  const q = new URLSearchParams();
  if ("creatorEmail" in input) {
    q.set("creator_email", input.creatorEmail.trim().toLowerCase());
  } else {
    q.set("coach_handle", input.coachHandle.trim().toLowerCase());
    q.set("viewer_email", input.viewerEmail.trim().toLowerCase());
  }
  if (input.days && input.days !== "lifetime") {
    q.set("days", String(input.days));
  }
  if (input.linkId) {
    q.set("link_id", input.linkId);
  }
  return `/api/coaching/gateway/referrals/export/master?${q.toString()}`;
}

export async function fetchReferralCoachOptions(): Promise<PublicCoachListItem[]> {
  const res = await request<{ coaches: PublicCoachListItem[] }>("/referrals/coaches");
  return res.coaches ?? [];
}

export async function createCoachingReferralLink(input: {
  label: string;
  creator_name: string;
  coach_handle: string;
  creator_email?: string;
}): Promise<CoachingReferralLink> {
  return request<CoachingReferralLink>("/referrals/links", {
    method: "POST",
    body: input,
  });
}

export async function fetchCoachingReferralDashboard(
  input:
    | { creatorEmail: string; linkId?: string }
    | { coachHandle: string; viewerEmail: string; linkId?: string },
): Promise<CoachingReferralDashboard> {
  const q = new URLSearchParams();
  if ("creatorEmail" in input) {
    q.set("creator_email", input.creatorEmail.trim().toLowerCase());
    if (input.linkId) q.set("link_id", input.linkId);
  } else {
    q.set("coach_handle", input.coachHandle.trim().toLowerCase());
    q.set("viewer_email", input.viewerEmail.trim().toLowerCase());
    if (input.linkId) q.set("link_id", input.linkId);
  }
  return request<CoachingReferralDashboard>(`/referrals/dashboard?${q.toString()}`);
}

export async function fetchReferralInteractions(
  input:
    | { creatorEmail: string; linkId?: string; limit?: number }
    | { coachHandle: string; viewerEmail: string; linkId?: string; limit?: number },
): Promise<ReferralInteractionsResponse> {
  const q = new URLSearchParams();
  if ("creatorEmail" in input) {
    q.set("creator_email", input.creatorEmail.trim().toLowerCase());
    if (input.linkId) q.set("link_id", input.linkId);
  } else {
    q.set("coach_handle", input.coachHandle.trim().toLowerCase());
    q.set("viewer_email", input.viewerEmail.trim().toLowerCase());
    if (input.linkId) q.set("link_id", input.linkId);
  }
  if (input.limit) q.set("limit", String(input.limit));
  return request<ReferralInteractionsResponse>(`/referrals/interactions?${q.toString()}`);
}

export interface FitfoAccountLookup {
  found: boolean;
  username?: string;
  name?: string | null;
  avatar_url?: string | null;
}

/**
 * Confirm a FitFo @username exists so the web checkout can link the purchase to
 * an existing account (the "I already have the app" path).
 */
export async function checkFitfoAccount(username: string): Promise<FitfoAccountLookup> {
  const clean = username.trim().replace(/^@/, "");
  return request<FitfoAccountLookup>(
    `/account-check?username=${encodeURIComponent(clean)}`,
  );
}

// ─── Coach chat (Whop embedded chat) ─────────────────────────────────────

export interface CoachChatConfig {
  enabled: boolean;
  can_create_rooms: boolean;
}

export interface CoachChatRoom {
  id: string;
  coach_id: string;
  client_id: string | null;
  name: string;
  room_type: "group" | "community" | "announcement" | "general" | "ask" | "private";
  whop_channel_type: "channel" | "dm" | "support";
  whop_experience_id: string | null;
  whop_channel_id: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Whether chat is configured for this deployment (and if rooms can be created). */
export function fetchChatConfig(): Promise<CoachChatConfig> {
  return request<CoachChatConfig>(`/me/chat/config`, { auth: "coach" });
}

/** Mint a short-lived Whop embedded-chat token for the signed-in coach. */
export function fetchChatToken(): Promise<{ token: string }> {
  return request<{ token: string }>(`/me/chat/token`, {
    method: "POST",
    auth: "coach",
  });
}

/** List the coach's (non-archived) chat rooms. */
export function listChatRooms(): Promise<{ rooms: CoachChatRoom[] }> {
  return request<{ rooms: CoachChatRoom[] }>(`/me/chat/rooms`, { auth: "coach" });
}

/** Create a new Whop-backed chat room for the coach. */
export function createChatRoom(input: {
  name: string;
  room_type?: CoachChatRoom["room_type"];
  client_id?: string;
}): Promise<{ room: CoachChatRoom }> {
  return request<{ room: CoachChatRoom }>(`/me/chat/rooms`, {
    method: "POST",
    auth: "coach",
    body: input,
  });
}

/** Archive (soft-delete) a chat room. */
export function archiveChatRoom(roomId: string): Promise<void> {
  return request<void>(`/me/chat/rooms/${encodeURIComponent(roomId)}`, {
    method: "DELETE",
    auth: "coach",
  });
}

// ─── Coach room chat (native) + moderation ──────────────────────────────────

export interface CoachRoomChatAttachment {
  id: string;
  url: string;
  content_type: string;
  filename: string;
}

export interface CoachRoomChatMessageReply {
  id: string;
  content: string;
  author: { name: string };
}

export interface CoachRoomChatMessage {
  id: string;
  content: string;
  created_at: string | null;
  edited_at?: string | null;
  message_type: string;
  attachments: CoachRoomChatAttachment[];
  author: { id: string; name: string; is_coach?: boolean; client_id?: string };
  like_count?: number;
  liked_by_me?: boolean;
  reply_to?: CoachRoomChatMessageReply;
}

export interface CoachMemberMute {
  coach_id: string;
  client_id: string;
  muted_until: string | null;
  created_at?: string | null;
}

export type CoachMuteDuration = "1h" | "24h" | "7d" | "forever";

export interface CoachRoomThread {
  current_user_id: string;
  room: { id: string; name: string; room_type: string; kind: string };
  can_post: boolean;
  allow_uploads: boolean;
  messages: CoachRoomChatMessage[];
  member_mutes: CoachMemberMute[];
}

/** Load a shared room (announcements/general/ask) as the coach, with mute state. */
export function getRoomMessages(roomId: string): Promise<CoachRoomThread> {
  return request<CoachRoomThread>(
    `/me/chat/rooms/${encodeURIComponent(roomId)}/messages`,
    { auth: "coach" },
  );
}

export interface CoachDirectThread {
  current_user_id: string;
  messages: CoachRoomChatMessage[];
}

/** Load the coach's 1:1 native thread with a client. */
export function getClientDirectMessages(clientId: string): Promise<CoachDirectThread> {
  return request<CoachDirectThread>(`/clients/${encodeURIComponent(clientId)}/messages`, {
    auth: "coach",
  });
}

export interface CoachSuggestedReply {
  suggestion: string;
  focus?: string[];
}

/** AI-draft the coach's next reply for a client's direct thread (never auto-sends). */
export function suggestClientReply(clientId: string): Promise<CoachSuggestedReply> {
  return request<CoachSuggestedReply>(
    `/clients/${encodeURIComponent(clientId)}/messages/suggest`,
    {
      method: "POST",
      auth: "coach",
    },
  );
}

export type ProgramMessageNoteCategory =
  | "split"
  | "schedule"
  | "focus"
  | "exercise_pref"
  | "injury"
  | "nutrition"
  | "other";

export interface ProgramMessageNote {
  text: string;
  category: ProgramMessageNoteCategory;
  source_message_id: string | null;
  source_excerpt: string | null;
}

export interface ProgramMessageNotes {
  notes: ProgramMessageNote[];
  generated_at: string | null;
  stale?: boolean;
}

/**
 * Program/nutrition asks the client made in chat since the coach last built
 * their program (cached server-side). Powers the "From recent messages"
 * reminder card in the program editor.
 */
export function getClientProgramNotes(clientId: string): Promise<ProgramMessageNotes> {
  return request<ProgramMessageNotes>(
    `/clients/${encodeURIComponent(clientId)}/program-notes`,
    { auth: "coach" },
  );
}

/** Creator video a distilled rule was traced back to. */
export interface CreatorBrainRuleSource {
  video_id: string;
  url: string;
  quote?: string | null;
}

/** One rule with optional linked TikTok sources. */
export interface CreatorBrainRule {
  text: string;
  sources: CreatorBrainRuleSource[];
  quote?: string | null;
}

export interface CreatorBrainSection {
  title: string;
  /** The coach's own summary when they wrote one, else the distilled summary. */
  summary: string;
  /** Distilled points followed by any the coach added by hand. */
  points: string[];
  /**
   * Structured rules with linked creator videos. Prefer this over `points`
   * when rendering the Brain UI so each claim can open its source clip.
   */
  rules?: CreatorBrainRule[];
  evidence: string[];
  confidence: "high" | "medium" | "low";
  /** The coach-authored subset of `points`, editable in the dashboard. */
  manual_points?: string[];
  manual_summary?: string;
  manual_updated_at?: string | null;
  has_manual?: boolean;
}

/** One section's distill result for a scrape/debug batch. */
export interface CreatorBrainSectionPreview {
  section_key?: string;
  section_title?: string;
  summary?: string;
  points?: string[];
  confidence?: string;
  evidence_count?: number;
  /** True when the section carries points from earlier batches, not just this run. */
  cumulative?: boolean;
  /** Points this run actually added — the only part attributable to this video. */
  added_points?: string[];
  added_count?: number;
  carried_over_count?: number;
  batch_video_ids?: string[];
  /** Proposed rules the brain already said, with what they duplicated. */
  rejected_duplicates?: Array<{
    candidate: string;
    duplicate_of?: string;
    similarity?: number;
  }>;
  rejected_count?: number;
}

export interface CreatorBrain {
  status: "idle" | "running" | "active" | "completed" | "failed";
  sync_enabled?: boolean;
  /** Videos processed per Connect / Learn-more click (default 10). */
  batch_size?: number;
  /** True when the brain is active and another batch can be started. */
  can_learn_more?: boolean;
  source_handle?: string | null;
  source_stats?: {
    stage?: string;
    sync_mode?: "initial" | "incremental";
    batch_size?: number;
    videos_found?: number;
    new_items?: number;
    total_ingested?: number;
    captions?: number;
    transcribe_target?: number;
    transcribed?: number;
    sections_done?: number;
    sections_total?: number;
    recent_snippets?: string[];
    /** Captions from the batch we're currently scraping (for live display). */
    scraped_samples?: string[];
    /** True when this pass was started as scrape-1 debug. */
    debug_mode?: boolean;
    debug_log?: Array<{
      at?: string;
      event?: string;
      detail?: Record<string, unknown>;
    }>;
    debug_video?: {
      id?: string | null;
      url?: string | null;
      play_count?: number;
      caption?: string | null;
      caption_chars?: number;
      transcript?: string | null;
      transcript_chars?: number;
    } | null;
    last_section_key?: string;
    last_section_preview?: CreatorBrainSectionPreview | null;
    /** Per-section distill results for the latest batch (tone, programming, …). */
    last_batch_section_previews?: CreatorBrainSectionPreview[];
    /** Rules added across all eight sections by the most recent batch. */
    last_batch_added_rules?: number;
    last_batch_rejected_duplicates?: number;
    last_batch_sections_touched?: string[];
    corpus_captions?: string[];
    corpus_transcripts?: string[];
    corpus_video_ids?: string[];
    transcribe_queue?: string[];
  } | null;
  ingestion?: {
    total_ingested?: number;
    last_new_items?: number;
  } | null;
  sections?: Record<string, CreatorBrainSection> | null;
  /** Raw coach-authored content, keyed by section id. */
  manual_sections?: Record<string, { summary: string; points: string[] }> | null;
  has_manual_sections?: boolean;
  error?: string | null;
  started_at?: string | null;
  generated_at?: string | null;
  last_synced_at?: string | null;
}

export interface CreatorBrainState {
  enabled: boolean;
  default_handle?: string | null;
  brain?: CreatorBrain | null;
}

/** The coach's Creator Brain (AI-distilled coaching ruleset) + build status. */
export function getCreatorBrain(): Promise<CreatorBrainState> {
  return request<CreatorBrainState>("/creator-brain", { auth: "coach" });
}

/** Start a learning batch (Connect, Learn N more, or scrape-1 debug). */
export function buildCreatorBrain(
  tiktokHandle?: string,
  options?: { batchSize?: number; debug?: boolean },
): Promise<CreatorBrainState> {
  return request<CreatorBrainState>("/creator-brain/build", {
    method: "POST",
    auth: "coach",
    body: {
      tiktok_handle: tiktokHandle?.trim() || undefined,
      batch_size: options?.batchSize,
      debug: options?.debug || undefined,
    },
  });
}

export interface CreatorBrainDataStatus {
  enabled: boolean;
  running: boolean;
  note?: string | null;
  finished_reason?: string | null;
  handle?: string | null;
  coach_id?: string | null;
  scraped_total?: number;
  updated_at?: string | null;
  daily?: {
    date?: string;
    daily_cap?: number;
    scraped_today?: number;
    remaining_today?: number;
    by_handle?: Record<string, number>;
  };
  cursor?: {
    start_index?: number;
    end_index?: number;
    next_index?: number;
    last_url?: string | null;
    last_video_id?: string | null;
    updated_at?: string | null;
  };
  url_history_count?: number;
  recent_urls?: Array<{
    url?: string;
    handle?: string;
    video_id?: string;
    status?: string;
    source?: string;
    scraped_at?: string;
    transcript_chars?: number;
    caption_chars?: number;
    play_count?: number;
  }>;
  /** Clickbait announcement drafts from last scraped videos (never auto-posted). */
  announce_drafts?: CreatorBrainAnnounceDraftPack | CreatorBrainAnnounceDraft | null;
}

export type CreatorBrainAnnounceDraft = {
  published?: boolean;
  generated_at?: string;
  model?: string;
  source_video?: {
    url?: string;
    video_id?: string;
    handle?: string;
    caption?: string;
    transcript_excerpt?: string;
    play_count?: number;
    scraped_at?: string;
  };
  creator_page?: {
    component?: string;
    responseBody?: {
      kind?: string;
      channel?: string;
      title?: string;
      body?: string;
      cta?: string;
      hooks?: string[];
      media_urls?: string[];
      hashtags?: string[];
    };
  };
  chat_announcement?: {
    component?: string;
    responseBody?: {
      room_type?: string;
      content?: string;
      hooks?: string[];
      media_hint?: string | null;
    };
  };
};

export type CreatorBrainAnnounceDraftPack = {
  items?: CreatorBrainAnnounceDraft[];
  updated_at?: string | null;
  status?: "idle" | "queued" | "running" | "error" | string;
  status_note?: string | null;
};

export function normalizeAnnounceDraftPack(
  raw: CreatorBrainDataStatus["announce_drafts"],
): CreatorBrainAnnounceDraftPack {
  if (!raw) return { items: [], status: "idle" };
  if (typeof raw === "object" && Array.isArray((raw as CreatorBrainAnnounceDraftPack).items)) {
    return raw as CreatorBrainAnnounceDraftPack;
  }
  // Legacy single-draft shape.
  if (typeof raw === "object" && ("creator_page" in raw || "chat_announcement" in raw)) {
    return { items: [raw as CreatorBrainAnnounceDraft], status: "idle" };
  }
  return { items: [], status: "idle" };
}

/** VC-cron style data layer: URL history, daily 100-cap, resume cursor. */
export function getCreatorBrainData(): Promise<CreatorBrainDataStatus> {
  return request<CreatorBrainDataStatus>("/creator-brain/data", { auth: "coach" });
}

export function toggleCreatorBrainDataCron(enabled: boolean): Promise<CreatorBrainDataStatus> {
  return request<CreatorBrainDataStatus>("/creator-brain/data/cron", {
    method: "POST",
    auth: "coach",
    body: { enabled },
  });
}

export function runCreatorBrainDataPass(options?: {
  limit?: number;
  dryRun?: boolean;
}): Promise<{
  ok: boolean;
  queued?: boolean;
  result?: Record<string, unknown>;
  daily?: CreatorBrainDataStatus["daily"];
  status?: CreatorBrainDataStatus;
}> {
  return request("/creator-brain/data/run", {
    method: "POST",
    auth: "coach",
    body: {
      limit: options?.limit,
      dry_run: options?.dryRun || undefined,
    },
    // Dry-run still waits on Apify for the next feed window.
    timeoutMs: options?.dryRun ? 90_000 : 30_000,
  });
}

/** Queue async drafts for last scraped TikToks (up to 3; not posted). */
export function generateCreatorBrainAnnounceDraft(): Promise<{
  ok: boolean;
  published: boolean;
  queued?: boolean;
  via?: string;
  draft?: CreatorBrainAnnounceDraft | null;
  drafts?: CreatorBrainAnnounceDraft[];
  pack?: CreatorBrainAnnounceDraftPack;
}> {
  return request("/creator-brain/data/announce-draft", {
    method: "POST",
    auth: "coach",
    timeoutMs: 30_000,
  });
}

/**
 * Write one section of the brain by hand (e.g. training philosophy).
 *
 * Works with or without a TikTok build, and a later rebuild will not overwrite
 * it. Sending an empty summary and no points clears the coach's version.
 */
export function saveCreatorBrainSection(
  sectionKey: string,
  input: { summary?: string; points?: string[] },
): Promise<CreatorBrainState> {
  return request<CreatorBrainState>(
    `/creator-brain/sections/${encodeURIComponent(sectionKey)}`,
    {
      method: "PUT",
      auth: "coach",
      body: {
        summary: input.summary?.trim() || null,
        points: (input.points ?? []).map((p) => p.trim()).filter(Boolean),
      },
    },
  );
}

/** AI-draft a proactive workout nudge (never auto-sends). */
export function suggestClientOutreach(
  clientId: string,
  reason = "no_workouts",
): Promise<CoachSuggestedReply & { reason?: string }> {
  return request<CoachSuggestedReply & { reason?: string }>(
    `/clients/${encodeURIComponent(clientId)}/messages/suggest-outreach`,
    {
      method: "POST",
      auth: "coach",
      body: { reason },
    },
  );
}

export interface CoachNudgeOption {
  label: string;
  body: string;
}

/** Several personalized nudge drafts for the coach to pick from (never auto-sends). */
export function suggestClientNudges(
  clientId: string,
  reason = "no_workouts",
): Promise<{ options: CoachNudgeOption[]; reason?: string }> {
  return request<{ options: CoachNudgeOption[]; reason?: string }>(
    `/clients/${encodeURIComponent(clientId)}/messages/suggest-nudges`,
    {
      method: "POST",
      auth: "coach",
      body: { reason },
    },
  );
}

/** Post to a client's direct thread as the coach. */
export async function sendClientDirectMessage(
  clientId: string,
  content: string,
  options?: { replyToMessageId?: string },
): Promise<CoachRoomChatMessage> {
  const res = await request<{ message: CoachRoomChatMessage }>(
    `/clients/${encodeURIComponent(clientId)}/messages`,
    {
      method: "POST",
      auth: "coach",
      body: {
        content,
        reply_to_message_id: options?.replyToMessageId,
      },
    },
  );
  return res.message;
}

/** Post to a shared room as the coach. */
export async function sendRoomMessage(
  roomId: string,
  content: string,
  options?: { replyToMessageId?: string },
): Promise<CoachRoomChatMessage> {
  const res = await request<{ message: CoachRoomChatMessage }>(
    `/me/chat/rooms/${encodeURIComponent(roomId)}/messages`,
    {
      method: "POST",
      auth: "coach",
      body: {
        content,
        reply_to_message_id: options?.replyToMessageId,
      },
    },
  );
  return res.message;
}

/** Post a pic or form video to Ask as the coach. */
export async function sendRoomMessageWithMedia(
  roomId: string,
  file: File,
  content = "",
): Promise<CoachRoomChatMessage> {
  const token = getCoachToken();
  const form = new FormData();
  form.append("content", content);
  form.append("file", file);
  const res = await fetch(
    coachingRequestUrl(`/me/chat/rooms/${encodeURIComponent(roomId)}/messages/media`),
    {
      method: "POST",
      credentials: "include",
      headers: token ? { "X-Coach-Token": token } : {},
      body: form,
    },
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      message = JSON.parse(text).detail || message;
    } catch {
      if (text) message = text;
    }
    throw new CoachingApiError(res.status, message);
  }
  const data = (await res.json()) as { message: CoachRoomChatMessage };
  return data.message;
}

/** Moderation: remove a message from one of the coach's rooms. */
export function deleteRoomMessage(roomId: string, messageId: string): Promise<void> {
  return request<void>(
    `/me/chat/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
    { method: "DELETE", auth: "coach" },
  );
}

export function editRoomMessage(
  roomId: string,
  messageId: string,
  content: string,
): Promise<CoachRoomChatMessage> {
  return request<{ message: CoachRoomChatMessage }>(
    `/me/chat/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
    { method: "PATCH", auth: "coach", body: { content } },
  ).then((res) => res.message);
}

export function editClientDirectMessage(
  clientId: string,
  messageId: string,
  content: string,
): Promise<CoachRoomChatMessage> {
  return request<{ message: CoachRoomChatMessage }>(
    `/clients/${encodeURIComponent(clientId)}/messages/${encodeURIComponent(messageId)}`,
    { method: "PATCH", auth: "coach", body: { content } },
  ).then((res) => res.message);
}

export function toggleCoachChatMessageLike(messageId: string): Promise<{
  message_id: string;
  liked: boolean;
  like_count: number;
}> {
  return request<{ message_id: string; liked: boolean; like_count: number }>(
    `/me/chat/messages/${encodeURIComponent(messageId)}/like`,
    { method: "POST", auth: "coach" },
  );
}

export function listMemberMutes(): Promise<{ mutes: CoachMemberMute[] }> {
  return request<{ mutes: CoachMemberMute[] }>(`/me/chat/member-mutes`, {
    auth: "coach",
  });
}

/** Mute (timed) or unmute a client in the coach's group channels. */
export function setMemberMute(body: {
  client_id: string;
  muted: boolean;
  duration?: CoachMuteDuration;
}): Promise<{ client_id: string; muted: boolean; muted_until: string | null }> {
  return request<{ client_id: string; muted: boolean; muted_until: string | null }>(
    `/me/chat/member-mutes`,
    { method: "PUT", auth: "coach", body },
  );
}

export interface LegalDocMeta {
  slug: string;
  title: string;
  version: string;
  effective_date: string | null;
  required_at_signup: boolean;
  required_at_intake: boolean;
  sort_order: number;
}

export interface LegalDocsList {
  docs: LegalDocMeta[];
  required_at_signup: { slug: string; version: string }[];
  required_at_intake: { slug: string; version: string }[];
}

export interface LegalDoc {
  slug: string;
  title: string;
  version: string;
  effective_date: string | null;
  body: string;
}

/** List current legal docs (metadata) + which are required at signup/intake. */
export function fetchLegalDocs(): Promise<LegalDocsList> {
  return request<LegalDocsList>(`/legal-docs`);
}

/** One current legal doc WITH body, for the viewer. */
export function fetchLegalDoc(slug: string): Promise<{ doc: LegalDoc }> {
  return request<{ doc: LegalDoc }>(`/legal-docs?slug=${encodeURIComponent(slug)}`);
}

// ─── Coach auth (email + password) ──────────────────────────────────────

export interface CoachProfile {
  id: string;
  name: string | null;
  handle: string | null;
  brand_name: string | null;
  email: string | null;
  bio?: string | null;
  pitch?: string | null;
  photo_url?: string | null;
  timezone?: string | null;
  instagram_url?: string | null;
  tiktok_url?: string | null;
  youtube_url?: string | null;
  proof_line?: string | null;
  years_training?: number | null;
  years_coaching?: number | null;
  clients_helped?: number | null;
  ideal_client?: string | null;
  website_url?: string | null;
  legal_name?: string | null;
  presale_enabled?: boolean | null;
  launch_at?: string | null;
  calls_enabled?: boolean | null;
  calls_booking_url?: string | null;
  calls_note?: string | null;
  webinar_enabled?: boolean | null;
  webinar_title?: string | null;
  webinar_description?: string | null;
  webinar_starts_at?: string | null;
  webinar_location?: string | null;
  webinar_cta_label?: string | null;
  /** Vertical this coach sells. Missing/unknown means lift. */
  sport?: "lift" | "swim" | string | null;
  onboarded_at?: string | null;
  created_at?: string | null;
}

export interface CoachProfileUpdate {
  name?: string;
  email?: string;
  handle?: string;
  brand_name?: string;
  bio?: string;
  pitch?: string;
  instagram_url?: string;
  tiktok_url?: string;
  youtube_url?: string;
  proof_line?: string;
  years_training?: number;
  years_coaching?: number;
  clients_helped?: number;
  ideal_client?: string;
  website_url?: string;
  legal_name?: string;
  presale_enabled?: boolean;
  /** ISO 8601 charge date. Empty string clears it (back to phone waitlist). */
  launch_at?: string;
  calls_enabled?: boolean;
  calls_booking_url?: string;
  calls_note?: string;
  webinar_enabled?: boolean;
  webinar_title?: string;
  webinar_description?: string;
  /** ISO 8601. Empty string clears. */
  webinar_starts_at?: string;
  webinar_location?: string;
  webinar_cta_label?: string;
}

// ─── Coach Stripe Connect payouts ────────────────────────────────────────

export interface CoachBillingStatus {
  stripe_account_id: string | null;
  stripe_account_status: "none" | "pending" | "active" | "restricted" | "disabled" | string;
  stripe_charges_enabled: boolean;
  stripe_payouts_enabled: boolean;
  connected: boolean;
  ready: boolean;
  /** "connect" when charges route to the coach; otherwise FitFo platform. */
  payouts_via: "connect" | "platform" | string;
}

export function fetchCoachBilling(): Promise<CoachBillingStatus> {
  return request<CoachBillingStatus>("/me/billing", { auth: "coach" });
}

/** Start or resume Stripe Connect Express onboarding. Returns hosted URL. */
export function startCoachBillingConnect(): Promise<{
  url: string;
  stripe_account_id: string;
}> {
  return request<{ url: string; stripe_account_id: string }>("/me/billing/connect", {
    auth: "coach",
    method: "POST",
  });
}

export function refreshCoachBillingConnect(): Promise<{
  url: string;
  stripe_account_id: string;
}> {
  return request<{ url: string; stripe_account_id: string }>(
    "/me/billing/connect/refresh",
    { auth: "coach", method: "POST" },
  );
}

// ─── Coach presale (self-serve, from the coach dashboard) ────────────────

export interface PresaleLead {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  source: string | null;
  notified_at: string | null;
  created_at: string;
}

export interface MyPresale {
  presale_enabled: boolean;
  launch_at: string | null;
  total: number;
  notified: number;
  leads: PresaleLead[];
}

/** Presale signups + on/off state for the signed-in coach. */
export function fetchMyPresale(): Promise<MyPresale> {
  return request<MyPresale>(`/me/presale`, { auth: "coach" });
}

/** Remove one presale lead from the signed-in coach's list. */
export interface LeadPaymentHistoryItem {
  id: string;
  kind: "invoice" | "charge" | string;
  amount_cents: number;
  currency: string;
  status: string;
  created_at: string | null;
  description?: string | null;
  /** Stripe decline / seller message when status is failed. */
  failure_message?: string | null;
  hosted_invoice_url?: string | null;
  receipt_url?: string | null;
  subscription_id?: string | null;
  payment_intent_id?: string | null;
}

export interface LeadPaymentHistory {
  lead_id: string;
  kind?: string | null;
  stripe_customer_id?: string | null;
  items: LeadPaymentHistoryItem[];
  note?: string | null;
}

/** Stripe invoices + charges for one Growth lead. */
export function fetchLeadPaymentHistory(
  leadId: string,
  opts?: { limit?: number },
): Promise<LeadPaymentHistory> {
  const qs = new URLSearchParams();
  if (opts?.limit != null) qs.set("limit", String(opts.limit));
  const suffix = qs.toString() ? `?${qs}` : "";
  return request<LeadPaymentHistory>(
    `/me/leads/${encodeURIComponent(leadId)}/payment-history${suffix}`,
    { auth: "coach", timeoutMs: 30_000 },
  );
}

export function deletePresaleLead(leadId: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/me/presale/leads/${encodeURIComponent(leadId)}`, {
    auth: "coach",
    method: "DELETE",
  });
}

export interface GrowthLeadTextedResult {
  ok: boolean;
  id: string;
  kind: string;
  notified_at: string | null;
}

/** Persist the manual Texted checkbox shown on a Growth lead row. */
export function updateGrowthLeadTexted(
  leadId: string,
  kind: string,
  texted: boolean,
): Promise<GrowthLeadTextedResult> {
  return request<GrowthLeadTextedResult>(
    `/me/growth/leads/${encodeURIComponent(leadId)}/texted`,
    {
      auth: "coach",
      method: "PATCH",
      body: { kind, texted },
    },
  );
}

export interface PresaleCardRepairLink {
  entitlement_id?: string;
  email?: string | null;
  phone?: string | null;
  name?: string | null;
  url?: string | null;
}

export interface PresaleChargeLaunchResult {
  dry_run: boolean;
  kind?: "solo" | "2on1" | string;
  queued?: boolean;
  card_down?: number;
  already_paid?: number;
  scanned?: number;
  charged?: number;
  expected_charged?: number;
  reactivated?: number;
  expected_reactivated?: number;
  recreated?: number;
  expected_recreated?: number;
  skipped?: number;
  no_payment_method?: number;
  card_declined?: number;
  failed?: number;
  errors?: string[];
  /** Setup Checkout URLs for buyers whose deposit card was never saved. */
  card_links?: PresaleCardRepairLink[];
  /** How many re-save emails were sent on charge click. */
  emails_sent?: number;
  note?: string;
}

/** Charge unpaid card-on-file leads now (preview with dryRun: true). */
export function chargePresaleLaunch(opts?: {
  dryRun?: boolean;
  limit?: number;
  /** Charge a single Growth lead (per-row Charge). */
  leadId?: string;
}): Promise<PresaleChargeLaunchResult> {
  const qs = new URLSearchParams();
  if (opts?.dryRun) qs.set("dry_run", "true");
  if (opts?.limit != null) qs.set("limit", String(opts.limit));
  if (opts?.leadId) qs.set("lead_id", opts.leadId);
  const suffix = qs.toString() ? `?${qs}` : "";
  // Real charge walks Stripe per lead (retrieve / end trial / setup links).
  // dry_run is DB-only and fast; the live run needs a long budget.
  // Single-lead charges stay short; bulk can walk hundreds of Stripe objects.
  const single = Boolean(opts?.leadId);
  return request<PresaleChargeLaunchResult>(`/me/presale/charge-launch${suffix}`, {
    auth: "coach",
    method: "POST",
    timeoutMs: opts?.dryRun ? 30_000 : single ? 60_000 : 180_000,
  });
}

/** Jacob & Nuno 2:1 launch presale row (Sendblue pipeline + launch funnel). */
export interface LaunchPresaleLead {
  id: string;
  name: string | null;
  phone: string | null;
  email?: string | null;
  source: string | null;
  notified_at: string | null;
  created_at: string | null;
  pipeline_status?: string | null;
  texted_in_at?: string | null;
  last_inbound_at?: string | null;
  last_inbound_text?: string | null;
  last_inbound_intent?: string | null;
  launch_opened_at?: string | null;
  ios_clicked_at?: string | null;
  android_clicked_at?: string | null;
  launch_paid_at?: string | null;
  community_access_code?: string | null;
  code_redeemed_at?: string | null;
}

export interface LaunchCommandCenterAudience {
  total: number;
  pending: number;
  notified: number;
  sendblue_configured?: boolean;
  sendblue_number?: string | null;
  leads: LaunchPresaleLead[];
}

/** Jacob & Nuno launch command center (coach dashboard). */
export function fetch2on1LaunchLeads(): Promise<LaunchCommandCenterAudience> {
  return request<LaunchCommandCenterAudience>("/me/2on1-launch", { auth: "coach" });
}

/** Mint or return a presale lead's community access code by lead id (for manual SMS). */
async function postAdminAccessCode(
  url: string,
  body?: { phone?: string; coach_id?: string | null },
): Promise<string> {
  const payload =
    body && (body.phone || body.coach_id)
      ? JSON.stringify({
          ...(body.phone ? { phone: body.phone } : {}),
          ...(body.coach_id ? { coach_id: body.coach_id } : {}),
        })
      : undefined;
  const res = await fetch(url, {
    method: "POST",
    headers: payload ? { "Content-Type": "application/json" } : undefined,
    body: payload,
  });
  if (!res.ok) {
    const parsed = (await res.json().catch(() => null)) as { detail?: string; error?: string } | null;
    throw new Error(parsed?.detail || parsed?.error || `Failed (${res.status})`);
  }
  const data = (await res.json()) as { access_code?: string };
  const code = (data.access_code || "").trim();
  if (!code) throw new Error("No access code returned");
  return code;
}

async function issueLaunchAccessCodeById(
  leadId: string,
  auth: "admin" | "coach",
  adminChannel: "business" | "notifications" = "business",
  lookup?: { phone?: string | null; coachId?: string | null },
): Promise<string> {
  if (auth === "coach") {
    const data = await request<{ access_code: string }>(
      `/me/2on1-launch/leads/${encodeURIComponent(leadId)}/access-code`,
      { auth: "coach", method: "POST" },
    );
    const code = (data.access_code || "").trim();
    if (!code) throw new Error("No access code returned");
    return code;
  }

  const paths =
    adminChannel === "business"
      ? [
          `/api/admin/business/leads/${encodeURIComponent(leadId)}/access-code`,
          `/api/admin/notifications/2on1-presale/leads/${encodeURIComponent(leadId)}/access-code`,
        ]
      : [
          `/api/admin/notifications/2on1-presale/leads/${encodeURIComponent(leadId)}/access-code`,
          `/api/admin/business/leads/${encodeURIComponent(leadId)}/access-code`,
        ];

  let lastError = "Could not get access code";
  const lookupBody =
    lookup?.phone || lookup?.coachId
      ? {
          ...(lookup.phone ? { phone: lookup.phone } : {}),
          ...(lookup.coachId ? { coach_id: lookup.coachId } : {}),
        }
      : undefined;
  for (const path of paths) {
    try {
      return await postAdminAccessCode(path, lookupBody);
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
    }
  }
  throw new Error(lastError);
}

/** Mint or return a presale lead's community access code by phone (for manual SMS). */
async function issueLaunchAccessCodeByPhone(
  phone: string,
  auth: "admin" | "coach",
  adminChannel: "business" | "notifications" = "business",
  coachId?: string | null,
): Promise<string> {
  if (auth === "coach") {
    const data = await request<{ access_code: string }>("/me/2on1-launch/access-code", {
      auth: "coach",
      method: "POST",
      body: { phone },
    });
    const code = (data.access_code || "").trim();
    if (!code) throw new Error("No access code returned");
    return code;
  }

  const paths =
    adminChannel === "business"
      ? ["/api/admin/business/access-code", "/api/admin/notifications/2on1-presale/access-code"]
      : ["/api/admin/notifications/2on1-presale/access-code", "/api/admin/business/access-code"];

  let lastError = "Could not get access code";
  for (const path of paths) {
    try {
      return await postAdminAccessCode(path, { phone, coach_id: coachId ?? undefined });
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
    }
  }
  throw new Error(lastError);
}

/** Resolve an access code from the API — for manual Text outreach (always mints fresh). */
export async function resolveLaunchAccessCode(options: {
  leadId?: string | null;
  phone?: string | null;
  coachId?: string | null;
  auth?: "admin" | "coach";
  adminChannel?: "business" | "notifications";
}): Promise<string> {
  const auth = options.auth ?? "admin";
  const adminChannel = options.adminChannel ?? "business";
  const errors: string[] = [];
  const lookup = {
    phone: options.phone,
    coachId: options.coachId,
  };

  if (options.leadId) {
    try {
      return await issueLaunchAccessCodeById(
        options.leadId,
        auth,
        adminChannel,
        lookup,
      );
    } catch (err) {
      errors.push(err instanceof Error ? err.message : "Lead lookup failed");
    }
  }

  if (options.phone) {
    try {
      return await issueLaunchAccessCodeByPhone(
        options.phone,
        auth,
        adminChannel,
        options.coachId,
      );
    } catch (err) {
      errors.push(err instanceof Error ? err.message : "Phone lookup failed");
    }
  }

  throw new Error(
    errors.find((message) => !/lead not found/i.test(message)) ||
      errors[0] ||
      "Could not get access code",
  );
}

async function resolveLaunchLinkById(
  leadId: string,
  auth: "admin" | "coach",
  adminChannel: "business" | "notifications" = "business",
): Promise<string> {
  if (auth === "coach") {
    const data = await request<{ link: string }>(
      `/me/2on1-launch/leads/${encodeURIComponent(leadId)}/launch-link`,
      { auth: "coach", method: "POST" },
    );
    const link = (data.link || "").trim();
    if (!link) throw new Error("No launch link returned");
    return link;
  }

  const paths =
    adminChannel === "business"
      ? [
          `/api/admin/business/leads/${encodeURIComponent(leadId)}/launch-link`,
          `/api/admin/notifications/2on1-presale/leads/${encodeURIComponent(leadId)}/launch-link`,
        ]
      : [
          `/api/admin/notifications/2on1-presale/leads/${encodeURIComponent(leadId)}/launch-link`,
          `/api/admin/business/leads/${encodeURIComponent(leadId)}/launch-link`,
        ];

  let lastError = "Could not get launch link";
  for (const path of paths) {
    try {
      return await postAdminLaunchLink(path);
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
    }
  }
  throw new Error(lastError);
}

async function resolveLaunchLinkByPhone(
  phone: string,
  auth: "admin" | "coach",
  adminChannel: "business" | "notifications" = "business",
): Promise<string> {
  if (auth === "coach") {
    const data = await request<{ link: string }>("/me/2on1-launch/launch-link", {
      auth: "coach",
      method: "POST",
      body: { phone },
    });
    const link = (data.link || "").trim();
    if (!link) throw new Error("No launch link returned");
    return link;
  }

  const paths =
    adminChannel === "business"
      ? ["/api/admin/business/launch-link", "/api/admin/notifications/2on1-presale/launch-link"]
      : ["/api/admin/notifications/2on1-presale/launch-link", "/api/admin/business/launch-link"];

  let lastError = "Could not get launch link";
  for (const path of paths) {
    try {
      return await postAdminLaunchLink(path, { phone });
    } catch (err) {
      lastError = err instanceof Error ? err.message : lastError;
    }
  }
  throw new Error(lastError);
}

async function postAdminLaunchLink(
  url: string,
  body?: { phone: string },
): Promise<string> {
  const res = await fetch(url, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const parsed = (await res.json().catch(() => null)) as { detail?: string; error?: string } | null;
    throw new Error(parsed?.detail || parsed?.error || `Failed (${res.status})`);
  }
  const data = (await res.json()) as { link?: string };
  const link = (data.link || "").trim();
  if (!link) throw new Error("No launch link returned");
  return link;
}

/** Resolve a personal /launch link for manual SMS outreach. */
export async function resolveLaunchLink(options: {
  leadId?: string | null;
  phone?: string | null;
  auth?: "admin" | "coach";
  adminChannel?: "business" | "notifications";
}): Promise<string> {
  const auth = options.auth ?? "admin";
  const adminChannel = options.adminChannel ?? "business";
  const errors: string[] = [];

  if (options.leadId) {
    try {
      return await resolveLaunchLinkById(options.leadId, auth, adminChannel);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : "Lead lookup failed");
    }
  }

  if (options.phone) {
    try {
      return await resolveLaunchLinkByPhone(options.phone, auth, adminChannel);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : "Phone lookup failed");
    }
  }

  throw new Error(
    errors.find((message) => !/lead not found/i.test(message)) ||
      errors[0] ||
      "Could not get launch link",
  );
}

/** @deprecated Use resolveLaunchAccessCode */
export async function issueLaunchAccessCode(
  leadId: string,
  _existing?: string | null,
  auth: "admin" | "coach" = "admin",
): Promise<string> {
  return resolveLaunchAccessCode({ leadId, auth });
}

// ─── Coach onboarding (first-run wizard) ────────────────────────────────

export interface CoachOnboarding {
  coach_id: string;
  // Legacy fields
  primary_platform: string | null;
  other_platforms: string[] | null;
  audience_size: string | null;
  audience_asks: string | null;
  specialties: string[] | null;
  experience_level: string | null;
  who_you_help: string | null;
  coaching_style: string | null;
  offer_goal: string | null;
  offer_level: string | null;
  offer_length_weeks: number | null;
  offer_days_per_week: number | null;
  offer_is_paid: boolean | null;
  offer_price_cents: number | null;
  // v2 fields
  testimonials?: string[] | null;
  primary_result?: string | null;
  one_line_promise?: string | null;
  ideal_client?: string | null;
  best_for?: string[] | null;
  not_best_for?: string[] | null;
  program_name?: string | null;
  program_description?: string | null;
  main_goal?: string | null;
  program_experience_level?: string | null;
  training_days_per_week?: number | null;
  equipment?: string | null;
  workout_length?: string | null;
  split_type?: string | null;
  body_focus?: string[] | null;
  first_program_id?: string | null;
  personalization_enabled?: boolean | null;
  personalization_inputs?: string[] | null;
  allowed_substitutions?: string[] | null;
  progression_style?: string | null;
  check_in_type?: string | null;
  weekly_check_in_questions?: string[] | null;
  client_questions_enabled?: boolean | null;
  broadcasts_enabled?: boolean | null;
  fit_check_config?: Record<string, unknown> | null;
  offer_type?: string | null;
  free_sample_workout_enabled?: boolean | null;
  cta_text?: string | null;
  publish_status?: string | null;
  coach_public_profile?: CoachPublicProfileData | null;
  coach_private_profile?: CoachPrivateProfileData | null;
  coach_offer?: CoachOfferData | null;
  onboarding_step?: number | null;
  // v4 multi-offer
  offer_types?: string[] | null;
  offers?: CoachOfferData[] | null;
  client_intake?: Record<string, unknown> | null;
  policies?: Record<string, unknown> | null;
  raw?: Record<string, unknown> | null;
}

export interface CoachLandingCopyData {
  headline?: string;
  subcopy?: string;
  cta_label?: string;
  then_line?: string;
  week_heading?: string;
  week?: { day?: string; title?: string; body?: string }[];
  features_heading?: string;
  features?: { day?: string; title?: string; body?: string }[];
  record_heading?: string;
  record_bullets?: string[];
  pricing_heading?: string;
  pricing_includes?: string[];
  join_title?: string;
  join_blurb?: string;
  faq?: { q?: string; a?: string }[];
  testimonials?: string[];
}

export interface CoachPublicProfileData {
  display_name?: string;
  handle?: string;
  profile_photo_url?: string | null;
  brand_name?: string;
  social_links?: {
    instagram_url?: string;
    tiktok_url?: string;
    youtube_url?: string;
    website_url?: string;
  };
  proof_line?: string;
  years_training?: number | null;
  years_coaching?: number | null;
  clients_helped?: number | null;
  certifications?: string[];
  testimonials?: string[];
  /** Optional VSL / sales video on the public page. */
  vsl_video_url?: string | null;
  one_line_promise?: string;
  ideal_client?: string;
  primary_result?: string;
  training_specialties?: string[];
  best_for?: string[];
  client_requirements?: string;
  show_not_best_for_publicly?: boolean;
  /** Editable marketing landing overrides for fitfo.app/{handle}. */
  landing_copy?: CoachLandingCopyData | null;
}

export interface CoachPrivateProfileData {
  contact_email?: string;
  legal_name?: string;
  rough_following_size?: string;
  not_best_for?: string[];
  coach_capacity?: string;
  response_time?: string;
  check_in_cadence?: string;
  check_in_day?: string;
  accepts_questions?: boolean;
  allows_form_checks?: boolean;
  nutrition_support_level?: string;
  client_red_flags?: string[];
  internal_notes?: string;
  communication_rules_private?: string;
}

export interface CoachOfferData {
  /** Stable slug used when publishing into coaching_offers. */
  id?: string;
  type?: string;
  name?: string;
  offer_name?: string;
  offer_description?: string;
  primary_offer_type?: string;
  /** Free-text duration for bundles, e.g. "8 weeks". */
  offer_duration?: string;
  coaching_level?: string;
  includes?: string[];
  communication_expectation_public?: string;
  /**
   * `monthly` | `every_n_months` | `yearly` | `one_time` (bundle).
   * With `every_n_months`, set billing_interval_count (e.g. 3 = every 3 months).
   */
  pricing_model?: string;
  /** Stripe recurring.interval_count for multi-month subscriptions. */
  billing_interval_count?: number;
  price_cents?: number;
  free_trial_enabled?: boolean;
  sample_workout_enabled?: boolean;
  cta_text?: string;
  publish_status?: string;
  /**
   * Which coaching experience redeeming this package unlocks:
   * `high_tier` = the full 1:1 coaching flow (default), `low_tier` = the
   * lighter self-serve community flow. Published to `coaching_offers.tier`.
   */
  tier?: CoachingTier;
}

/** Which coaching flow a package/entitlement maps to on mobile. */
export type CoachingTier = "low_tier" | "high_tier";

export interface FitCheckConfigData {
  enable_fit_check?: boolean;
  selected_questions?: string[];
  require_photos?: boolean;
  require_weight?: boolean;
  require_training_history?: boolean;
  require_dieting_history?: boolean;
}

export interface CoachOnboardingUpdate {
  primary_platform?: string;
  other_platforms?: string[];
  audience_size?: string;
  audience_asks?: string;
  specialties?: string[];
  experience_level?: string;
  who_you_help?: string;
  coaching_style?: string;
  offer_goal?: string;
  offer_level?: string;
  offer_length_weeks?: number;
  offer_days_per_week?: number;
  offer_is_paid?: boolean;
  offer_price_cents?: number;
  testimonials?: string[];
  primary_result?: string;
  one_line_promise?: string;
  ideal_client?: string;
  best_for?: string[];
  not_best_for?: string[];
  program_name?: string;
  program_description?: string;
  main_goal?: string;
  program_experience_level?: string;
  training_days_per_week?: number;
  equipment?: string;
  workout_length?: string;
  split_type?: string;
  body_focus?: string[];
  first_program_id?: string;
  personalization_enabled?: boolean;
  personalization_inputs?: string[];
  allowed_substitutions?: string[];
  progression_style?: string;
  check_in_type?: string;
  weekly_check_in_questions?: string[];
  client_questions_enabled?: boolean;
  broadcasts_enabled?: boolean;
  offer_type?: string;
  free_sample_workout_enabled?: boolean;
  cta_text?: string;
  publish_status?: string;
  coach_public_profile?: CoachPublicProfileData;
  coach_private_profile?: CoachPrivateProfileData;
  coach_offer?: CoachOfferData;
  fit_check_config?: FitCheckConfigData;
  onboarding_step?: number;
  // v4 multi-offer
  offer_types?: string[];
  offers?: CoachOfferData[];
  client_intake?: Record<string, unknown>;
  policies?: Record<string, unknown>;
  raw?: Record<string, unknown>;
  /** When true, marks the coach as onboarded (sets onboarded_at). */
  complete?: boolean;
}

/** Load any saved onboarding answers (null if the wizard hasn't run yet). */
export function fetchCoachOnboarding(): Promise<{ onboarding: CoachOnboarding | null }> {
  return request<{ onboarding: CoachOnboarding | null }>("/me/onboarding", { auth: "coach" });
}

/** Save (upsert) onboarding answers; pass `complete: true` on the final step. */
export function saveCoachOnboarding(
  patch: CoachOnboardingUpdate,
): Promise<{
  onboarding: CoachOnboarding;
  onboarded_at: string | null;
  published_offers_count?: number;
  creator_brain_training_started?: boolean;
}> {
  return request<{
    onboarding: CoachOnboarding;
    onboarded_at: string | null;
    published_offers_count?: number;
    creator_brain_training_started?: boolean;
  }>("/me/onboarding", { auth: "coach", method: "PUT", body: patch });
}

/** Force-commit onboarding draft offers into the public billable catalog. */
export function publishCoachBillingOffers(): Promise<{
  offers: unknown[];
  count: number;
}> {
  return request<{ offers: unknown[]; count: number }>("/me/billing/publish", {
    auth: "coach",
    method: "POST",
  });
}

export interface SocialImportResult {
  found: boolean;
  platform: string;
  handle: string;
  name?: string | null;
  avatar_url?: string | null;
  bio?: string | null;
  external_url?: string | null;
  /** Public links discovered from the coach's link-in-bio page, by platform. */
  suggested_social_links?: Record<string, string>;
}

/**
 * Best-effort: pull a coach's name/photo/bio from their Instagram or TikTok
 * handle to prefill onboarding. Returns `found: false` when the lookup misses.
 */
export function importSocialProfile(
  platform: "instagram" | "tiktok",
  handle: string,
): Promise<SocialImportResult> {
  return request<SocialImportResult>("/onboarding/social-import", {
    auth: "coach",
    method: "POST",
    body: { platform, handle },
  });
}

export interface LinkInBioResult {
  /** Public links discovered on the link-in-bio page, keyed by platform. */
  suggested_social_links: Record<string, string>;
}

/**
 * Best-effort: extract public social links from a coach's link-in-bio page
 * (Linktree, Beacons, Stan, …). Returns an empty map when nothing is found.
 */
export function importLinkInBio(url: string): Promise<LinkInBioResult> {
  return request<LinkInBioResult>("/onboarding/link-in-bio", {
    auth: "coach",
    method: "POST",
    body: { url },
  });
}

/** Sign a coach in with email or username + password; stores the session token. */
export async function coachLogin(
  emailOrUsername: string,
  password: string,
): Promise<CoachProfile> {
  const identifier = emailOrUsername.trim();
  const body =
    identifier.includes("@")
      ? { email: identifier, password }
      : { username: identifier.replace(/^@+/, ""), password };
  const res = await request<{ token: string; coach: CoachProfile }>("/coach-login", {
    method: "POST",
    body,
  });
  await persistCoachSession(res.token);
  return res.coach;
}

// ─── Coach self-signup (claim username → onboard → set password) ─────────

export interface HandleAvailability {
  handle: string;
  available: boolean;
  reason: string | null;
}

/** Check whether a coach username is free to claim (debounced from the UI). */
export function checkHandleAvailability(handle: string): Promise<HandleAvailability> {
  return request<HandleAvailability>(
    `/handle-available?handle=${encodeURIComponent(handle)}`,
  );
}

/** Claim a username during the public coach application flow. */
export async function applicantCoachSignup(
  handle: string,
): Promise<{ coach: CoachProfile; handle: string }> {
  const res = await fetch("/api/coaching/applicant-signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ handle }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    token?: string;
    coach?: CoachProfile;
    detail?: string;
  };
  if (!res.ok || !json.token || !json.coach) {
    throw new CoachingApiError(res.status, json.detail || "signup_failed");
  }
  await persistCoachSession(json.token);
  return { coach: json.coach, handle: json.coach.handle ?? handle };
}

/** Claim a username, create the coach shell, and store the session token so the
 * onboarding wizard's authed saves work immediately.
 *
 * Goes through the same-origin admin-gated proxy (/api/coaching/coach-signup),
 * which requires the admin session cookie and injects the secret access code
 * server-side — so only signed-in admins can create coaches and the secret is
 * never shipped to the browser. */
export async function coachSignup(
  handle: string,
): Promise<{ coach: CoachProfile; handle: string }> {
  const res = await fetch("/api/coaching/coach-signup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ handle }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    token?: string;
    coach?: CoachProfile;
    detail?: string;
  };
  if (!res.ok || !json.token || !json.coach) {
    throw new CoachingApiError(res.status, json.detail || "signup_failed");
  }
  await persistCoachSession(json.token);
  return { coach: json.coach, handle: json.coach.handle ?? handle };
}

// ─── Coach dashboard (me-cohort, token-gated) ───────────────────────────

export interface CohortAdherence {
  workout_adherence_pct: number | null;
  days_checked_in: number | null;
  cycle_number: number | null;
  end_date: string | null;
}

export interface CohortClient {
  id: string;
  name: string | null;
  preferred_name: string | null;
  email: string | null;
  phone?: string | null;
  /** Linked FitFo @username when the roster row has a profile_id. */
  username?: string | null;
  profile_id?: string | null;
  /** True when a claim code was minted but the athlete has not unlocked yet. */
  has_unclaimed_access_code?: boolean;
  status: string | null;
  tier: string | null;
  /** 1:1 coaching vs coaching community. Defaults to one_on_one server-side. */
  client_type?: CoachingClientType | null;
  /** How they arrived ('access_code', 'coach_invite', 'hub', …). */
  source?: string | null;
  created_at: string | null;
  timezone?: string | null;
  instagram_handle?: string | null;
  goal_statement?: string | null;
  check_in_interval_days?: number | null;
  coach_welcome_sent_at?: string | null;
  last_activity_at: string | null;
  hit_yesterday: boolean;
  /** True when the client submitted today's quick daily log (or cardio today). */
  checked_in_today?: boolean;
  workouts_this_week: number;
  adherence: CohortAdherence | null;
  weight_today: { weight_lbs: number | null; rolling_7day_lbs: number | null } | null;
  /** Today's quick daily log fields for the Check-ins dashboard page. */
  daily_log_today?: {
    date?: string | null;
    weight?: number | null;
    daily_steps?: number | null;
    workout_completed?: string | null;
    nutrition_on_plan?: string | null;
    cardio_minutes?: number | null;
    cardio_modality?: string | null;
    submitted_at?: string | null;
  } | null;
  weekly_check_ins: Record<string, unknown>[];
  review_flags: { flag_kind: string; flag_reason: string | null; severity: number }[];
  unread_message_count?: number;
  pending_message_preview?: string | null;
  pending_message_at?: string | null;
  /** Latest DM is from the client — coach has not replied yet (read or unread). */
  awaiting_coach_reply?: boolean;
  awaiting_coach_reply_preview?: string | null;
  awaiting_coach_reply_at?: string | null;
  last_direct_message_at?: string | null;
  private_chat_room_id?: string | null;
  launch_billing?: {
    status: string;
    launch_paid_at?: string | null;
    launch_subscription_id?: string | null;
    cancel_at_period_end?: boolean;
    current_period_end?: string | null;
    checkout_url?: string | null;
  } | null;
}

/** Presale waitlist or pipeline lead surfaced on the coach dashboard roster. */
export interface CohortLead {
  id: string;
  name: string | null;
  phone?: string | null;
  email?: string | null;
  source: string | null;
  status?: string | null;
  kind?: "presale" | "pipeline" | "2on1_presale" | string;
  notified_at?: string | null;
  email_notified_at?: string | null;
  created_at: string | null;
  pipeline_status?: string | null;
  texted_in_at?: string | null;
  last_inbound_at?: string | null;
  last_inbound_text?: string | null;
  last_inbound_intent?: string | null;
  launch_paid_at?: string | null;
  card_saved_at?: string | null;
  stripe_customer_id?: string | null;
  launch_subscription_id?: string | null;
  launch_opened_at?: string | null;
  ios_clicked_at?: string | null;
  android_clicked_at?: string | null;
  community_access_code?: string | null;
  code_redeemed_at?: string | null;
  redeemed_profile_id?: string | null;
  /** Storefront quick quiz answers (goal, frequency, experience, age). */
  audience_quiz?: PresaleAudienceQuizAnswers | null;
  /** Outbound texts / blast touches to this lead. */
  outreach_count?: number | null;
  inbound_count?: number | null;
  message_count?: number | null;
}

export interface LaunchOverviewStats {
  total: number;
  paid: number;
  joined: number;
  recurring?: number;
  cancel_pending?: number;
  no_billing?: number;
  lapsed?: number;
  needs_help: number;
  need_first_text: number;
  in_conversation: number;
  card_down?: number;
  on_hold?: number;
  no_card?: number;
  never_reached?: number;
  collected_mrr_cents: number;
  projected_mrr_cents: number;
  sendblue_configured?: boolean;
  sendblue_number?: string | null;
}

export interface CohortStats {
  active_clients: number;
  hit_yesterday: number;
  checked_in_today?: number;
  /** Active/waitlist/paused clients with a linked FitFo profile who haven't logged today. */
  missing_checkins_today?: number;
  unread_messages: number;
  leads: { total: number };
  pending_programs: number;
  nutrition_plans_needed?: number;
  coaching_price_cents?: number;
  projected_sales_cents?: number;
  creator_brain_enabled?: boolean;
  launch?: LaunchOverviewStats;
}

export interface CoachAnalyticsPerson {
  id: string;
  name: string;
  workouts_this_week?: number;
  last_activity_at?: string | null;
  reason?: string | null;
  adherence_pct?: number | null;
}

export interface CoachAnalyticsQuestion {
  id: string;
  client_id?: string | null;
  client_name: string;
  preview: string;
  created_at?: string | null;
}

export interface CoachAnalyticsCheckIn {
  id: string;
  client_id?: string | null;
  client_name: string;
  week_start?: string | null;
  has_photo?: boolean;
  preview?: string;
  submitted_at?: string | null;
}

export interface CoachAnalyticsPhoto {
  id: string;
  client_id?: string | null;
  client_name: string;
  taken_at?: string | null;
  angle?: string | null;
}

export interface CoachAnalyticsRanked {
  label?: string;
  name?: string;
  exercise?: string;
  topic?: string;
  count?: number;
  completions?: number;
  skips?: number;
  active_clients?: number;
  retention_pct?: number;
  assigned_clients?: number;
}

export interface CoachAnalytics {
  money: {
    subscribers: number;
    subscribers_by_tier: Record<string, number>;
    mrr_cents: number;
    churn_pct_30d: number;
    cancelled_30d: number;
    trial_conversions_30d: number;
    top_programs: { name: string; active_clients: number }[];
  };
  people: {
    active_users: CoachAnalyticsPerson[];
    falling_off: CoachAnalyticsPerson[];
    crushing_it: CoachAnalyticsPerson[];
    questions_needing_attention: CoachAnalyticsQuestion[];
    check_ins_needing_reply: CoachAnalyticsCheckIn[];
    progress_photos: CoachAnalyticsPhoto[];
  };
  content: {
    top_completed_workouts: { label: string; completions: number }[];
    skipped_exercises: { exercise: string; skips: number }[];
    program_retention: {
      name: string;
      retention_pct: number;
      active_clients: number;
      assigned_clients: number;
    }[];
    top_topics: { topic: string; count: number }[];
  };
}

export interface CoachNotification {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  client_id?: string | null;
  link_path?: string | null;
  read_at?: string | null;
  created_at?: string | null;
}

export interface LinkedCreatorProfile {
  id: string;
  handle: string | null;
  display_name: string | null;
  platform: string | null;
  avatar_url: string | null;
  coach_type?: string | null;
  tagline?: string | null;
  bio?: string | null;
  accent_color?: string | null;
  location?: string | null;
  years_coaching?: number | null;
  audience?: string | null;
  certifications?: string[];
  specialties?: string[];
  training_styles?: string[];
  social_links?: Record<string, string | null>;
  featured?: boolean;
  sort_order?: number;
}

export interface CohortClientsPagination {
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export interface CohortOverview {
  coach: Record<string, unknown> & { id: string; name?: string; brand_name?: string };
  creator?: LinkedCreatorProfile | null;
  clients: CohortClient[];
  clients_pagination?: CohortClientsPagination;
  pending_reviews: Record<string, unknown>[];
  leads: CohortLead[];
  upcoming_sessions: Record<string, unknown>[];
  stats: CohortStats;
  analytics?: CoachAnalytics;
  notifications?: CoachNotification[];
  notifications_unread?: number;
  launch_calendar?: LaunchCalendar | null;
}

export type LaunchCalendarTaskStatus = "upcoming" | "due_today" | "overdue" | "done";

export interface LaunchCalendarTask {
  id: string;
  date: string;
  title: string;
  summary: string;
  examples?: string | null;
  caption?: string | null;
  notes?: string | null;
  required: boolean;
  status: LaunchCalendarTaskStatus;
  completed_at?: string | null;
}

export interface LaunchCalendar {
  campaign: string;
  title: string;
  subtitle: string;
  tips: string[];
  tasks: LaunchCalendarTask[];
  completed_count: number;
  total_count: number;
  all_done: boolean;
  next_due?: {
    id: string;
    title: string;
    date: string;
    status: LaunchCalendarTaskStatus;
  } | null;
  today: string;
}

export interface ClientMobileProfile {
  profile: Record<string, unknown> & {
    id?: string;
    full_name?: string | null;
    username?: string | null;
    avatar_url?: string | null;
    instagram_handle?: string | null;
  };
  onboarding:
    | (Record<string, unknown> & {
        goals?: string[] | string | null;
        sex?: string | null;
        age?: number | null;
        experience_level?: string | null;
        training_split?: string | null;
        days_per_week?: number | null;
        weight_lbs?: number | null;
        height_inches?: number | null;
        custom_split_notes?: string | null;
        birth_date?: string | null;
        available_equipment?: string[] | null;
      })
    | null;
  body_weight: { weight_lbs?: number | null; recorded_at?: string | null }[];
  completed_workouts: Record<string, unknown>[];
  lifts: Record<string, unknown>[];
}

export interface CoachProgramSummary {
  id?: string;
  name?: string | null;
  program_type?: string | null;
  sessions_per_week?: number | null;
  time_per_session?: number | null;
  equipment?: string | null;
  nutrition_approach?: string | null;
  weeks?: Record<string, unknown>[] | null;
  [key: string]: unknown;
}

export interface ClientDeepDive {
  client: Record<string, unknown> & { id: string; name?: string; preferred_name?: string };
  cycles: Record<string, unknown>[];
  adherence: Record<string, unknown>[];
  checkins: Record<string, unknown>[];
  workouts: Record<string, unknown>[];
  /** Set-by-set workout logs (grouped by session_id client-side). */
  workout_logs?: Record<string, unknown>[];
  nutrition: Record<string, unknown>[];
  weight: { date: string; weight_lbs: number | null }[];
  measurements: Record<string, unknown>[];
  prs: Record<string, unknown>[];
  /** Client-logged cardio sessions (from daily check-in + manual logs). */
  cardio_logs?: Record<string, unknown>[];
  weekly_check_ins: Record<string, unknown>[];
  consents: Record<string, unknown>[];
  /** Habit definitions, recent completion logs, and streaks. */
  habits?: Record<string, unknown>[];
  habit_logs?: Record<string, unknown>[];
  habit_streaks?: Record<string, unknown>[];
  /** Latest coaching-specific onboarding brief submitted by the client. */
  intake?: ClientIntakeResponse | null;
  /** Current program (from the latest cycle) with its week-by-week structure. */
  program?: CoachProgramSummary | null;
  /** Linked FitFo app account data (goals, training history, weight, lifts). */
  mobile?: ClientMobileProfile | null;
  /** Progress photos the client shared (signed URLs for coach view). */
  progress_photos?: { url: string; angle?: string | null; taken_at?: string | null }[];
}

export interface ClientIntakeResponse {
  id?: string;
  goals?: string[] | string | null;
  primary_goal?: string | null;
  equipment?: string[] | string | null;
  time_per_session?: number | null;
  sessions_per_week?: number | null;
  experience_level?: string | null;
  injuries?: string | null;
  food_restrictions?: string[] | string | null;
  motivation?: string | null;
  /** Biological sex from coaching intake (used for BMR + Gender tile). */
  sex?: string | null;
  extra?: {
    goal_detail?: string | null;
    goal_timeframe?: string | null;
    nutrition_support?: string | null;
    training_days?: string[] | null;
    food_restrictions?: string | null;
    extra_notes?: string | null;
    days_per_week?: string | null;
    session_length?: string | null;
    pain_flags?: string[] | null;
    pain_notes?: string | null;
    avoid_exercises?: string[] | null;
    weak_points?: string[] | null;
    body_data?: { weight_lbs?: string | number | null; height_inches?: string | number | null; age?: string | number | null } | null;
    [key: string]: unknown;
  } | null;
  completed_at?: string | null;
}

export function fetchCoachProfile(): Promise<{
  coach: CoachProfile;
  creator: LinkedCreatorProfile | null;
}> {
  return request<{ coach: CoachProfile; creator: LinkedCreatorProfile | null }>(
    "/me",
    { auth: "coach" },
  );
}

export function updateCoachProfile(patch: CoachProfileUpdate): Promise<CoachProfile> {
  return request<{ coach: CoachProfile }>("/me", {
    auth: "coach",
    method: "PATCH",
    body: patch,
  }).then((r) => r.coach);
}

/** Upload the coach's avatar/PFP (multipart) and return the updated profile. */
export async function uploadCoachAvatar(file: File): Promise<CoachProfile> {
  const token = getCoachToken();
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(coachingRequestUrl("/me/avatar"), {
    method: "POST",
    credentials: "include",
    headers: token ? { "X-Coach-Token": token } : {},
    body: form,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      message = JSON.parse(text).detail || message;
    } catch {
      if (text) message = text;
    }
    throw new CoachingApiError(res.status, message);
  }
  const data = (await res.json()) as { coach: CoachProfile };
  return data.coach;
}

export type MarketingMealMacroItem = {
  name: string;
  brand?: string | null;
  amount?: number;
  unit?: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  confidence?: string;
  assumptions?: string[];
};

export type MarketingMealMacros = {
  meal_name: string;
  items: MarketingMealMacroItem[];
  total: { calories: number; protein: number; carbs: number; fat: number };
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  confidence?: string;
  tip?: string;
  source?: string;
};

/** Analyze a food photo for coach marketing macro overlays. */
export async function analyzeMarketingMealPhoto(
  file: File,
  opts?: { note?: string; notePhotos?: File[] },
): Promise<MarketingMealMacros> {
  const token = getCoachToken();
  const form = new FormData();
  form.append("photo", file);
  const note = opts?.note?.trim();
  if (note) form.append("note", note);
  for (const notePhoto of (opts?.notePhotos ?? []).slice(0, 4)) {
    if (notePhoto.type.startsWith("image/")) {
      form.append("note_photos", notePhoto);
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(coachingRequestUrl("/me/marketing/meal-macros"), {
      method: "POST",
      credentials: "include",
      headers: token ? { "X-Coach-Token": token } : {},
      body: form,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new CoachingApiError(504, "Analysis timed out. Try a smaller photo.");
    }
    throw err;
  }
  clearTimeout(timer);

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      message = JSON.parse(text).detail || message;
    } catch {
      if (text) message = text;
    }
    throw new CoachingApiError(res.status, message);
  }
  const data = (await res.json()) as { ok: boolean; result: MarketingMealMacros };
  return data.result;
}

export type MarketingBatchNotePhoto = {
  id: string;
  sort_index: number;
  photo_url: string;
  content_type?: string | null;
};

export type MarketingBatchSlide = {
  id: string;
  sort_index: number;
  meal_photo_url: string;
  meal_name: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  portions: Array<{ name?: string; amount?: string; unit?: string }>;
  items: MarketingMealMacroItem[];
};

export type MarketingBatch = {
  id: string;
  coach_id: string;
  status: string;
  note: string;
  show_portions: boolean;
  overlay_style: "sleek" | "stack" | "minimal";
  updated_at?: string;
  created_at?: string;
  note_photos: MarketingBatchNotePhoto[];
  slides: MarketingBatchSlide[];
};

async function marketingBatchRequest<T>(
  path: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const token = getCoachToken();
  const timeoutMs = init.timeoutMs ?? 60_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const { timeoutMs: _t, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(coachingRequestUrl(path), {
      credentials: "include",
      ...rest,
      headers: {
        ...(token ? { "X-Coach-Token": token } : {}),
        ...(rest.headers || {}),
      },
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new CoachingApiError(504, "Request timed out. Try again.");
    }
    throw err;
  }
  clearTimeout(timer);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      message = JSON.parse(text).detail || message;
    } catch {
      if (text) message = text;
    }
    throw new CoachingApiError(res.status, message);
  }
  return (await res.json()) as T;
}

/** Load the saved materials draft for this coach (null when none). */
export async function getMarketingBatch(): Promise<MarketingBatch | null> {
  const data = await marketingBatchRequest<{ ok: boolean; batch: MarketingBatch | null }>(
    "/me/marketing/batch",
  );
  return data.batch ?? null;
}

/** Replace the draft with meal photos + macros (+ optional note photos). */
export async function saveMarketingBatch(opts: {
  mealPhotos: File[];
  notePhotos?: File[];
  note?: string;
  showPortions?: boolean;
  overlayStyle?: "sleek" | "stack" | "minimal";
  slides: Array<{
    meal_name: string;
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    portions: Array<{ name: string; amount: string; unit: string }>;
    items?: MarketingMealMacroItem[];
  }>;
}): Promise<MarketingBatch> {
  const form = new FormData();
  form.append("slides_json", JSON.stringify(opts.slides));
  form.append("note", opts.note?.trim() || "");
  form.append("show_portions", opts.showPortions === false ? "false" : "true");
  form.append("overlay_style", opts.overlayStyle || "sleek");
  for (const file of opts.mealPhotos.slice(0, 6)) {
    form.append("meal_photos", file);
  }
  for (const file of (opts.notePhotos ?? []).slice(0, 4)) {
    form.append("note_photos", file);
  }
  const data = await marketingBatchRequest<{ ok: boolean; batch: MarketingBatch }>(
    "/me/marketing/batch",
    { method: "POST", body: form, timeoutMs: 180_000 },
  );
  return data.batch;
}

/** Update shared draft prefs. */
export async function patchMarketingBatch(prefs: {
  note?: string;
  show_portions?: boolean;
  overlay_style?: "sleek" | "stack" | "minimal";
}): Promise<MarketingBatch> {
  const data = await marketingBatchRequest<{ ok: boolean; batch: MarketingBatch }>(
    "/me/marketing/batch",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(prefs),
    },
  );
  return data.batch;
}

/** Persist edits for one slide. */
export async function patchMarketingSlide(
  slideId: string,
  patch: {
    meal_name?: string;
    calories?: number;
    protein_g?: number;
    carbs_g?: number;
    fat_g?: number;
    portions?: Array<{ name: string; amount: string; unit: string }>;
    items?: MarketingMealMacroItem[];
  },
): Promise<MarketingBatch> {
  const data = await marketingBatchRequest<{ ok: boolean; batch: MarketingBatch }>(
    `/me/marketing/batch/slides/${encodeURIComponent(slideId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  return data.batch;
}

/** Replace note photos on the current draft. */
export async function putMarketingNotePhotos(notePhotos: File[]): Promise<MarketingBatch> {
  const form = new FormData();
  for (const file of notePhotos.slice(0, 4)) {
    form.append("note_photos", file);
  }
  const data = await marketingBatchRequest<{ ok: boolean; batch: MarketingBatch }>(
    "/me/marketing/batch/note-photos",
    { method: "PUT", body: form, timeoutMs: 120_000 },
  );
  return data.batch;
}

/** Clear the active materials draft. */
export async function deleteMarketingBatch(): Promise<void> {
  await marketingBatchRequest<{ ok: boolean }>("/me/marketing/batch", { method: "DELETE" });
}

/** Upload a sales/VSL video for the coach's public page. */
export async function uploadCoachVsl(
  file: File,
  opts?: { onProgress?: (pct: number) => void },
): Promise<{ vsl_video_url: string; coach_public_profile: CoachPublicProfileData }> {
  const token = getCoachToken();
  if (!token) {
    throw new CoachingApiError(401, "Sign in again to upload your sales video.");
  }
  // Bypass the Next.js gateway — Vercel rejects bodies over ~4.5 MB.
  const url = coachingBinaryUploadUrl("/me/vsl");
  const form = new FormData();
  form.append("file", file);

  if (!opts?.onProgress) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "X-Coach-Token": token },
      body: form,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      let message = `HTTP ${res.status}`;
      try {
        message = JSON.parse(text).detail || message;
      } catch {
        if (text) message = text;
      }
      throw new CoachingApiError(res.status, message);
    }
    return (await res.json()) as {
      vsl_video_url: string;
      coach_public_profile: CoachPublicProfileData;
    };
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("X-Coach-Token", token);
    xhr.timeout = 10 * 60 * 1000; // 100 MB on a slow link
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      opts.onProgress?.(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    };
    xhr.onload = () => {
      const text = xhr.responseText || "";
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(
            JSON.parse(text) as {
              vsl_video_url: string;
              coach_public_profile: CoachPublicProfileData;
            },
          );
        } catch {
          reject(new CoachingApiError(xhr.status, "Invalid upload response."));
        }
        return;
      }
      let message = `HTTP ${xhr.status}`;
      try {
        message = JSON.parse(text).detail || message;
      } catch {
        if (text) message = text;
      }
      reject(new CoachingApiError(xhr.status, message));
    };
    xhr.ontimeout = () =>
      reject(new CoachingApiError(0, "Upload timed out. Try a shorter clip or a faster connection."));
    xhr.onerror = () => reject(new CoachingApiError(0, "Upload failed. Check your connection."));
    xhr.send(form);
  });
}

/** Remove the sales/VSL video from the coach's public page. */
export async function clearCoachVsl(): Promise<{
  vsl_video_url: null;
  coach_public_profile: CoachPublicProfileData;
}> {
  return request<{
    vsl_video_url: null;
    coach_public_profile: CoachPublicProfileData;
  }>("/me/vsl", {
    auth: "coach",
    method: "DELETE",
  });
}

export function updateCoachPassword(password: string): Promise<void> {
  return request<{ ok: boolean }>("/me/password", {
    auth: "coach",
    method: "POST",
    body: { password },
  }).then(() => undefined);
}

/** Coach dashboard hydrator (passcode-gated). */
export function fetchCohort(params?: {
  q?: string;
  limit?: number;
  offset?: number;
  with_leads?: boolean;
  /** Skip roster rollups — Growth lead table + launch stats only. */
  leads_only?: boolean;
}): Promise<CohortOverview> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set("q", params.q);
  if (params?.limit != null && params.limit > 0) qs.set("limit", String(params.limit));
  if (params?.offset != null && params.offset > 0) qs.set("offset", String(params.offset));
  if (params?.with_leads === false) qs.set("with_leads", "false");
  if (params?.leads_only) qs.set("leads_only", "true");
  const suffix = qs.toString() ? `?${qs}` : "";
  // Lead merge (esp. JN) needs more than the 15s default; roster pages stay shorter.
  const timeoutMs =
    params?.leads_only || params?.with_leads !== false ? 90_000 : 30_000;
  return request<CohortOverview>(`/me-cohort${suffix}`, { auth: "coach", timeoutMs });
}

/** Catch up join-nurture draft generation for recent clients (never auto-sends). */
export function sendAutoWelcome(): Promise<{ sent: number; client_ids: string[]; queued?: number }> {
  return request<{ sent: number; client_ids: string[]; queued?: number }>("/me/auto-welcome", {
    auth: "coach",
    method: "POST",
  });
}

/** Queue initial program drafts for clients missing plans (coach review queue). */
export function backfillMissingClientPlans(): Promise<{
  queued: number;
  processed?: number;
  job_ids?: string[];
}> {
  return request<{ queued: number; processed?: number; job_ids?: string[] }>(
    "/me/backfill-missing-plans",
    { auth: "coach", method: "POST", timeoutMs: 120_000 },
  );
}

export interface NurtureDraft {
  id: string;
  coach_id: string;
  client_id: string;
  kind: string;
  kind_label?: string | null;
  sequence_index: number;
  body: string;
  status: "pending" | "sent" | "dismissed" | string;
  focus?: string[];
  generated_at?: string | null;
  sent_at?: string | null;
  client_name?: string | null;
}

/** Pending personalized join messages waiting for coach approve/send. */
export function listNurtureDrafts(): Promise<{ drafts: NurtureDraft[] }> {
  return request<{ drafts: NurtureDraft[] }>("/me/nurture-drafts", { auth: "coach" });
}

export function sendNurtureDraft(
  draftId: string,
  body?: string,
): Promise<{ draft: NurtureDraft }> {
  return request<{ draft: NurtureDraft }>(
    `/nurture-drafts/${encodeURIComponent(draftId)}/send`,
    {
      auth: "coach",
      method: "POST",
      body: JSON.stringify(body != null ? { body } : {}),
    },
  );
}

export function dismissNurtureDraft(draftId: string): Promise<{ draft: NurtureDraft }> {
  return request<{ draft: NurtureDraft }>(
    `/nurture-drafts/${encodeURIComponent(draftId)}/dismiss`,
    { auth: "coach", method: "POST" },
  );
}

export function regenerateNurtureDrafts(
  clientId: string,
): Promise<{ drafts: NurtureDraft[] }> {
  return request<{ drafts: NurtureDraft[] }>(
    `/clients/${encodeURIComponent(clientId)}/nurture-drafts/regenerate`,
    { auth: "coach", method: "POST" },
  );
}

export async function completeLaunchCalendarTask(taskId: string): Promise<LaunchCalendar> {
  const res = await request<{ launch_calendar: LaunchCalendar }>(
    `/me/launch-calendar/${encodeURIComponent(taskId)}/complete`,
    { auth: "coach", method: "POST" },
  );
  return res.launch_calendar;
}

export async function uncompleteLaunchCalendarTask(taskId: string): Promise<LaunchCalendar> {
  const res = await request<{ launch_calendar: LaunchCalendar }>(
    `/me/launch-calendar/${encodeURIComponent(taskId)}/complete`,
    { auth: "coach", method: "DELETE" },
  );
  return res.launch_calendar;
}

export interface CoachLiveSession {
  id: string;
  coach_id: string;
  title: string | null;
  description?: string | null;
  status: "scheduled" | "live" | "ended" | "cancelled" | "replay" | string;
  provider?: "agora" | "livekit" | string | null;
  provider_channel_id?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  scheduled_start_at?: string | null;
  scheduled_end_at?: string | null;
  join_url?: string | null;
  replay_url?: string | null;
  recording_url?: string | null;
  is_public?: boolean | null;
  transcript_status?:
    | "none"
    | "queued"
    | "transcribing"
    | "cleaning"
    | "ready"
    | "failed"
    | string
    | null;
  transcript_raw?: string | null;
  transcript_clean?: string | null;
  transcript_summary?: string | null;
  transcript_key_points?: string[] | null;
  transcript_action_items?: string[] | null;
  transcript_error?: string | null;
  transcript_processed_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export type CoachLiveCallNotes = CoachLiveSession;

export interface CoachLiveJoin {
  session_id: string;
  provider: "agora" | "livekit" | string;
  app_id: string;
  channel: string;
  token: string;
  uid: number;
  role: "host" | "audience";
  status: string;
  title?: string | null;
  token_expires_at?: string | null;
}

export interface CoachLiveChatMessage {
  id: string;
  session_id: string;
  user_id: string | null;
  coach_id?: string | null;
  sender_role: "coach" | "audience" | "admin" | string;
  display_name: string | null;
  message: string;
  message_type: "message" | "reaction" | string;
  created_at: string;
}

export function fetchCoachLiveSessions(): Promise<{ sessions: CoachLiveSession[] }> {
  return request<{ sessions: CoachLiveSession[] }>("/live-sessions", { auth: "coach" });
}

export function fetchCurrentCoachLive(): Promise<CoachLiveSession | { status: "none" }> {
  return request<CoachLiveSession | { status: "none" }>("/live/current", { auth: "coach" });
}

/** Announce an upcoming call. `is_public` = whole FitFo app; otherwise community. */
export function createCoachLiveSession(input: {
  title: string;
  description?: string;
  scheduled_start_at: string;
  scheduled_end_at?: string;
  is_public?: boolean;
}): Promise<CoachLiveSession> {
  return request<CoachLiveSession>("/live-sessions", {
    auth: "coach",
    method: "POST",
    body: {
      title: input.title,
      description: input.description,
      scheduled_start_at: input.scheduled_start_at,
      scheduled_end_at: input.scheduled_end_at,
      is_public: Boolean(input.is_public),
      status: "scheduled",
    },
  });
}

export function updateCoachLiveSession(
  sessionId: string,
  patch: {
    title?: string;
    description?: string;
    replay_url?: string;
    recording_url?: string;
    join_url?: string;
    status?: string;
    scheduled_start_at?: string;
    scheduled_end_at?: string;
    is_public?: boolean;
  },
): Promise<CoachLiveSession> {
  return request<CoachLiveSession>(`/live-sessions/${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    auth: "coach",
    body: patch,
  });
}

/** Re-send the “Call tonight” push for a scheduled session. */
export function reannounceCoachLiveSession(
  sessionId: string,
): Promise<{
  ok: boolean;
  session_id: string;
  recipients?: number;
  tokens?: number;
  is_public?: boolean;
}> {
  return request<{
    ok: boolean;
    session_id: string;
    recipients?: number;
    tokens?: number;
    is_public?: boolean;
  }>(`/live-sessions/${encodeURIComponent(sessionId)}/reannounce`, {
    auth: "coach",
    method: "POST",
  });
}

export function startCoachLive(title?: string, isPublic = false): Promise<CoachLiveJoin> {
  return request<CoachLiveJoin>("/live/start", {
    auth: "coach",
    method: "POST",
    body: { title, is_public: isPublic },
  });
}

export function joinCoachLiveAsHost(sessionId: string): Promise<CoachLiveJoin> {
  return request<CoachLiveJoin>(`/live-sessions/${encodeURIComponent(sessionId)}/join`, {
    auth: "coach",
    method: "POST",
  });
}

export function endCoachLive(sessionId: string): Promise<CoachLiveSession> {
  return request<CoachLiveSession>(`/live-sessions/${encodeURIComponent(sessionId)}/end`, {
    auth: "coach",
    method: "POST",
  });
}

export function fetchCoachLiveCallNotes(
  limit = 30,
): Promise<{ sessions: CoachLiveCallNotes[] }> {
  return request<{ sessions: CoachLiveCallNotes[] }>(
    `/live-call-notes?limit=${encodeURIComponent(String(limit))}`,
    { auth: "coach" },
  );
}

export function fetchCoachLiveSessionNotes(
  sessionId: string,
): Promise<CoachLiveCallNotes> {
  return request<CoachLiveCallNotes>(
    `/live-sessions/${encodeURIComponent(sessionId)}/notes`,
    { auth: "coach" },
  );
}

/**
 * POST a binary FormData body straight to the FastAPI host (not the Next.js
 * gateway). Vercel serverless rejects bodies over ~4.5 MB, which is why live
 * notes audio / video-library uploads were failing after a call ends.
 */
function uploadCoachBinaryDirect<T>(
  path: string,
  form: FormData,
  { timeoutMs }: { timeoutMs: number },
): Promise<T> {
  const token = getCoachToken();
  if (!token) {
    return Promise.reject(
      new CoachingApiError(401, "Sign in again to upload this recording."),
    );
  }
  const url = coachingBinaryUploadUrl(path);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("X-Coach-Token", token);
    xhr.timeout = timeoutMs;
    xhr.onload = () => {
      const text = xhr.responseText || "";
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(text) as T);
        } catch {
          reject(new CoachingApiError(xhr.status, "Invalid upload response."));
        }
        return;
      }
      let message = `HTTP ${xhr.status}`;
      try {
        const detail = extractApiErrorDetail(JSON.parse(text) as unknown);
        if (detail) message = detail;
      } catch {
        if (text) message = text;
      }
      reject(new CoachingApiError(xhr.status, String(message)));
    };
    xhr.ontimeout = () =>
      reject(
        new CoachingApiError(
          0,
          "Upload timed out. Try again on a faster connection.",
        ),
      );
    xhr.onerror = () =>
      reject(new CoachingApiError(0, "Upload failed. Check your connection."));
    xhr.send(form);
  });
}

/** Upload coach-side live audio; server queues Whisper + LLM cleanup. */
export async function uploadCoachLiveRecording(
  sessionId: string,
  blob: Blob,
  filename = "live-recording.webm",
): Promise<{ session_id: string; recording_url: string; transcript_status: string }> {
  const form = new FormData();
  form.append("file", blob, filename);
  return uploadCoachBinaryDirect(
    `/live-sessions/${encodeURIComponent(sessionId)}/recording`,
    form,
    // Notes audio is capped at 25 MB server-side; give slow links room.
    { timeoutMs: 5 * 60 * 1000 },
  );
}

/** Upload the live-stream video for the member Video library (replay_url). */
export async function uploadCoachLiveReplay(
  sessionId: string,
  blob: Blob,
  filename = "live-replay.webm",
): Promise<{ session_id: string; replay_url: string }> {
  const form = new FormData();
  form.append("file", blob, filename);
  return uploadCoachBinaryDirect(
    `/live-sessions/${encodeURIComponent(sessionId)}/replay`,
    form,
    // Replays can be up to 200 MB — long timeout for mobile hotspots.
    { timeoutMs: 15 * 60 * 1000 },
  );
}

export function processCoachLiveNotes(
  sessionId: string,
): Promise<{ session_id: string; transcript_status: string }> {
  return request<{ session_id: string; transcript_status: string }>(
    `/live-sessions/${encodeURIComponent(sessionId)}/process-notes`,
    { auth: "coach", method: "POST" },
  );
}

export interface CoachLiveAttendee {
  id?: string;
  role: "host" | "audience" | string;
  user_id?: string | null;
  guest_id?: string | null;
  display_name: string;
  joined_at?: string | null;
  left_at?: string | null;
  watching?: boolean;
  duration_seconds?: number | null;
}

export interface CoachLiveAttendeesPayload {
  session_id: string;
  status: string;
  audience_count: number;
  watching_now: number;
  attendees: CoachLiveAttendee[];
}

export function fetchCoachLiveAttendees(
  sessionId: string,
): Promise<CoachLiveAttendeesPayload> {
  return request<CoachLiveAttendeesPayload>(
    `/live-sessions/${encodeURIComponent(sessionId)}/attendees`,
    { auth: "coach" },
  );
}

export function fetchCoachLiveStats(sessionId: string): Promise<{
  session_id: string;
  status: string;
  audience_count: number;
  watching_now?: number;
}> {
  return request(`/live-sessions/${encodeURIComponent(sessionId)}/stats`, {
    auth: "coach",
  });
}

// ─── Private 1:1 calls ───────────────────────────────────────────────────

export type PrivateCallStatus =
  | "none"
  | "ringing"
  | "active"
  | "ended"
  | "declined"
  | "missed"
  | "canceled";

export type PrivateCallMediaMode = "video" | "audio";

export interface PrivateCallJoin {
  call_id: string;
  provider: string;
  app_id: string;
  channel: string;
  token: string;
  uid: number;
  role: string;
  status: string;
  media_mode: PrivateCallMediaMode | string;
  token_expires_at?: string | null;
  coach_id?: string;
  client_id?: string;
  client_profile_id?: string;
}

export interface PrivateCall {
  id: string;
  coach_id: string;
  client_id: string;
  client_profile_id: string;
  status: PrivateCallStatus | string;
  media_mode: PrivateCallMediaMode | string;
  ringing_started_at?: string | null;
  answered_at?: string | null;
  ended_at?: string | null;
  ended_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  join?: PrivateCallJoin | null;
}

export function startPrivateCall(
  clientId: string,
  mediaMode: PrivateCallMediaMode = "video",
): Promise<PrivateCall> {
  return request<PrivateCall>("/private-calls", {
    auth: "coach",
    method: "POST",
    body: { client_id: clientId, media_mode: mediaMode },
  });
}

export function getCoachPrivateCall(callId: string): Promise<PrivateCall> {
  return request<PrivateCall>(`/private-calls/${encodeURIComponent(callId)}`, {
    auth: "coach",
  });
}

export function getCoachActivePrivateCall(): Promise<PrivateCall> {
  return request<PrivateCall>("/private-calls/active", { auth: "coach" });
}

export function cancelPrivateCall(callId: string): Promise<PrivateCall> {
  return request<PrivateCall>(`/private-calls/${encodeURIComponent(callId)}/cancel`, {
    auth: "coach",
    method: "POST",
  });
}

export function endCoachPrivateCall(callId: string): Promise<PrivateCall> {
  return request<PrivateCall>(`/private-calls/${encodeURIComponent(callId)}/end`, {
    auth: "coach",
    method: "POST",
  });
}

export function joinCoachPrivateCall(callId: string): Promise<PrivateCall> {
  return request<PrivateCall>(`/private-calls/${encodeURIComponent(callId)}/join`, {
    auth: "coach",
    method: "POST",
  });
}

// ─── Scheduled 1:1 calls (the appointment, not the live call) ───────────────

export type ScheduledCallStatus =
  | "pending"
  | "confirmed"
  | "declined"
  | "cancelled"
  | "completed";

export interface ScheduledCall {
  id: string;
  coach_id: string;
  client_id: string;
  client_profile_id: string;
  /** Only present on coach-facing reads. */
  client_name?: string | null;
  title: string;
  note?: string | null;
  scheduled_start_at: string;
  duration_minutes: number;
  requires_approval: boolean;
  status: ScheduledCallStatus | string;
  media_mode: PrivateCallMediaMode | string;
  responded_at?: string | null;
  decline_reason?: string | null;
  private_call_id?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: string | null;
  created_by?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  /** True when the appointment is close enough in time to actually ring. */
  can_start: boolean;
}

export interface ScheduleCallInput {
  client_id: string;
  scheduled_start_at: string;
  duration_minutes?: number;
  title?: string | null;
  note?: string | null;
  requires_approval?: boolean;
  media_mode?: PrivateCallMediaMode;
}

export function fetchScheduledCalls(params?: {
  start?: string;
  end?: string;
  status?: string;
}): Promise<{ calls: ScheduledCall[] }> {
  const query = new URLSearchParams();
  if (params?.start) query.set("start", params.start);
  if (params?.end) query.set("end", params.end);
  if (params?.status) query.set("status", params.status);
  const qs = query.toString();
  return request<{ calls: ScheduledCall[] }>(
    `/scheduled-calls${qs ? `?${qs}` : ""}`,
    { auth: "coach" },
  );
}

export function scheduleCall(input: ScheduleCallInput): Promise<ScheduledCall> {
  return request<ScheduledCall>("/scheduled-calls", {
    auth: "coach",
    method: "POST",
    body: input,
  });
}

export function updateScheduledCall(
  callId: string,
  patch: Partial<Omit<ScheduleCallInput, "client_id">>,
): Promise<ScheduledCall> {
  return request<ScheduledCall>(`/scheduled-calls/${encodeURIComponent(callId)}`, {
    auth: "coach",
    method: "PATCH",
    body: patch,
  });
}

export function cancelScheduledCall(
  callId: string,
  reason?: string,
): Promise<ScheduledCall> {
  return request<ScheduledCall>(
    `/scheduled-calls/${encodeURIComponent(callId)}/cancel`,
    { auth: "coach", method: "POST", body: { reason: reason ?? null } },
  );
}

/** Ring the client for this appointment. Returns the live private call too. */
export function startScheduledCall(
  callId: string,
): Promise<ScheduledCall & { call: PrivateCall }> {
  return request<ScheduledCall & { call: PrivateCall }>(
    `/scheduled-calls/${encodeURIComponent(callId)}/start`,
    { auth: "coach", method: "POST" },
  );
}

export function completeScheduledCall(callId: string): Promise<ScheduledCall> {
  return request<ScheduledCall>(
    `/scheduled-calls/${encodeURIComponent(callId)}/complete`,
    { auth: "coach", method: "POST" },
  );
}

export function fetchCoachLiveChat(sessionId: string): Promise<{ messages: CoachLiveChatMessage[] }> {
  return request<{ messages: CoachLiveChatMessage[] }>(
    `/live-sessions/${encodeURIComponent(sessionId)}/chat`,
    { auth: "coach" },
  );
}

export function sendCoachLiveChat(
  sessionId: string,
  message: string,
  messageType: "message" | "reaction" = "message",
): Promise<CoachLiveChatMessage> {
  return request<CoachLiveChatMessage>(`/live-sessions/${encodeURIComponent(sessionId)}/chat`, {
    auth: "coach",
    method: "POST",
    body: { message, message_type: messageType },
  });
}

export function deleteCoachLiveChat(sessionId: string, messageId: string): Promise<CoachLiveChatMessage> {
  return request<CoachLiveChatMessage>(
    `/live-sessions/${encodeURIComponent(sessionId)}/chat/${encodeURIComponent(messageId)}`,
    { auth: "coach", method: "DELETE" },
  );
}

export type CoachLiveMuteDuration = "1h" | "24h" | "7d" | "forever";

export interface CoachLiveChatMute {
  coach_id: string;
  user_id: string;
  muted_until: string | null;
}

export function fetchCoachLiveChatMutes(sessionId: string): Promise<{ mutes: CoachLiveChatMute[] }> {
  return request<{ mutes: CoachLiveChatMute[] }>(
    `/live-sessions/${encodeURIComponent(sessionId)}/mutes`,
    { auth: "coach" },
  );
}

export function muteCoachLiveChatParticipant(
  sessionId: string,
  userId: string,
  duration: CoachLiveMuteDuration,
): Promise<CoachLiveChatMute> {
  return request<CoachLiveChatMute>(`/live-sessions/${encodeURIComponent(sessionId)}/mutes`, {
    auth: "coach",
    method: "PUT",
    body: { user_id: userId, duration },
  });
}

export function unmuteCoachLiveChatParticipant(
  sessionId: string,
  userId: string,
): Promise<CoachLiveChatMute> {
  return request<CoachLiveChatMute>(
    `/live-sessions/${encodeURIComponent(sessionId)}/mutes/${encodeURIComponent(userId)}`,
    { auth: "coach", method: "DELETE" },
  );
}

/** Single-client deep dive (passcode-gated). */
export function fetchClientDeepDive(clientId: string): Promise<ClientDeepDive> {
  return request<ClientDeepDive>(`/me-cohort?client_id=${encodeURIComponent(clientId)}`, {
    auth: "coach",
  });
}

/** Coach completes a weekly check-in review and sends it to the client. */
export function submitCheckinReview(
  checkinId: string,
  input: {
    coachFeedback: string;
    coachAdjustments?: Record<string, unknown>;
  },
): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>(
    `/checkins/${encodeURIComponent(checkinId)}/review`,
    {
      auth: "coach",
      method: "POST",
      body: JSON.stringify({
        coach_feedback: input.coachFeedback,
        coach_adjustments: input.coachAdjustments ?? {},
      }),
    },
  );
}

// ─── Client diet / nutrition targets (coach-facing) ─────────────────────────

/** Cut = maintenance−500, maintain = maintenance, bulk = maintenance+500. */
export type DietGoalTier = "cut" | "maintain" | "bulk";

/** Where the current targets came from: the computed default or a hand override. */
export type DietSource = "auto" | "manual" | "coach";

export interface ClientDietTargets {
  calories: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  water_oz: number | null;
  steps: number | null;
  meals_per_day: number | null;
}

export interface ClientDietConstraints {
  allergies: string[];
  allergy_notes: string | null;
  dietary_restrictions: string[];
  diet_notes: string | null;
  foods_avoid: string | null;
  medical_conditions: string[];
  medical_notes: string | null;
  supplements: string[];
  supplement_notes: string | null;
  sex: string | null;
  age: number | null;
  height_in: number | null;
  weight_lbs: number | null;
  primary_goal: string | null;
}

export interface ClientDiet {
  client_id: string;
  targets: ClientDietTargets;
  goal_tier: DietGoalTier;
  maintenance_calories: number | null;
  bmr: number | null;
  cut_calories: number | null;
  bulk_calories: number | null;
  source: DietSource;
  constraints: ClientDietConstraints;
}

/** Patch body — send just `goal_tier` to recompute the split, or explicit macros to override. */
export interface ClientDietPatch {
  goal_tier?: DietGoalTier;
  calories?: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
}

/** The client's computed diet (targets, tier anchors, and intake constraints). */
export function fetchClientDiet(clientId: string): Promise<ClientDiet> {
  return request<ClientDiet>(`/clients/${encodeURIComponent(clientId)}/nutrition`, {
    auth: "coach",
  });
}

/**
 * Adjust the client's diet. Sending `goal_tier` recomputes the macro split at
 * that tier; sending explicit macro numbers overrides them. Returns the fresh diet.
 */
export function updateClientDiet(
  clientId: string,
  patch: ClientDietPatch,
): Promise<ClientDiet> {
  return request<ClientDiet>(`/clients/${encodeURIComponent(clientId)}/nutrition`, {
    auth: "coach",
    method: "PATCH",
    body: patch,
  });
}

export function fetchClientNutritionPlan(clientId: string): Promise<{ plan: ClientNutritionPlan }> {
  return request<{ plan: ClientNutritionPlan }>(
    `/clients/${encodeURIComponent(clientId)}/nutrition/plan`,
    { auth: "coach" },
  );
}

export function generateClientNutritionPlan(
  clientId: string,
): Promise<{ plan: ClientNutritionPlan }> {
  return request<{ plan: ClientNutritionPlan }>(
    `/clients/${encodeURIComponent(clientId)}/nutrition/generate-plan`,
    { auth: "coach", method: "POST" },
  );
}

export function generateClientProgramFromIntake(clientId: string): Promise<{
  job_id: string;
  status: string;
  review: PlanReviewDetail;
}> {
  return request<{ job_id: string; status: string; review: PlanReviewDetail }>(
    `/clients/${encodeURIComponent(clientId)}/program/generate-from-intake`,
    { auth: "coach", method: "POST" },
  );
}

export interface NutritionAiEditInput {
  instruction: string;
  chat_history?: Array<{ role: string; content: string }>;
  nutrition_plan?: Record<string, unknown> | null;
  nutrition_skeleton?: ClientNutritionPlan["nutrition_skeleton"];
  nutrition_notes?: string;
  /** @deprecated use nutrition_notes */
  nutrition_markdown?: string;
}

export interface NutritionAiEditPreview {
  assistant_message: string;
  summary: string;
  nutrition_plan: Record<string, unknown>;
  nutrition_skeleton: ClientNutritionPlan["nutrition_skeleton"];
  nutrition_notes: string;
  warnings: string[];
  model?: string | null;
  fingerprint: string;
  meal_plan_dirty: boolean;
  /** @deprecated legacy markdown preview shape */
  proposed_markdown?: string;
  proposed_plan?: Record<string, unknown> | null;
}

export function previewNutritionAiEdit(
  clientId: string,
  input: NutritionAiEditInput,
): Promise<NutritionAiEditPreview> {
  return request<NutritionAiEditPreview>(
    `/clients/${encodeURIComponent(clientId)}/nutrition/ai-edit/preview`,
    {
      auth: "coach",
      method: "POST",
      body: {
        client_id: clientId,
        instruction: input.instruction,
        chat_history: input.chat_history,
        nutrition_plan: input.nutrition_plan,
        nutrition_skeleton: input.nutrition_skeleton,
        nutrition_notes: input.nutrition_notes ?? input.nutrition_markdown,
        nutrition_markdown: input.nutrition_markdown,
      },
      timeoutMs: AI_REQUEST_TIMEOUT_MS,
    },
  );
}

export function applyClientNutritionAiEdit(
  clientId: string,
  body: {
    nutrition_plan: Record<string, unknown>;
    nutrition_skeleton: NonNullable<ClientNutritionPlan["nutrition_skeleton"]>;
    nutrition_notes: string;
  },
): Promise<{ plan: ClientNutritionPlan }> {
  return request<{ plan: ClientNutritionPlan }>(
    `/clients/${encodeURIComponent(clientId)}/nutrition/ai-edit/apply`,
    { auth: "coach", method: "POST", body },
  );
}

export function updateClientNutritionPlan(
  clientId: string,
  patch: ClientNutritionPlanPatch,
): Promise<{ plan: ClientNutritionPlan }> {
  return request<{ plan: ClientNutritionPlan }>(
    `/clients/${encodeURIComponent(clientId)}/nutrition/plan`,
    { auth: "coach", method: "PATCH", body: patch },
  );
}

export function generateClientMealPlan(clientId: string): Promise<{
  status: string;
  mode?: string;
  job_id?: string;
  reason?: string;
  days?: number;
  meal_plan?: ClientNutritionPlan["meal_plan"];
  meal_plan_fingerprint?: string;
  nutrition_skeleton?: ClientNutritionPlan["nutrition_skeleton"];
  plan?: ClientNutritionPlan;
}> {
  return request(
    `/clients/${encodeURIComponent(clientId)}/nutrition/generate-meal-plan`,
    {
      auth: "coach",
      method: "POST",
      timeoutMs: AI_REQUEST_TIMEOUT_MS,
    },
  );
}

export function rerollClientMeal(
  clientId: string,
  body: { day: string; meal_id?: string; slot?: string },
): Promise<{
  status: string;
  meal?: CoachNutritionMeal;
  meal_plan?: CoachNutritionMealPlan;
  meal_plan_fingerprint?: string;
  plan?: ClientNutritionPlan;
}> {
  return request(
    `/clients/${encodeURIComponent(clientId)}/nutrition/reroll-meal`,
    { auth: "coach", method: "POST", body, timeoutMs: AI_REQUEST_TIMEOUT_MS },
  );
}

export function sendClientNutritionPlan(clientId: string): Promise<{ ok: boolean; plan: ClientNutritionPlan }> {
  return request<{ ok: boolean; plan: ClientNutritionPlan }>(
    `/clients/${encodeURIComponent(clientId)}/nutrition/send-plan`,
    { auth: "coach", method: "POST" },
  );
}

// ─── Link a client to a FitFo app account ───────────────────────────────

export interface ProfileSearchResult {
  id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
}

export function searchFitfoProfiles(q: string): Promise<{ results: ProfileSearchResult[] }> {
  return request<{ results: ProfileSearchResult[] }>(
    `/profiles/search?q=${encodeURIComponent(q)}`,
    { auth: "coach" },
  );
}

export function createCoachClient(body: {
  username?: string;
  profile_id?: string;
}): Promise<{ id: string; profile_id: string; linked_username: string | null }> {
  return request<{ id: string; profile_id: string; linked_username: string | null }>(
    `/clients`,
    { auth: "coach", method: "POST", body },
  );
}

export function linkClientProfile(
  clientId: string,
  body: { username?: string; profile_id?: string },
): Promise<{ id: string; profile_id: string; linked_username: string | null }> {
  return request(`/clients/${encodeURIComponent(clientId)}/link`, {
    auth: "coach",
    method: "POST",
    body,
  });
}

export async function unlinkClientProfile(clientId: string): Promise<void> {
  const token = getCoachToken();
  const res = await fetch(`${COACHING_API_BASE}/clients/${encodeURIComponent(clientId)}/link`, {
    method: "DELETE",
    credentials: "include",
    headers: token ? { "X-Coach-Token": token } : {},
  });
  if (!res.ok) throw new CoachingApiError(res.status, "Failed to unlink");
}

export interface ClientProfilePatch {
  name?: string;
  preferred_name?: string | null;
  email?: string | null;
  phone?: string | null;
  status?: string | null;
  tier?: string | null;
  goal_statement?: string | null;
  instagram_handle?: string | null;
  timezone?: string | null;
  check_in_interval_days?: number;
}

/** Patch coach-editable client identity + coaching settings. */
export function updateClientSettings(
  clientId: string,
  patch: ClientProfilePatch,
): Promise<{ client: Record<string, unknown> }> {
  return request(`/clients/${encodeURIComponent(clientId)}`, {
    auth: "coach",
    method: "PATCH",
    body: patch,
  });
}

export type ClientDailyCheckinUpsert = {
  date?: string;
  workout_completed?: string | null;
  nutrition_on_plan?: string | null;
  weight?: number | null;
  daily_steps?: number | null;
  cardio_minutes?: number | null;
  cardio_modality?: string | null;
  notes?: string | null;
};

/** Create or edit the client's one daily check-in for a date (default today). */
export function upsertClientDailyCheckin(
  clientId: string,
  body: ClientDailyCheckinUpsert,
): Promise<{ checkin: Record<string, unknown> }> {
  return request(`/clients/${encodeURIComponent(clientId)}/daily-checkin`, {
    auth: "coach",
    method: "PUT",
    body,
  });
}

// ─── Programs (assignment + editing) ────────────────────────────────────

export interface ProgramExercise {
  name: string;
  sets?: string;
  reps?: string;
  notes?: string;
  /** Coach-only warning attached to a generated exercise; never sent to clients. */
  coach_review_warning?: string;
  /** Links to a row in the shared app exercise catalog (`/exercises`). */
  exercise_id?: string;
  /** Cached demo poster URL so clients can show a thumbnail without re-resolving. */
  poster_url?: string;
}

export type SwimBlockKind =
  | "warmup"
  | "drill"
  | "main"
  | "pull"
  | "kick"
  | "swim"
  | "cooldown"
  | "strength"
  | "test";

export interface SwimBlock {
  kind: SwimBlockKind | string;
  label: string;
  text: string;
  distance?: number;
  rationale?: string;
}

export interface SwimSession {
  version?: number;
  unit?: "yd" | "m" | string;
  pool_length?: number;
  environment?: "pool" | "open_water" | string;
  total_distance?: number;
  estimated_minutes?: number;
  target_rpe?: number;
  blocks: SwimBlock[];
  rationale?: string;
}

export interface ProgramWorkout {
  day?: number;
  name: string;
  /** Coach's custom note for the whole workout, shown in-app before it starts. */
  note?: string;
  /** Vertical discriminator on the workout itself. Swim sessions use "swim". */
  kind?: "swim" | string;
  exercises: ProgramExercise[];
  /** Swim session payload. Present when kind is swim; exercises stay empty. */
  swim?: SwimSession;
}

/** Prescribed cardio session for a program week (Mon=0 … Sun=6). */
export interface ProgramCardioSession {
  id: string;
  weekday: number;
  modality: string;
  duration_min: number;
  notes?: string;
}

export interface ProgramCardioTarget {
  mode: "weekly_target";
  total_minutes: number;
  recommended_modality?: string;
  recommended_session_minutes?: number;
  min_session_minutes?: number;
  max_session_minutes?: number;
  allow_client_modality?: boolean;
  notes?: string;
}

export interface ProgramWeek {
  week?: number;
  label?: string;
  status?: string;
  workouts: ProgramWorkout[];
  cardio?: ProgramCardioSession[];
  cardio_target?: ProgramCardioTarget;
}

export interface CoachProgram {
  id: string;
  coach_id?: string | null;
  client_id: string | null;
  name: string;
  description?: string | null;
  status: string;
  is_template: boolean;
  weeks: ProgramWeek[];
  assigned_at?: string | null;
  start_date?: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
  /** Vertical discriminator. Missing/unknown means lift. */
  sport?: "lift" | "swim" | string | null;
  /** Community broadcast rows from /programs/library include member count. */
  client_count?: number;
  is_broadcast?: boolean;
}

export interface ProgramCreate {
  name: string;
  weeks: ProgramWeek[];
  client_id?: string | null;
  is_template?: boolean;
  status?: string;
  description?: string | null;
  metadata?: Record<string, unknown> | null;
  sport?: "lift" | "swim" | string | null;
}

export function fetchCoachNotifications(): Promise<{
  items: CoachNotification[];
  unread: number;
}> {
  return request<{ items: CoachNotification[]; unread: number }>(`/me/notifications`, {
    auth: "coach",
  });
}

export function markCoachNotificationsRead(ids?: string[]): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(`/me/notifications/read`, {
    auth: "coach",
    method: "POST",
    body: { ids },
  });
}

export interface CoachProgramLibraryClient {
  client_id: string;
  client_name: string;
  programs: CoachProgram[];
  nutrition?: ClientNutritionStatus;
}

export type ClientNutritionStatusState = "none" | "targets" | "guidance" | "meal_plan";

export interface ClientNutritionStatus {
  has_targets: boolean;
  has_guidance: boolean;
  has_meal_plan: boolean;
  meal_plan_days: number;
  status: ClientNutritionStatusState;
}

export type NutritionEnrichmentStatus = "none" | "ready" | "running" | "completed";

export type CoachNutritionMeal = {
  meal_id?: string;
  slot: string;
  recipe?: {
    name?: string;
    ingredients?: Array<{
      item?: string;
      amount?: number;
      unit?: string;
    }>;
    /** API may return a single string or a step list. */
    instructions?: string | string[] | null;
    servings?: number;
  } | null;
  nutrition?: {
    calories?: number;
    protein_g?: number;
    carbs_g?: number;
    fat_g?: number;
  } | null;
};

/** Shared Hub meal-plan shape used by plan-review drafts and live Client Diet. */
export type CoachNutritionMealPlan = {
  generated_at?: string;
  source?: string;
  days?: Array<{
    day: string;
    week_start?: string;
    meals: CoachNutritionMeal[];
  }>;
} | null;

export type CoachNutritionSkeleton = {
  meals_per_day?: number;
  days?: Array<{ day: string; meals: Array<{ slot: string; focus?: string | null }> }>;
} | null;

export interface ClientNutritionPlan {
  client_id: string;
  client_name: string;
  nutrition_plan: Record<string, unknown>;
  nutrition_document?: Record<string, unknown> | null;
  nutrition_markdown: string | null;
  nutrition_skeleton?: CoachNutritionSkeleton;
  meal_plan: CoachNutritionMealPlan;
  meal_plan_fingerprint?: string | null;
  meal_plan_dirty?: boolean;
  status: ClientNutritionStatus;
  constraints: Record<string, unknown>;
  enrichment_status?: NutritionEnrichmentStatus;
  /** True while a background meal-recipe prefetch is running. */
  meal_plan_generating?: boolean;
}

export interface ClientNutritionPlanPatch {
  nutrition_markdown?: string;
  nutrition_document?: Record<string, unknown>;
  calories?: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
  water_oz?: number;
  steps?: number;
  meals_per_day?: number;
}

export interface CoachProgramLibrary {
  community: CoachProgram[];
  clients: CoachProgramLibraryClient[];
}

export function fetchProgramLibrary(): Promise<CoachProgramLibrary> {
  return request<CoachProgramLibrary>("/programs/library", { auth: "coach" });
}

export function fetchClientPrograms(clientId: string): Promise<{ programs: CoachProgram[] }> {
  return request<{ programs: CoachProgram[] }>(
    `/programs?client_id=${encodeURIComponent(clientId)}`,
    { auth: "coach" },
  );
}

export function fetchTemplates(): Promise<{ templates: CoachProgram[] }> {
  return request<{ templates: CoachProgram[] }>(`/programs?templates=1`, { auth: "coach" });
}

export function createProgram(body: ProgramCreate): Promise<CoachProgram> {
  return request<CoachProgram>(`/programs`, { auth: "coach", method: "POST", body });
}

/**
 * Assign one of the coach's templates to a client. The clone happens
 * server-side (the API copies the template's weeks into a new active program),
 * so the browser only needs to pass the template + client ids.
 */
export function assignTemplate(body: {
  template_id: string;
  client_id: string;
  start_date?: string;
  name?: string;
}): Promise<CoachProgram> {
  return request<CoachProgram>(`/programs/assign`, {
    auth: "coach",
    method: "POST",
    body,
  });
}

export interface BulkAssignResult {
  name: string;
  assigned_count: number;
  failed_count: number;
  failed_client_ids: string[];
}

/**
 * Broadcast one program to the coach's whole community (all active roster
 * clients) in a single call. Source is either an existing template
 * (`template_id`) or an inline plan from the editor (`name` + `weeks`).
 */
export function assignTemplateBulk(body: {
  template_id?: string;
  name?: string;
  weeks?: ProgramWeek[];
  description?: string;
  client_ids?: string[];
  start_date?: string;
}): Promise<BulkAssignResult> {
  return request<BulkAssignResult>(`/programs/assign-bulk`, {
    auth: "coach",
    method: "POST",
    body,
  });
}

export function updateProgram(
  programId: string,
  patch: Partial<
    Pick<CoachProgram, "name" | "weeks" | "status" | "description" | "metadata" | "sport">
  >,
): Promise<CoachProgram> {
  return request<CoachProgram>(`/programs/${encodeURIComponent(programId)}`, {
    auth: "coach",
    method: "PATCH",
    body: patch,
  });
}

// ─── AI program generation (coach launch wizard) ─────────────────────────

/** A coach's launch brief — the inputs the AI turns into a full program. */
export interface ProgramGenerateInput {
  goal: string;
  audience?: string;
  experience_level?: string;
  days_per_week?: number;
  weeks?: number;
  split?: string;
  equipment?: string;
  session_length?: string;
  coaching_style?: string;
  extra_notes?: string;
  /** Coach's Instagram handle (no leading @) — used to ingest their content. */
  instagram_handle?: string;
  /** Coach's TikTok handle (no leading @) — used to ingest their content. */
  tiktok_handle?: string;
  program_name?: string;
  /** When set, the API loads this client's intake + profile for the LLM prompt. */
  client_id?: string;
}

/**
 * AI-generated program draft (NOT persisted server-side). `weeks` matches the
 * `CoachProgram` shape so it drops straight into the editor; the coach reviews,
 * edits, then publishes.
 */
export interface GeneratedProgram {
  name: string;
  description: string;
  coach_notes: string;
  weeks: ProgramWeek[];
  warnings: string[];
  model: string | null;
  recommended_split?: string | null;
  split_reason?: string | null;
  /** Present when Program Agent V2 regenerate staged a pending lifecycle week. */
  program_agent_version?: number;
  lifecycle_program_id?: string;
  week_revision_id?: string;
  lock_version?: number;
  requires_coach_review?: boolean;
  review_reasons?: string[];
  legacy_still_active?: boolean;
  publish_required?: boolean;
}

/**
 * Generate a full multi-week program from the coach's launch brief. The model
 * proposes; the API validates every exercise against the catalog and guarantees
 * the requested structure. Slower than CRUD calls — expect a few seconds.
 *
 * When V2 regenerate is enabled and `client_id` is set, the API stages a
 * pending Agent V2 week (legacy program stays active until publish).
 */
export function generateProgram(input: ProgramGenerateInput): Promise<GeneratedProgram> {
  const idempotencyKey =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `gen-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return request<GeneratedProgram>(`/programs/generate`, {
    auth: "coach",
    method: "POST",
    body: input,
    timeoutMs: AI_REQUEST_TIMEOUT_MS,
    headers: { "Idempotency-Key": idempotencyKey },
  });
}

/** Explicit Publish for a staged Program Agent V2 week (approve + activate). */
export function publishProgramAgentV2(input: {
  clientId: string;
  lifecycleProgramId: string;
  weekRevisionId: string;
  expectedProgramLockVersion: number;
  acknowledgedReviewCodes?: string[];
}): Promise<GeneratedProgram & { status?: string; legacy_archived?: boolean }> {
  const idempotencyKey =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `pub-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return request(`/coach/program-agent-v2/clients/${encodeURIComponent(input.clientId)}/publish` as string, {
    auth: "coach",
    method: "POST",
    body: {
      lifecycle_program_id: input.lifecycleProgramId,
      week_revision_id: input.weekRevisionId,
      expected_program_lock_version: input.expectedProgramLockVersion,
      acknowledged_review_codes: input.acknowledgedReviewCodes ?? [],
    },
    timeoutMs: AI_REQUEST_TIMEOUT_MS,
    headers: { "Idempotency-Key": idempotencyKey },
  });
}

// ─── AI program editing (natural-language edits to an existing program) ────────

/** One structural change the AI edit proposes, keyed to a week + workout. */
export interface ProgramDiffEntry {
  week: number;
  workout: string;
  change: string;
}

/** Coach's plain-English edit against a program's `weeks`. */
export interface ProgramAiEditInput {
  /** Edit a saved program by id. */
  program_id?: string;
  /** Edit the draft behind a plan-review job (Needs Review queue). */
  plan_review_job_id?: string;
  /** Client the program targets (loads intake context + constraints). */
  client_id?: string;
  /** Inline weeks from the editor (used when no program/job id is set). */
  weeks?: ProgramWeek[];
  instruction: string;
  /** Which weeks to apply to. Defaults to "all_weeks". */
  apply_scope?: string;
  equipment?: string;
}

/**
 * Preview-only result: the proposed program, a diff, and safety warnings. The
 * program is NOT saved — apply `proposed_weeks` into the editor and save through
 * the normal PATCH / approve / publish paths.
 */
export interface ProgramAiEditPreview {
  edit_id?: string;
  summary: string;
  proposed_weeks: ProgramWeek[];
  diff: ProgramDiffEntry[];
  warnings: string[];
  model?: string | null;
}

/** Ask FitFo to edit an existing program from a natural-language instruction. */
export function previewProgramAiEdit(input: ProgramAiEditInput): Promise<ProgramAiEditPreview> {
  return request<ProgramAiEditPreview>(`/programs/ai-edit/preview`, {
    auth: "coach",
    method: "POST",
    body: input,
    timeoutMs: AI_REQUEST_TIMEOUT_MS,
  });
}

/** Import a plan from uploaded photos/PDF into the program editor. */
export interface ProgramPhotoImportInput {
  files: File[];
  /** Optional plain-English note on how to apply the import (e.g. merge vs replace). */
  instruction?: string;
  /** Client the program targets (loads intake context + constraints). */
  clientId?: string;
  /** Import into a saved program by id. */
  programId?: string;
  /** Import into the draft behind a plan-review job. */
  planReviewJobId?: string;
  /** Current editor weeks, so the import can merge/diff against them. */
  weeks?: ProgramWeek[];
  applyScope?: string;
  equipment?: string;
}

/**
 * Upload photos/PDF of a training plan and get back the structured program as a
 * preview (same shape as `previewProgramAiEdit`). Preview-only — apply
 * `proposed_weeks` into the editor and save through the normal paths.
 */
export async function importProgramFromPhotos(
  input: ProgramPhotoImportInput,
): Promise<ProgramAiEditPreview> {
  const token = getCoachToken();
  const form = new FormData();
  for (const file of input.files) form.append("files", file);
  if (input.instruction?.trim()) form.append("instruction", input.instruction.trim());
  if (input.clientId) form.append("client_id", input.clientId);
  if (input.programId) form.append("program_id", input.programId);
  if (input.planReviewJobId) form.append("plan_review_job_id", input.planReviewJobId);
  if (input.weeks) form.append("weeks", JSON.stringify(input.weeks));
  if (input.applyScope) form.append("apply_scope", input.applyScope);
  if (input.equipment) form.append("equipment", input.equipment);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(coachingRequestUrl(`/programs/ai-edit/import`), {
      method: "POST",
      credentials: "include",
      headers: token ? { "X-Coach-Token": token } : {},
      body: form,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new CoachingApiError(504, "The import timed out. Try fewer or smaller photos.");
    }
    throw new CoachingApiError(0, "Network error. Check your connection and try again.");
  }
  clearTimeout(timer);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      message = JSON.parse(text).detail || message;
    } catch {
      if (text) message = text;
    }
    throw new CoachingApiError(res.status, message);
  }
  return (await res.json()) as ProgramAiEditPreview;
}

export interface PlanReviewCard {
  job_id: string;
  client_id: string;
  client_name: string;
  program_id: string;
  program_name: string;
  weeks: number;
  workouts: number;
  exercises: number;
  match_reasons: string[];
  adaptation_summary: string[];
  warnings: string[];
  needs_human_review: boolean;
  created_at: string | null;
}

export interface PlanReviewDetail {
  job_id: string;
  client_id: string;
  client_name: string;
  status: string;
  program: {
    id: string;
    name: string;
    description: string | null;
    weeks: ProgramWeek[];
    metadata?: Record<string, unknown>;
  };
  nutrition_markdown: string | null;
  nutrition_plan?: Record<string, unknown> | null;
  nutrition_skeleton?: CoachNutritionSkeleton;
  meal_plan?: CoachNutritionMealPlan;
  meal_plan_fingerprint?: string | null;
  meal_plan_dirty?: boolean;
  match_info: Record<string, unknown>;
  client_context?: PlanReviewClientContext;
  program_logic?: {
    generation_mode?: string;
    base_template_id?: string;
    base_template_name?: string;
    selected_split?: string;
    selected_split_label?: string;
    goal_overlay?: string;
    goal_overlay_label?: string;
    why_this_split?: string;
    match_reason?: string;
    progression_model?: string;
    cardio_guidance_summary?: string;
    nutrition_pairing_summary?: string;
    deload_strategy?: string;
    injury_modifications?: string[];
    substitutions?: Array<{ slot?: string; day?: string; replaced?: string; with?: string; reason?: string }>;
    native_template_days?: number;
    adapted_days?: number;
    adaptation_summary?: string[];
    personalization_summary?: string[];
    warnings?: string[];
  };
}

export interface PlanReviewClientContext {
  goal?: string;
  secondary_goal?: string;
  experience_level?: string;
  days_per_week?: number;
  available_training_days?: number[];
  training_day_names?: string[];
  session_length?: string;
  session_length_minutes?: number;
  equipment?: string[];
  injuries?: { pain_flags?: string[]; pain_notes?: string; pain_severity?: Record<string, string> };
  avoid_exercises?: string[];
  weak_points?: string[];
  preferred_exercises?: string[];
  disliked_exercises?: string[];
  body_focus_areas?: string[];
  motivation?: string;
  coach_notes?: string[];
  goal_detail?: string;
  cardio_preference?: string;
  nutrition_phase?: string;
  schedule_constraints?: Record<string, unknown>;
  intake_answers?: Record<string, unknown>;
  onboarding_answers?: Record<string, unknown>;
}

export function listPlanReviews(): Promise<{ reviews: PlanReviewCard[] }> {
  return request<{ reviews: PlanReviewCard[] }>("/me/plan-reviews", { auth: "coach" });
}

export function fetchPlanReview(jobId: string): Promise<PlanReviewDetail> {
  return request<PlanReviewDetail>(`/me/plan-reviews/${encodeURIComponent(jobId)}`, { auth: "coach" });
}

export function savePlanReview(
  jobId: string,
  patch: {
    name?: string;
    description?: string;
    weeks?: ProgramWeek[];
    nutrition_markdown?: string;
    nutrition_plan?: Record<string, unknown>;
    nutrition_skeleton?: Record<string, unknown>;
    meal_plan?: Record<string, unknown>;
    meal_plan_fingerprint?: string;
  },
): Promise<PlanReviewDetail> {
  return request<PlanReviewDetail>(`/me/plan-reviews/${encodeURIComponent(jobId)}`, {
    auth: "coach", method: "PATCH", body: patch,
  });
}

export interface PlanReviewNutritionAiEditPreview {
  assistant_message: string;
  summary: string;
  nutrition_plan: Record<string, unknown>;
  nutrition_skeleton: PlanReviewDetail["nutrition_skeleton"];
  nutrition_notes: string;
  warnings: string[];
  model?: string | null;
  fingerprint: string;
  meal_plan_dirty: boolean;
}

export function previewPlanReviewNutritionAiEdit(
  jobId: string,
  body: {
    instruction: string;
    chat_history?: Array<{ role: string; content: string }>;
    nutrition_plan?: Record<string, unknown> | null;
    nutrition_skeleton?: PlanReviewDetail["nutrition_skeleton"];
    nutrition_notes?: string;
  },
): Promise<PlanReviewNutritionAiEditPreview> {
  return request<PlanReviewNutritionAiEditPreview>(
    `/me/plan-reviews/${encodeURIComponent(jobId)}/nutrition/ai-edit/preview`,
    {
      auth: "coach",
      method: "POST",
      body,
      timeoutMs: AI_REQUEST_TIMEOUT_MS,
    },
  );
}

export function applyPlanReviewNutritionAiEdit(
  jobId: string,
  body: {
    nutrition_plan: Record<string, unknown>;
    nutrition_skeleton: NonNullable<PlanReviewDetail["nutrition_skeleton"]>;
    nutrition_notes: string;
    meal_plan_fingerprint?: string | null;
  },
): Promise<PlanReviewDetail> {
  return request<PlanReviewDetail>(
    `/me/plan-reviews/${encodeURIComponent(jobId)}/nutrition/ai-edit/apply`,
    { auth: "coach", method: "POST", body },
  );
}

export function generatePlanReviewMealPlan(
  jobId: string,
): Promise<{
  status: string;
  days?: number;
  meal_plan?: PlanReviewDetail["meal_plan"];
  meal_plan_fingerprint?: string;
  meal_plan_dirty?: boolean;
  source?: string;
  review?: PlanReviewDetail;
}> {
  return request(`/me/plan-reviews/${encodeURIComponent(jobId)}/nutrition/generate-plan`, {
    auth: "coach",
    method: "POST",
    timeoutMs: AI_REQUEST_TIMEOUT_MS,
  });
}

export function rerollPlanReviewMeal(
  jobId: string,
  body: { day: string; meal_id?: string; slot?: string },
): Promise<{
  status: string;
  meal?: CoachNutritionMeal;
  meal_plan?: PlanReviewDetail["meal_plan"];
  meal_plan_fingerprint?: string;
  meal_plan_dirty?: boolean;
  review?: PlanReviewDetail;
}> {
  return request(`/me/plan-reviews/${encodeURIComponent(jobId)}/nutrition/reroll-meal`, {
    auth: "coach",
    method: "POST",
    body,
    timeoutMs: AI_REQUEST_TIMEOUT_MS,
  });
}

export function approvePlanReview(jobId: string): Promise<{ status: string }> {
  return request<{ status: string }>(`/me/plan-reviews/${encodeURIComponent(jobId)}/approve`, {
    auth: "coach", method: "POST", timeoutMs: AI_REQUEST_TIMEOUT_MS,
  });
}

export function regeneratePlanReview(
  jobId: string,
  overrides?: Record<string, unknown>,
): Promise<PlanReviewDetail> {
  const idempotencyKey =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `regen-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return request<PlanReviewDetail>(`/me/plan-reviews/${encodeURIComponent(jobId)}/regenerate`, {
    auth: "coach",
    method: "POST",
    body: overrides ? { overrides } : {},
    timeoutMs: AI_REQUEST_TIMEOUT_MS,
    headers: { "Idempotency-Key": idempotencyKey },
  });
}

export function dismissPlanReview(jobId: string): Promise<void> {
  return request<void>(`/me/plan-reviews/${encodeURIComponent(jobId)}`, {
    auth: "coach",
    method: "DELETE",
  });
}

export function deleteCoachProgram(programId: string): Promise<void> {
  return request<void>(`/programs/${encodeURIComponent(programId)}`, {
    auth: "coach",
    method: "DELETE",
  });
}

export function removeCoachClient(clientId: string): Promise<void> {
  return request<void>(`/clients/${encodeURIComponent(clientId)}`, {
    auth: "coach",
    method: "DELETE",
  });
}

/** Add a client by email: creates a draft roster row and emails a claim-code
 * invite. Idempotent — re-inviting the same email resends the same code. */
export function inviteClientByEmail(input: {
  email: string;
  name?: string;
  clientType?: CoachingClientType;
  /** Which coaching flow the code opens once redeemed. */
  tier?: CoachingTier;
  /** Explicit package to attach; wins over `tier`. */
  offerId?: string;
}): Promise<{
  client_id: string;
  email: string;
  claim_code: string;
  claim_code_display?: string;
  email_sent: boolean;
}> {
  return request<{
    client_id: string;
    email: string;
    claim_code: string;
    claim_code_display?: string;
    email_sent: boolean;
  }>(`/clients/invite`, {
    auth: "coach",
    method: "POST",
    body: {
      email: input.email,
      name: input.name || undefined,
      client_type: input.clientType || undefined,
      tier: input.tier || undefined,
      offer_id: input.offerId || undefined,
    },
  });
}

export interface ClientAccessCodeResult {
  client_id: string;
  email: string | null;
  claim_code: string;
  claim_code_display: string;
  email_sent: boolean;
  already_linked: boolean;
  name?: string | null;
}

/** Which product a client is on — drives the roster's 1:1 / community filters. */
export type CoachingClientType = "one_on_one" | "community";

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** Never emit "[object Object]" / "null" into the phone column. */
export function asExportPhone(value: unknown): string {
  if (value == null || value === false) return "";
  if (typeof value === "string") {
    const s = value.trim();
    if (!s) return "";
    const lower = s.toLowerCase();
    if (
      lower === "null" ||
      lower === "none" ||
      lower === "undefined" ||
      lower === "[object object]"
    ) {
      return "";
    }
    // Undo scientific notation if Excel already mangled it somehow in-memory.
    if (/e\+/i.test(s)) {
      const n = Number(s);
      if (Number.isFinite(n)) {
        const digits = Math.round(n).toString();
        return digits.length >= 7 ? digits : "";
      }
    }
    return s;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    // Never String(4.47e11) → keep full digits.
    const digits = Math.round(value).toString().replace(/\D/g, "");
    return digits.length >= 7 ? digits : "";
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    for (const key of ["phone", "e164", "number", "nationalNumber", "value"]) {
      const found = asExportPhone(o[key]);
      if (found) return found;
    }
  }
  return "";
}

/** Force Excel to treat the phone as text (prevents 4.47544E+11). */
export function excelForceText(value: string): string {
  let s = (value || "").trim();
  if (!s) return "";
  if (s.startsWith('="') && s.endsWith('"') && s.length >= 3) {
    s = s.slice(2, -1);
  }
  return `="${s.replace(/"/g, '""')}"`;
}

/** Excel-friendly CSV of roster contacts (opens in Excel). */
export function downloadClientsContactsCsv(
  clients: Array<{
    name?: string | null;
    preferred_name?: string | null;
    phone?: string | null;
    email?: string | null;
  }>,
  filenamePrefix = "fitfo-clients",
): void {
  const rows = [["Name", "Phone", "Email"]];
  for (const c of clients) {
    const name =
      (c.name || "").trim() || (c.preferred_name || "").trim() || "";
    let email = (c.email || "").trim();
    if (email.toLowerCase().endsWith("@released.fitfo.local")) email = "";
    rows.push([name, excelForceText(asExportPhone(c.phone)), email]);
  }
  const body = rows.map((r) => r.map(csvEscape).join(",")).join("\n");
  const blob = new Blob([`\uFEFF${body}`], { type: "text/csv;charset=utf-8;" });
  const date = new Date().toISOString().slice(0, 10);
  triggerBrowserDownload(blob, `${filenamePrefix}-${date}.csv`);
}

async function fetchAllRosterClientsForExport(): Promise<CohortClient[]> {
  const pageSize = 100;
  const merged: CohortClient[] = [];
  const seen = new Set<string>();
  let offset = 0;
  let hasMore = true;
  let guard = 0;
  while (hasMore && guard < 50) {
    guard += 1;
    const page = await fetchCohort({
      limit: pageSize,
      offset,
      with_leads: false,
    });
    for (const client of page.clients ?? []) {
      if (seen.has(client.id)) continue;
      seen.add(client.id);
      merged.push(client);
    }
    hasMore = Boolean(page.clients_pagination?.has_more);
    offset = merged.length;
    if ((page.clients?.length ?? 0) < pageSize) hasMore = false;
  }
  return merged;
}

/**
 * Download the coach's full roster contacts (name, phone, email) as CSV.
 * Prefers the server export; on any failure, pages the roster client-side.
 */
export async function downloadClientsExport(): Promise<void> {
  const headers: Record<string, string> = {};
  const token = getCoachToken();
  if (token) {
    headers["X-Coach-Token"] = token;
  } else {
    const passcode = getCoachPasscode();
    if (passcode) headers["X-Coach-Passcode"] = passcode;
  }

  try {
    const res = await fetchWithTimeout(
      coachingRequestUrl("/clients/export"),
      { method: "GET", credentials: "include", headers },
      60_000,
    );

    if (res.ok) {
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") || "";
      const match = /filename="?([^";]+)"?/i.exec(disposition);
      const filename =
        match?.[1]?.trim() ||
        `fitfo-clients-${new Date().toISOString().slice(0, 10)}.csv`;
      triggerBrowserDownload(blob, filename);
      return;
    }
  } catch {
    // Network / timeout — fall through to client-side CSV.
  }

  const clients = await fetchAllRosterClientsForExport();
  if (clients.length === 0) {
    throw new CoachingApiError(404, "No clients to export");
  }
  downloadClientsContactsCsv(clients);
}

/** One-shot: create a roster slot (optional name/email) + mint a shareable access code. */
export function createClientAccessCode(input?: {
  name?: string;
  email?: string;
  /** Explicit pick; omit to let `origin` decide. */
  clientType?: CoachingClientType;
  /** Where they came from — a community entry point marks them community. */
  origin?: string;
  /** Which coaching flow the code opens once redeemed. */
  tier?: CoachingTier;
  /** Explicit package to attach; wins over `tier`. */
  offerId?: string;
}): Promise<ClientAccessCodeResult> {
  return request<ClientAccessCodeResult>("/clients/access-code", {
    auth: "coach",
    method: "POST",
    body: {
      name: input?.name?.trim() || undefined,
      email: input?.email?.trim() || undefined,
      client_type: input?.clientType || undefined,
      origin: input?.origin?.trim() || undefined,
      tier: input?.tier || undefined,
      offer_id: input?.offerId?.trim() || undefined,
    },
  });
}

/** Mint or reuse an access code for an unlinked roster client. Optionally
 * email it (and save the address when the roster still has a placeholder). */
export function issueClientAccessCode(
  clientId: string,
  opts?: { email?: string; tier?: CoachingTier; offerId?: string },
): Promise<ClientAccessCodeResult> {
  return request<ClientAccessCodeResult>(
    `/clients/${encodeURIComponent(clientId)}/access-code`,
    {
      auth: "coach",
      method: "POST",
      body: {
        email: opts?.email?.trim() || undefined,
        tier: opts?.tier || undefined,
        offer_id: opts?.offerId?.trim() || undefined,
      },
    },
  );
}

// ─── Spreadsheet client migrations (roster import wizard) ────────────────

export type MigrationRowStatus =
  | "pending"
  | "ready"
  | "warning"
  | "error"
  | "duplicate"
  | "imported"
  | "skipped";

export interface MigrationRowIssue {
  field: string | null;
  severity: "warning" | "error";
  message: string;
}

export interface MigrationRow {
  id: string;
  row_number: number;
  raw: Record<string, string>;
  normalized: Record<string, unknown> | null;
  validation_status: MigrationRowStatus;
  issues: MigrationRowIssue[];
  duplicate_client_id: string | null;
  client_id: string | null;
  invite_code: string | null;
  invited_at: string | null;
}

export interface MigrationMappingProposal {
  source_column: string;
  field: string;
  confidence: number;
  source: "alias" | "ai" | "none";
}

export interface MigrationJob {
  id: string;
  status:
    | "awaiting_mapping"
    | "ready_to_import"
    | "importing"
    | "completed"
    | "failed";
  source_type: string;
  original_filename: string | null;
  sheet_name: string | null;
  headers: string[];
  mappings: Record<string, string>;
  proposed_mappings: MigrationMappingProposal[];
  total_rows: number;
  ready_rows: number;
  warning_rows: number;
  error_rows: number;
  duplicate_rows: number;
  imported_rows: number;
  invited_rows: number;
  error_message: string | null;
  created_at: string;
  rows: MigrationRow[];
}

export interface MigrationJobSummary {
  id: string;
  status: MigrationJob["status"];
  source_type: string;
  original_filename: string | null;
  sheet_name: string | null;
  total_rows: number;
  ready_rows: number;
  warning_rows: number;
  error_rows: number;
  duplicate_rows: number;
  imported_rows: number;
  invited_rows: number;
  created_at: string;
}

export interface MigrationFieldOption {
  field: string;
  label: string;
}

/** Upload a CSV/XLSX roster or client-workbook PDF; returns the job with
 * proposed column mappings (PDF jobs come back already mapped + validated).
 *
 * Uploads go straight to the API origin when we hold a coach token: the
 * same-origin gateway is a Vercel function with a hard ~4.5 MB body cap
 * (FUNCTION_PAYLOAD_TOO_LARGE), which workbook PDFs regularly exceed. */
export async function createClientMigration(file: File): Promise<MigrationJob> {
  const token = getCoachToken();
  const form = new FormData();
  form.append("file", file);

  const urls = token
    ? [`${API_BASE}/coaching/migrations`, coachingRequestUrl(`/migrations`)]
    : [coachingRequestUrl(`/migrations`)];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_REQUEST_TIMEOUT_MS);
  let res: Response | null = null;
  try {
    for (const url of urls) {
      try {
        res = await fetch(url, {
          method: "POST",
          credentials: "include",
          headers: token ? { "X-Coach-Token": token } : {},
          body: form,
          signal: controller.signal,
        });
        break;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          throw new CoachingApiError(504, "The upload timed out. Try a smaller file.");
        }
        // Direct API call blocked (CORS/network)? Fall through to the gateway.
        if (url === urls[urls.length - 1]) {
          throw new CoachingApiError(
            0,
            "Network error. Check your connection and try again.",
          );
        }
      }
    }
  } finally {
    clearTimeout(timer);
  }
  if (!res) {
    throw new CoachingApiError(0, "Network error. Check your connection and try again.");
  }
  if (!res.ok) {
    if (res.status === 413) {
      throw new CoachingApiError(
        413,
        "That file is too large to upload. PDFs up to 50 MB and spreadsheets up to 20 MB are supported — try compressing it or exporting a smaller version.",
      );
    }
    const text = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      message = JSON.parse(text).detail || message;
    } catch {
      if (text) message = text;
    }
    throw new CoachingApiError(res.status, message);
  }
  return (await res.json()) as MigrationJob;
}

export function fetchClientMigrations(): Promise<{ jobs: MigrationJobSummary[] }> {
  return request<{ jobs: MigrationJobSummary[] }>(`/migrations`, { auth: "coach" });
}

export function fetchClientMigration(jobId: string): Promise<MigrationJob> {
  return request<MigrationJob>(`/migrations/${encodeURIComponent(jobId)}`, {
    auth: "coach",
  });
}

export function fetchMigrationFields(): Promise<{ fields: MigrationFieldOption[] }> {
  return request<{ fields: MigrationFieldOption[] }>(`/migrations/meta/fields`, {
    auth: "coach",
  });
}

/** Save coach-confirmed column mappings and re-validate every row. */
export function saveMigrationMappings(
  jobId: string,
  mappings: Record<string, string>,
): Promise<MigrationJob> {
  return request<MigrationJob>(
    `/migrations/${encodeURIComponent(jobId)}/mappings`,
    { auth: "coach", method: "PUT", body: { mappings } },
  );
}

/** Import all ready/warning rows as draft (ghost) clients. Idempotent. */
export function commitClientMigration(jobId: string): Promise<MigrationJob> {
  return request<MigrationJob>(
    `/migrations/${encodeURIComponent(jobId)}/commit`,
    { auth: "coach", method: "POST", body: {}, timeoutMs: AI_REQUEST_TIMEOUT_MS },
  );
}

export interface MigrationInviteCode {
  row_id: string;
  client_id: string;
  name: string;
  email: string | null;
  claim_code: string;
  claim_code_display: string;
  email_sent: boolean;
}

export interface MigrationInviteResult {
  sent: number;
  minted: number;
  skipped: number;
  invited_rows: number;
  codes: MigrationInviteCode[];
}

/** Mint claim codes for imported rows; email when an address exists. */
export function sendMigrationInvitations(
  jobId: string,
  rowIds?: string[],
): Promise<MigrationInviteResult> {
  return request<MigrationInviteResult>(
    `/migrations/${encodeURIComponent(jobId)}/invitations`,
    {
      auth: "coach",
      method: "POST",
      body: { row_ids: rowIds ?? null },
      timeoutMs: AI_REQUEST_TIMEOUT_MS,
    },
  );
}

// ─── Webinar follow-up DMs (coach dashboard) ─────────────────────────────
export type WebinarCampaignSummary = {
  id: string;
  live_session_id: string;
  webinar_title: string | null;
  webinar_date: string | null;
  status: string;
  /** Post-call thank-you / feedback DM for people who joined. */
  message_copy?: string | null;
  /** DM for RSVP no-shows (signed up, didn't join). */
  no_show_message_copy?: string | null;
  eligible_count: number;
  sent_count: number;
  failed_count: number;
  attended_count?: number;
  no_show_count?: number;
  awaiting_response_count: number;
  interested_count: number;
  not_interested_count: number;
  replied_count?: number;
  offer_click_count: number;
  conversion_count: number;
  interest_rate: number;
  click_through_rate: number;
  conversion_rate: number;
};

export type WebinarRecipient = {
  id: string;
  client_user_id: string;
  client_name: string;
  client_avatar_url: string | null;
  /** E.164 / stored phone for coach SMS (sms: link). */
  client_phone?: string | null;
  audience?: "attended" | "no_show";
  dm_thread_id: string | null;
  /** coaching_clients.id — use this to open the inbox DM thread. */
  coaching_client_id?: string | null;
  delivery_status: "pending" | "sent" | "failed";
  response_status: "awaiting_response" | "interested" | "not_interested" | "replied";
  responded_at: string | null;
  offer_clicked: boolean;
  offer_clicked_at: string | null;
  converted: boolean;
  converted_at: string | null;
  error_code: string | null;
  error_details: string | null;
};

export type WebinarRecipientFilter =
  | "all"
  | "attended"
  | "no_show"
  | "awaiting_response"
  | "interested"
  | "not_interested"
  | "replied"
  | "clicked_offer"
  | "converted"
  | "failed_delivery";

export async function fetchWebinarCampaigns(): Promise<WebinarCampaignSummary[]> {
  const data = await request<{ campaigns: WebinarCampaignSummary[] }>(
    "/webinar-followups",
    { auth: "coach" },
  );
  return data.campaigns ?? [];
}

/** Update joined / no-show DM templates on an Outreach campaign. */
export async function updateWebinarCampaignMessages(
  campaignId: string,
  input: { message_copy?: string | null; no_show_message_copy?: string | null },
): Promise<WebinarCampaignSummary> {
  const data = await request<{ campaign: WebinarCampaignSummary }>(
    `/webinar-followups/${encodeURIComponent(campaignId)}`,
    {
      auth: "coach",
      method: "PATCH",
      body: {
        message_copy: input.message_copy,
        no_show_message_copy: input.no_show_message_copy,
      },
    },
  );
  return data.campaign;
}

export async function fetchWebinarCampaignRecipients(
  campaignId: string,
  opts: { filter?: WebinarRecipientFilter; limit?: number; offset?: number } = {},
): Promise<{ campaign: WebinarCampaignSummary; recipients: WebinarRecipient[] }> {
  const filter = opts.filter ?? "all";
  const limit = opts.limit ?? 50;
  const offset = opts.offset ?? 0;
  return request(
    `/webinar-followups/${encodeURIComponent(campaignId)}/recipients?filter=${filter}&limit=${limit}&offset=${offset}`,
    { auth: "coach" },
  );
}

export async function retryWebinarCampaignFailed(
  campaignId: string,
): Promise<{ status: string; sent_count: number; failed_count: number }> {
  return request(
    `/webinar-followups/${encodeURIComponent(campaignId)}/retry`,
    { auth: "coach", method: "POST" },
  );
}

/** Add a FitFo @username to an Outreach campaign and send the post-call DM. */
export async function addWebinarCampaignRecipient(
  campaignId: string,
  input: { username: string; audience?: "attended" | "no_show" },
): Promise<{
  recipient: WebinarRecipient;
  already_sent: boolean;
  campaign: WebinarCampaignSummary;
}> {
  return request(
    `/webinar-followups/${encodeURIComponent(campaignId)}/recipients`,
    {
      auth: "coach",
      method: "POST",
      body: {
        username: input.username,
        audience: input.audience ?? "attended",
      },
    },
  );
}

/** Mass-DM every recipient matching the current Outreach filter. */
export async function blastWebinarCampaignMessage(
  campaignId: string,
  input: { message: string; filter?: WebinarRecipientFilter },
): Promise<{
  filter: string;
  total: number;
  sent: number;
  failed: number;
  skipped: number;
}> {
  return request(
    `/webinar-followups/${encodeURIComponent(campaignId)}/blast`,
    {
      auth: "coach",
      method: "POST",
      body: {
        message: input.message,
        filter: input.filter ?? "all",
      },
    },
  );
}

// ─── Stripe Express payouts (escrow) ────────────────────────────────────

export interface ConnectStatus {
  connected: boolean;
  status: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  payouts_frozen: boolean;
}

export interface EarningsPendingRow {
  amount_cents: number;
  currency: string;
  release_at: string | null;
}

export interface EarningsSummary {
  available_cents: number;
  pending_cents: number;
  on_hold_cents: number;
  legacy_unpaid_cents: number;
  next_release_at: string | null;
  pending: EarningsPendingRow[];
  platform_fee_bps: number;
  escrow_days: number;
  payouts_frozen: boolean;
  connect: {
    connected: boolean;
    status: string;
    payouts_enabled: boolean;
    bank_verification?: { status: string; at: string | null };
  };
  payout_request: {
    id: string;
    amount_cents: number;
    status: string;
    created_at: string;
  } | null;
}

export interface PartnershipView {
  partnership: {
    id: string;
    partner: { id: string; name: string; handle: string | null };
    my_share_bps: number;
    partner_share_bps: number;
  } | null;
  proposal: {
    id: string;
    my_share_bps: number;
    partner_share_bps: number;
    proposed_by_me: boolean;
    expires_at: string | null;
  } | null;
}

export async function startConnectOnboarding(): Promise<{ url: string }> {
  return request("/connect/onboard", {
    auth: "coach",
    method: "POST",
    body: { country: "US" },
  });
}

export async function fetchConnectStatus(): Promise<ConnectStatus> {
  return request("/connect/status", { auth: "coach" });
}

export async function fetchMyEarnings(): Promise<EarningsSummary> {
  return request("/me/earnings", { auth: "coach" });
}

export async function requestMyPayout(
  note?: string,
): Promise<{ amount_cents: number }> {
  return request("/me/payouts/request", {
    auth: "coach",
    method: "POST",
    body: { note: note || null },
  });
}

export async function fetchMyPartnership(): Promise<PartnershipView> {
  return request("/me/partnership", { auth: "coach" });
}

export async function proposePartnershipSplit(
  myShareBps: number,
): Promise<PartnershipView> {
  return request("/me/partnership/proposals", {
    auth: "coach",
    method: "POST",
    body: { my_share_bps: myShareBps },
  });
}

export async function respondPartnershipSplit(
  proposalId: string,
  accept: boolean,
): Promise<PartnershipView> {
  return request(
    `/me/partnership/proposals/${encodeURIComponent(proposalId)}/${accept ? "accept" : "reject"}`,
    { auth: "coach", method: "POST" },
  );
}

// ── coach voice clone (ElevenLabs) ──────────────────────────────────────────

export interface CoachVoiceStatus {
  /** True only when both the ElevenLabs key and voice_clone schema are ready. */
  configured: boolean;
  /** ElevenLabs key present on the API host. */
  provider_configured?: boolean;
  /** sql/209_coaching_coach_voice.sql applied (voice_clone_* columns exist). */
  schema_ready?: boolean;
  has_voice: boolean;
  voice_name: string | null;
  created_at: string | null;
  /** ElevenLabs still wants voice verification before synthesis works. */
  needs_verification: boolean;
  max_samples: number;
  max_characters: number;
}

export async function fetchCoachVoice(): Promise<CoachVoiceStatus> {
  return request("/me/voice", { auth: "coach" });
}

function guessVoiceSampleMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".m4a")) return "audio/m4a";
  if (lower.endsWith(".mp4")) return "audio/mp4";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".webm")) return "audio/webm";
  if (lower.endsWith(".ogg")) return "audio/ogg";
  if (lower.endsWith(".mov")) return "video/quicktime";
  return "application/octet-stream";
}

function voiceSampleForUpload(file: File, index: number): File {
  const filename = (file.name || "").trim() || `sample-${index + 1}.m4a`;
  if (file.type && file.type !== "application/octet-stream") {
    return file.name === filename ? file : new File([file], filename, { type: file.type });
  }
  return new File([file], filename, { type: guessVoiceSampleMime(filename) });
}

function buildVoiceCloneForm(files: File[], name?: string): FormData {
  const form = new FormData();
  if (name?.trim()) form.append("name", name.trim());
  files.forEach((file, index) => {
    const prepared = voiceSampleForUpload(file, index);
    form.append("files", prepared, prepared.name);
  });
  return form;
}

async function createCoachVoiceCloneViaGateway(
  form: FormData,
): Promise<CoachVoiceStatus> {
  const token = getCoachToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180_000);
  let res: Response;
  try {
    res = await fetch(coachingRequestUrl("/me/voice/clone"), {
      method: "POST",
      credentials: "include",
      headers: token ? { "X-Coach-Token": token } : {},
      body: form,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new CoachingApiError(504, "Voice clone timed out. Try fewer or shorter clips.");
    }
    throw new CoachingApiError(0, "Network error. Check your connection and try again.");
  }
  clearTimeout(timer);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      const detail = extractApiErrorDetail(JSON.parse(text) as unknown);
      if (detail) message = detail;
    } catch {
      if (text) message = text;
    }
    throw new CoachingApiError(res.status, message);
  }
  return (await res.json()) as CoachVoiceStatus;
}

/** Clone the coach's voice from 1-5 recorded/uploaded samples. */
export async function createCoachVoiceClone(
  files: File[],
  name?: string,
): Promise<CoachVoiceStatus> {
  const form = buildVoiceCloneForm(files, name);
  const totalBytes = files.reduce((sum, file) => sum + (file.size || 0), 0);
  // Prefer same-origin gateway (cookie session, no CORS). Fall back to the API
  // host when the body would blow Vercel's ~4.5 MB serverless limit.
  if (totalBytes <= 4 * 1024 * 1024) {
    try {
      return await createCoachVoiceCloneViaGateway(form);
    } catch (err) {
      const tooLarge =
        err instanceof CoachingApiError &&
        (err.status === 413 ||
          /FUNCTION_PAYLOAD_TOO_LARGE|payload too large|entity too large/i.test(
            err.message,
          ));
      if (!tooLarge) throw err;
    }
  }
  return uploadCoachBinaryDirect<CoachVoiceStatus>(
    "/me/voice/clone",
    buildVoiceCloneForm(files, name),
    { timeoutMs: 180_000 },
  );
}

export async function deleteCoachVoiceClone(): Promise<CoachVoiceStatus> {
  return request("/me/voice", { auth: "coach", method: "DELETE" });
}

/** Render text in the coach's cloned voice without sending it. */
export async function previewCoachVoice(text: string): Promise<Blob> {
  const token = getCoachToken();
  const res = await fetch(coachingRequestUrl("/me/voice/preview"), {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "X-Coach-Token": token } : {}),
    },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      message = JSON.parse(raw).detail || message;
    } catch {
      if (raw) message = raw;
    }
    throw new CoachingApiError(res.status, message);
  }
  return res.blob();
}

/** Post a typed message into a room as a voice note in the coach's voice. */
export async function sendRoomVoiceMessage(
  roomId: string,
  text: string,
  caption = "",
): Promise<CoachRoomChatMessage> {
  const res = await request<{ message: CoachRoomChatMessage }>(
    `/me/voice/rooms/${encodeURIComponent(roomId)}/messages`,
    {
      auth: "coach",
      method: "POST",
      body: { text, caption },
      // Synthesis is slower than a normal send.
      timeoutMs: 120_000,
    },
  );
  return res.message;
}

export interface CoachVoiceBlastResult {
  sent_count: number;
  failed_client_ids: string[];
  messages: CoachRoomChatMessage[];
  media_url: string;
}

/** Send one voice note to many clients' DM threads (synthesized once). */
export async function sendClientsVoiceMessage(
  clientIds: string[],
  text: string,
  caption = "",
): Promise<CoachVoiceBlastResult> {
  return request("/me/voice/clients/messages", {
    auth: "coach",
    method: "POST",
    body: { client_ids: clientIds, text, caption },
    timeoutMs: 180_000,
  });
}
