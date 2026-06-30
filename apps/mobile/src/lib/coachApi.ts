/**
 * Coach API adapter for the native app.
 *
 * Coaches authenticate on a completely separate track from athletes: email +
 * password -> a coach session token (`X-Coach-Token`), minted server-side by
 * `mint_coach_token`. This is independent of the Supabase `Authorization:
 * Bearer` JWT that the rest of the app uses, so it lives in its own module with
 * its own storage keys and request helper. Response shapes mirror the web
 * client (`apps/web/src/lib/coachingApi.ts`) and the FastAPI `/coaching/*`
 * router one-for-one.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";
const COACHING_API_BASE = `${API_BASE}/coaching`;

const COACH_TOKEN_KEY = "@fitfo/coach-token";
const COACH_PROFILE_KEY = "@fitfo/coach-profile";

export class CoachApiError extends Error {
  /** Raw API `detail` code (e.g. `invalid_credentials`) before friendly copy. */
  readonly code: string;

  constructor(
    public status: number,
    detail: string,
  ) {
    const code = detail.trim();
    super(friendlyCoachError(code, status));
    this.name = "CoachApiError";
    this.code = code;
  }
}

const COACH_ERROR_COPY: Record<string, string> = {
  invalid_credentials: "That email or password isn’t right.",
  client_not_found: "We couldn’t find that client.",
};

function friendlyCoachError(code: string, status: number): string {
  if (COACH_ERROR_COPY[code]) return COACH_ERROR_COPY[code];
  if (status === 401) return "That email or password isn’t right.";
  if (status >= 500) return "Something went wrong on our end. Please try again.";
  return code || "Something went wrong. Please try again.";
}

// ─── Types (mirror the web coachingApi shapes) ──────────────────────────

export interface CoachProfile {
  id: string;
  name: string | null;
  handle: string | null;
  brand_name: string | null;
  email: string | null;
  photo_url?: string | null;
}

/** One client row in the coach's roster (cohort overview). */
export interface CohortClient {
  id: string;
  name: string | null;
  preferred_name: string | null;
  email: string | null;
  status: string | null;
  tier: string | null;
  goal_statement: string | null;
  profile_id: string | null;
  created_at: string | null;
  workouts_this_week: number;
  last_activity_at: string | null;
  hit_yesterday: boolean;
  unread_message_count: number;
  pending_message_preview: string | null;
  private_chat_room_id: string | null;
  adherence: { workout_adherence_pct?: number | null; days_checked_in?: number | null } | null;
  weight_today: { weight_lbs?: number | null; rolling_7day_lbs?: number | null } | null;
}

export interface CohortStats {
  active_clients: number;
  hit_yesterday: number;
  checked_in_today?: number;
  unread_messages: number;
  leads?: { total: number };
  launch?: LaunchOverviewStats;
}

export interface LaunchOverviewStats {
  total: number;
  paid: number;
  needs_help: number;
  need_first_text: number;
  in_conversation: number;
}

export interface CommunityChannel {
  id: string;
  slug: string;
  name: string;
  description?: string | null;
}

/** Presale / 2:1 signup surfaced on the coach roster (not a enrolled client yet). */
export interface CohortLead {
  id: string;
  name: string | null;
  phone?: string | null;
  email?: string | null;
  source?: string | null;
  status?: string | null;
  kind?: "presale" | "pipeline" | "2on1_presale" | string;
  created_at?: string | null;
  pipeline_status?: string | null;
  texted_in_at?: string | null;
  launch_paid_at?: string | null;
  notified_at?: string | null;
}

export interface CohortOverview {
  coach: CoachProfile & Record<string, unknown>;
  clients: CohortClient[];
  leads?: CohortLead[];
  community_channels?: CommunityChannel[];
  stats: CohortStats;
}

type Row = Record<string, unknown>;

/** Single-client deep dive (the `?client_id=` slice of `me-cohort`). */
export interface ClientDeepDive {
  client: Row;
  program: Row | null;
  intake: Row | null;
  cycles: Row[];
  adherence: Row[];
  checkins: Row[];
  workouts: Row[];
  workout_logs: Row[];
  nutrition: Row[];
  weight: Row[];
  measurements: Row[];
  prs: Row[];
  weekly_check_ins: Row[];
  consents: Row[];
  habits: Row[];
  habit_logs: Row[];
  mobile: (Row & { completed_workouts?: Row[]; lifts?: Row[]; profile?: Row }) | null;
}

// ─── Session storage ────────────────────────────────────────────────────

export interface CoachSession {
  token: string;
  profile: CoachProfile | null;
}

async function storeCoachSession(token: string, profile: CoachProfile): Promise<void> {
  await AsyncStorage.multiSet([
    [COACH_TOKEN_KEY, token],
    [COACH_PROFILE_KEY, JSON.stringify(profile)],
  ]);
}

export async function getStoredCoachSession(): Promise<CoachSession | null> {
  const entries = await AsyncStorage.multiGet([COACH_TOKEN_KEY, COACH_PROFILE_KEY]);
  const values = new Map(entries);
  const token = values.get(COACH_TOKEN_KEY) || null;
  if (!token) return null;
  const rawProfile = values.get(COACH_PROFILE_KEY) || null;
  let profile: CoachProfile | null = null;
  if (rawProfile) {
    try {
      profile = JSON.parse(rawProfile) as CoachProfile;
    } catch {
      profile = null;
    }
  }
  return { token, profile };
}

export async function clearCoachSession(): Promise<void> {
  await AsyncStorage.multiRemove([COACH_TOKEN_KEY, COACH_PROFILE_KEY]);
}

// ─── Request helper (coach-token authed) ────────────────────────────────

async function coachRequest<T>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  const { method = "GET", body, token } = opts;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["X-Coach-Token"] = token;

  let res: Response;
  try {
    res = await fetch(`${COACHING_API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new CoachApiError(0, "Network connection lost. Check your connection and try again.");
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let detail = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { detail?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        detail = parsed.detail;
      }
    } catch {
      if (text) detail = text;
    }
    throw new CoachApiError(res.status, detail);
  }

  return res.json() as Promise<T>;
}

// ─── Endpoints ──────────────────────────────────────────────────────────

/** Sign a coach in with email + password; persists and returns the session. */
export async function coachLogin(email: string, password: string): Promise<CoachSession> {
  const res = await coachRequest<{ token: string; coach: CoachProfile }>("/coach-login", {
    method: "POST",
    body: { email: email.trim(), password },
  });
  await storeCoachSession(res.token, res.coach);
  return { token: res.token, profile: res.coach };
}

/** The coach dashboard hydrator — coach + enriched client roster + stats. */
export function getCohort(token: string): Promise<CohortOverview> {
  return coachRequest<CohortOverview>("/me-cohort", { token });
}

/** Single-client deep dive for the roster drill-down. */
export function getClientDeepDive(token: string, clientId: string): Promise<ClientDeepDive> {
  return coachRequest<ClientDeepDive>(
    `/me-cohort?client_id=${encodeURIComponent(clientId)}`,
    { token },
  );
}

/** Update coach-scoped client settings (e.g. check-in cadence). */
export function updateClientSettings(
  token: string,
  clientId: string,
  patch: { check_in_interval_days?: number },
): Promise<Row> {
  return coachRequest<Row>(`/clients/${encodeURIComponent(clientId)}`, {
    method: "PATCH",
    token,
    body: patch,
  });
}

/** Manually add a client to the coach's roster. */
export function addClient(
  token: string,
  body: { name: string; email?: string; phone?: string },
): Promise<Row> {
  return coachRequest<Row>("/clients", { method: "POST", token, body });
}
