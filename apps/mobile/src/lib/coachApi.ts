/**
 * Coach API adapter for the native app.
 *
 * Coaches authenticate on a completely separate track from athletes: email or
 * username + password -> a coach session token (`X-Coach-Token`), minted
 * server-side by `mint_coach_token`. This is independent of the Supabase
 * `Authorization: Bearer` JWT that the rest of the app uses, so it lives in its
 * own module with its own storage keys and request helper. Response shapes
 * mirror the web client (`apps/web/src/lib/coachingApi.ts`) and the FastAPI
 * `/coaching/*` router one-for-one.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { PrivateCall, PrivateCallMediaMode } from "./privateCallTypes";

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
  invalid_credentials: "That email, username, or password isn’t right.",
  email_or_username_required: "Enter your email or username.",
  client_not_found: "We couldn’t find that client.",
};

function friendlyCoachError(code: string, status: number): string {
  if (COACH_ERROR_COPY[code]) return COACH_ERROR_COPY[code];
  if (status === 401) return "That email, username, or password isn’t right.";
  if (code.startsWith("Failed to load profile:") || code.startsWith("Could not update profile:")) {
    return code;
  }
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
  /** Set when the web storefront wizard finishes; null means setup incomplete. */
  onboarded_at?: string | null;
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
  coach_welcome_sent_at?: string | null;
  workouts_this_week: number;
  last_activity_at: string | null;
  hit_yesterday: boolean;
  unread_message_count: number;
  pending_message_preview: string | null;
  private_chat_room_id: string | null;
  weekly_check_ins?: {
    submitted_at?: string | null;
    week_start?: string | null;
    week_start_date?: string | null;
    weight_lbs?: number | null;
    photo_urls?: string[] | null;
    photo_url?: string | null;
  }[];
  review_flags?: { flag_kind: string; flag_reason: string | null; severity: number }[];
  adherence: { workout_adherence_pct?: number | null; days_checked_in?: number | null; cycle_number?: number | null } | null;
  weight_today: { weight_lbs?: number | null; rolling_7day_lbs?: number | null } | null;
}

export interface CohortStats {
  active_clients: number;
  at_risk?: number;
  hit_yesterday: number;
  checked_in_today?: number;
  unread_messages: number;
  leads?: { total: number };
  launch?: LaunchOverviewStats;
}

export interface CohortClientsPagination {
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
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
  inactive_clients?: CohortClient[];
  clients_pagination?: CohortClientsPagination;
  leads?: CohortLead[];
  community_channels?: CommunityChannel[];
  stats: CohortStats;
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

export interface CoachNotification {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  client_id?: string | null;
  created_at?: string | null;
  read_at?: string | null;
}

type Row = Record<string, unknown>;

/** Single-client deep dive (the `?client_id=` slice of `me-cohort`). */
export interface ClientDeepDive {
  client: Row;
  program: Row | null;
  intake: Row | null;
  progress_photos?: { url: string; angle?: string | null; taken_at?: string | null }[];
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
  opts: {
    method?: string;
    body?: unknown;
    token?: string | null;
    headers?: Record<string, string>;
  } = {},
): Promise<T> {
  const { method = "GET", body, token, headers: extraHeaders } = opts;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(extraHeaders || {}),
  };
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

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

// ─── Endpoints ──────────────────────────────────────────────────────────

/** Sign a coach in with email or username + password; persists and returns the session. */
export async function coachLogin(
  emailOrUsername: string,
  password: string,
): Promise<CoachSession> {
  const identifier = emailOrUsername.trim();
  const body =
    identifier.includes("@")
      ? { email: identifier, password }
      : { username: identifier.replace(/^@+/, ""), password };
  const res = await coachRequest<{ token: string; coach: CoachProfile }>("/coach-login", {
    method: "POST",
    body,
  });
  await storeCoachSession(res.token, res.coach);
  return { token: res.token, profile: res.coach };
}

/** The coach dashboard hydrator — coach + enriched client roster + stats. */
export function getCohort(
  token: string,
  opts?: { limit?: number; offset?: number; q?: string; with_leads?: boolean },
): Promise<CohortOverview> {
  const params = new URLSearchParams();
  if (opts?.q?.trim()) params.set("q", opts.q.trim());
  if (opts?.limit != null && opts.limit > 0) params.set("limit", String(opts.limit));
  if (opts?.offset != null && opts.offset > 0) params.set("offset", String(opts.offset));
  if (opts?.with_leads === false) params.set("with_leads", "false");
  const suffix = params.toString() ? `?${params.toString()}` : "";
  return coachRequest<CohortOverview>(`/me-cohort${suffix}`, { token });
}

/** Catch up auto-welcome DMs for recent clients still missing one. */
export function sendAutoWelcome(token: string): Promise<{ sent: number; client_ids: string[] }> {
  return coachRequest<{ sent: number; client_ids: string[] }>("/me/auto-welcome", {
    method: "POST",
    token,
  });
}

/** Single-client deep dive for the roster drill-down. */
export function getClientDeepDive(token: string, clientId: string): Promise<ClientDeepDive> {
  return coachRequest<ClientDeepDive>(
    `/me-cohort?client_id=${encodeURIComponent(clientId)}`,
    { token },
  );
}

export function markCoachNotificationsRead(token: string): Promise<{ ok: boolean }> {
  return coachRequest<{ ok: boolean }>("/me/notifications/read", {
    method: "POST",
    token,
    body: {},
  });
}

export async function completeLaunchCalendarTask(
  token: string,
  taskId: string,
): Promise<LaunchCalendar> {
  const res = await coachRequest<{ launch_calendar: LaunchCalendar }>(
    `/me/launch-calendar/${encodeURIComponent(taskId)}/complete`,
    { method: "POST", token },
  );
  return res.launch_calendar;
}

export async function uncompleteLaunchCalendarTask(
  token: string,
  taskId: string,
): Promise<LaunchCalendar> {
  const res = await coachRequest<{ launch_calendar: LaunchCalendar }>(
    `/me/launch-calendar/${encodeURIComponent(taskId)}/complete`,
    { method: "DELETE", token },
  );
  return res.launch_calendar;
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

export interface ProfileSearchResult {
  id: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
}

/** Typeahead over FitFo profiles by username or full name. */
export function searchFitfoProfiles(
  token: string,
  q: string,
): Promise<{ results: ProfileSearchResult[] }> {
  return coachRequest<{ results: ProfileSearchResult[] }>(
    `/profiles/search?q=${encodeURIComponent(q)}`,
    { token },
  );
}

/** Add a FitFo user to the coach's roster by profile id or @username. */
export function addClient(
  token: string,
  body: { profile_id?: string; username?: string },
): Promise<{ id: string; profile_id: string; linked_username: string | null }> {
  return coachRequest("/clients", { method: "POST", token, body });
}

// ─── Profile ──────────────────────────────────────────────────────────────

export interface CoachFullProfile extends CoachProfile {
  bio?: string | null;
  pitch?: string | null;
  proof_line?: string | null;
  instagram_url?: string | null;
  tiktok_url?: string | null;
  youtube_url?: string | null;
  website_url?: string | null;
  years_coaching?: number | null;
  clients_helped?: number | null;
  calls_enabled?: boolean | null;
  calls_booking_url?: string | null;
  calls_note?: string | null;
  onboarded_at?: string | null;
}

/** True when the coach finished the web storefront onboarding wizard. */
export function coachHasCompletedOnboarding(
  profile: Pick<CoachProfile, "onboarded_at"> | null | undefined,
): boolean {
  return Boolean(profile?.onboarded_at);
}

export interface CoachProfilePatch {
  name?: string;
  brand_name?: string;
  handle?: string;
  email?: string;
  bio?: string;
  pitch?: string;
  proof_line?: string;
  instagram_url?: string;
  tiktok_url?: string;
  youtube_url?: string;
  website_url?: string;
  years_coaching?: number;
  clients_helped?: number;
  calls_enabled?: boolean;
  calls_booking_url?: string;
  calls_note?: string;
}

/** The signed-in coach's editable profile. */
export async function getMyProfile(token: string): Promise<CoachFullProfile> {
  const res = await coachRequest<{ coach: CoachFullProfile }>("/me", { token });
  return res.coach;
}

/** Refresh `/me` and persist `onboarded_at` (and other fields) into the session. */
export async function refreshCoachProfile(token: string): Promise<CoachFullProfile> {
  const profile = await getMyProfile(token);
  const session = await getStoredCoachSession();
  if (session?.token === token) {
    await storeCoachSession(token, {
      id: profile.id,
      name: profile.name,
      handle: profile.handle,
      brand_name: profile.brand_name,
      email: profile.email,
      photo_url: profile.photo_url,
      onboarded_at: profile.onboarded_at,
    });
  }
  return profile;
}

/** Patch the coach's profile; returns the updated record. */
export async function updateMyProfile(
  token: string,
  patch: CoachProfilePatch,
): Promise<CoachFullProfile> {
  const res = await coachRequest<{ coach: CoachFullProfile }>("/me", {
    method: "PATCH",
    token,
    body: patch,
  });
  return res.coach;
}

/** Upload the coach avatar (multipart) and return the updated profile. */
export async function uploadMyAvatar(
  token: string,
  asset: { uri: string; mimeType?: string | null },
): Promise<CoachFullProfile> {
  const mime = asset.mimeType?.trim() || "image/jpeg";
  const name =
    mime === "image/png" ? "avatar.png" : mime === "image/webp" ? "avatar.webp" : "avatar.jpg";

  const form = new FormData();
  form.append(
    "file",
    {
      uri: asset.uri,
      name,
      type: mime,
    } as unknown as Blob,
  );

  let res: Response;
  try {
    res = await fetch(`${COACHING_API_BASE}/me/avatar`, {
      method: "POST",
      headers: { "X-Coach-Token": token },
      body: form,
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

  const data = (await res.json()) as { coach: CoachFullProfile };
  const session = await getStoredCoachSession();
  if (session?.token === token && session.profile) {
    await storeCoachSession(token, { ...session.profile, ...data.coach });
  }
  return data.coach;
}

// ─── Programs ───────────────────────────────────────────────────────────────

export interface ProgramExercise {
  name: string;
  sets?: string;
  reps?: string;
  notes?: string;
  exercise_id?: string;
  poster_url?: string;
}

export interface ProgramWorkout {
  day?: number;
  name: string;
  exercises: ProgramExercise[];
}

export interface ProgramCardioSession {
  id?: string;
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
  client_count?: number;
  is_broadcast?: boolean;
}

export interface CoachProgramLibraryClient {
  client_id: string;
  client_name: string;
  programs: CoachProgram[];
}

export interface CoachProgramLibrary {
  community: CoachProgram[];
  clients: CoachProgramLibraryClient[];
}

/** @deprecated use CoachProgram */
export interface ProgramSummary extends CoachProgram {}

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
  instagram_handle?: string;
  tiktok_handle?: string;
  program_name?: string;
  client_id?: string;
}

export interface GeneratedProgram {
  name: string;
  description: string;
  coach_notes: string;
  weeks: ProgramWeek[];
  warnings: string[];
  model: string | null;
  recommended_split?: string | null;
  split_reason?: string | null;
  program_agent_version?: number;
  lifecycle_program_id?: string;
  week_revision_id?: string;
  lock_version?: number;
  requires_coach_review?: boolean;
  review_reasons?: string[];
  legacy_still_active?: boolean;
  publish_required?: boolean;
}

export interface BulkAssignResult {
  name: string;
  assigned_count: number;
  failed_count: number;
  failed_client_ids: string[];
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
  nutrition_skeleton?: Record<string, unknown> | null;
  meal_plan?: { days?: unknown[] } | null;
  meal_plan_fingerprint?: string | null;
  meal_plan_dirty?: boolean;
  match_info: Record<string, unknown>;
  client_context?: Record<string, unknown>;
  program_logic?: Record<string, unknown>;
}

/** Community + per-client program library (matches web dashboard). */
export async function getProgramLibrary(token: string): Promise<CoachProgramLibrary> {
  return coachRequest<CoachProgramLibrary>("/programs/library", { token });
}

/** Programs assigned to a specific client. */
export async function getClientPrograms(token: string, clientId: string): Promise<CoachProgram[]> {
  const res = await coachRequest<{ programs: CoachProgram[] }>(
    `/programs?client_id=${encodeURIComponent(clientId)}`,
    { token },
  );
  return res.programs ?? [];
}

/** AI-generate a program from the launch brief. */
export function generateProgram(token: string, input: ProgramGenerateInput): Promise<GeneratedProgram> {
  const idempotencyKey = `gen-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return coachRequest<GeneratedProgram>("/programs/generate", {
    method: "POST",
    token,
    body: input,
    headers: { "Idempotency-Key": idempotencyKey },
  });
}

/** Publish a staged Program Agent V2 week (approve + activate; archive legacy). */
export function publishProgramAgentV2(
  token: string,
  input: {
    clientId: string;
    lifecycleProgramId: string;
    weekRevisionId: string;
    expectedProgramLockVersion: number;
    acknowledgedReviewCodes?: string[];
  },
): Promise<GeneratedProgram & { status?: string; legacy_archived?: boolean }> {
  const idempotencyKey = `pub-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return coachRequest(`/coach/program-agent-v2/clients/${encodeURIComponent(input.clientId)}/publish`, {
    method: "POST",
    token,
    body: {
      lifecycle_program_id: input.lifecycleProgramId,
      week_revision_id: input.weekRevisionId,
      expected_program_lock_version: input.expectedProgramLockVersion,
      acknowledged_review_codes: input.acknowledgedReviewCodes ?? [],
    },
    headers: { "Idempotency-Key": idempotencyKey },
  });
}

// ─── AI program editing (natural-language edits to an existing program) ────────

export interface ProgramDiffEntry {
  week: number;
  workout: string;
  change: string;
}

export interface ProgramAiEditInput {
  program_id?: string;
  plan_review_job_id?: string;
  client_id?: string;
  weeks?: ProgramWeek[];
  instruction: string;
  apply_scope?: string;
  equipment?: string;
}

export interface ProgramAiEditPreview {
  edit_id?: string;
  summary: string;
  proposed_weeks: ProgramWeek[];
  diff: ProgramDiffEntry[];
  warnings: string[];
  model?: string | null;
}

/** Preview a natural-language edit to a program's weeks (nothing is saved). */
export function previewProgramAiEdit(
  token: string,
  input: ProgramAiEditInput,
): Promise<ProgramAiEditPreview> {
  return coachRequest<ProgramAiEditPreview>("/programs/ai-edit/preview", {
    method: "POST",
    token,
    body: input,
  });
}

export interface ProgramPhotoImportFile {
  uri: string;
  mimeType?: string | null;
  name?: string | null;
}

export interface ProgramPhotoImportInput {
  files: ProgramPhotoImportFile[];
  instruction?: string;
  clientId?: string;
  programId?: string;
  planReviewJobId?: string;
  weeks?: ProgramWeek[];
  applyScope?: string;
  equipment?: string;
}

function guessImportFileName(mimeType: string, index: number): string {
  const suffix = index > 0 ? `-${index + 1}` : "";
  const type = mimeType.toLowerCase();
  if (type.includes("pdf")) return `plan${suffix}.pdf`;
  if (type.includes("png")) return `plan${suffix}.png`;
  if (type.includes("webp")) return `plan${suffix}.webp`;
  if (type.includes("heic")) return `plan${suffix}.heic`;
  return `plan${suffix}.jpg`;
}

/** Import a plan from photos/PDF; returns the structured program preview. */
export async function importProgramFromPhotos(
  token: string,
  input: ProgramPhotoImportInput,
): Promise<ProgramAiEditPreview> {
  const form = new FormData();
  input.files.forEach((file, index) => {
    const type = file.mimeType?.trim() || "image/jpeg";
    form.append(
      "files",
      {
        uri: file.uri,
        name: file.name?.trim() || guessImportFileName(type, index),
        type,
      } as unknown as Blob,
    );
  });
  if (input.instruction?.trim()) form.append("instruction", input.instruction.trim());
  if (input.clientId) form.append("client_id", input.clientId);
  if (input.programId) form.append("program_id", input.programId);
  if (input.planReviewJobId) form.append("plan_review_job_id", input.planReviewJobId);
  if (input.weeks) form.append("weeks", JSON.stringify(input.weeks));
  if (input.applyScope) form.append("apply_scope", input.applyScope);
  if (input.equipment) form.append("equipment", input.equipment);

  let res: Response;
  try {
    res = await fetch(`${COACHING_API_BASE}/programs/ai-edit/import`, {
      method: "POST",
      headers: { "X-Coach-Token": token },
      body: form,
    });
  } catch {
    throw new CoachApiError(0, "Network connection lost. Check your connection and try again.");
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let detail = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { detail?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) detail = parsed.detail;
    } catch {
      // keep default
    }
    throw new CoachApiError(res.status, detail);
  }

  return (await res.json()) as ProgramAiEditPreview;
}

/** Transcribe a short audio clip to text for the AI edit box (mic dictation). */
export async function transcribeCoachAudio(
  token: string,
  asset: { uri: string; mimeType?: string | null },
): Promise<string> {
  const mime = asset.mimeType?.trim() || "audio/m4a";
  const form = new FormData();
  form.append(
    "audio",
    {
      uri: asset.uri,
      name: "dictation.m4a",
      type: mime,
    } as unknown as Blob,
  );

  let res: Response;
  try {
    res = await fetch(`${COACHING_API_BASE}/transcribe`, {
      method: "POST",
      headers: { "X-Coach-Token": token },
      body: form,
    });
  } catch {
    throw new CoachApiError(0, "Network connection lost. Check your connection and try again.");
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let detail = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { detail?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) detail = parsed.detail;
    } catch {
      if (text) detail = text;
    }
    throw new CoachApiError(res.status, detail);
  }

  const data = (await res.json()) as { text?: string };
  return (data.text || "").trim();
}

/** Persist a program (assign to a client or save as a template). */
export function createProgram(
  token: string,
  body: {
    name: string;
    weeks: ProgramWeek[];
    client_id?: string;
    is_template?: boolean;
    status?: string;
    description?: string;
  },
): Promise<CoachProgram> {
  return coachRequest<CoachProgram>("/programs", { method: "POST", token, body });
}

/** Save edits to an existing coach-owned program without creating a replacement assignment. */
export function updateProgram(
  token: string,
  programId: string,
  body: Pick<CoachProgram, "name" | "weeks"> & { description?: string },
): Promise<CoachProgram> {
  return coachRequest<CoachProgram>(`/programs/${programId}`, {
    method: "PATCH",
    token,
    body,
  });
}

export interface ClientNutritionPlan {
  calories?: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
  water_oz?: number;
  steps?: number;
  meals_per_day?: number;
  [key: string]: unknown;
}

export interface ClientNutritionPlanDocument {
  nutrition_plan: ClientNutritionPlan;
  nutrition_markdown?: string | null;
  nutrition_skeleton?: Record<string, unknown> | null;
  meal_plan?: { days?: unknown[] } | null;
  meal_plan_fingerprint?: string | null;
  meal_plan_dirty?: boolean;
  [key: string]: unknown;
}

/** Load the coach-authoring nutrition plan for a client. */
export function getClientNutritionPlan(
  token: string,
  clientId: string,
): Promise<{ plan: ClientNutritionPlanDocument }> {
  return coachRequest(`/clients/${encodeURIComponent(clientId)}/nutrition/plan`, { token });
}

/** Save macro and habit-target edits to a client's live nutrition plan. */
export function updateClientNutritionPlan(
  token: string,
  clientId: string,
  body: Pick<ClientNutritionPlan, "calories" | "protein_g" | "carbs_g" | "fat_g" | "water_oz" | "steps" | "meals_per_day">,
): Promise<{ plan: ClientNutritionPlanDocument }> {
  return coachRequest(`/clients/${encodeURIComponent(clientId)}/nutrition/plan`, {
    method: "PATCH",
    token,
    body,
  });
}

/** Broadcast a program to the whole community or selected clients. */
export function assignTemplateBulk(
  token: string,
  body: {
    template_id?: string;
    name?: string;
    weeks?: ProgramWeek[];
    description?: string;
    client_ids?: string[];
    start_date?: string;
  },
): Promise<BulkAssignResult> {
  return coachRequest<BulkAssignResult>("/programs/assign-bulk", {
    method: "POST",
    token,
    body,
  });
}

export function listPlanReviews(token: string): Promise<{ reviews: PlanReviewCard[] }> {
  return coachRequest<{ reviews: PlanReviewCard[] }>("/me/plan-reviews", { token });
}

export function fetchPlanReview(token: string, jobId: string): Promise<PlanReviewDetail> {
  return coachRequest<PlanReviewDetail>(`/me/plan-reviews/${encodeURIComponent(jobId)}`, { token });
}

export function savePlanReview(
  token: string,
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
  return coachRequest<PlanReviewDetail>(`/me/plan-reviews/${encodeURIComponent(jobId)}`, {
    method: "PATCH",
    token,
    body: patch,
  });
}

export function generatePlanReviewMealPlan(
  token: string,
  jobId: string,
): Promise<{
  status: string;
  days?: number;
  meal_plan?: PlanReviewDetail["meal_plan"];
  meal_plan_fingerprint?: string;
  meal_plan_dirty?: boolean;
  review?: PlanReviewDetail;
}> {
  return coachRequest(`/me/plan-reviews/${encodeURIComponent(jobId)}/nutrition/generate-plan`, {
    method: "POST",
    token,
  });
}

export function approvePlanReview(token: string, jobId: string): Promise<{ status: string }> {
  return coachRequest<{ status: string }>(`/me/plan-reviews/${encodeURIComponent(jobId)}/approve`, {
    method: "POST",
    token,
  });
}

export function regeneratePlanReview(
  token: string,
  jobId: string,
  overrides?: Record<string, unknown>,
): Promise<PlanReviewDetail> {
  const idempotencyKey = `regen-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return coachRequest<PlanReviewDetail>(`/me/plan-reviews/${encodeURIComponent(jobId)}/regenerate`, {
    method: "POST",
    token,
    body: overrides ?? {},
    headers: { "Idempotency-Key": idempotencyKey },
  });
}

// ─── Live (Calls) ───────────────────────────────────────────────────────────

/** Current live session row, or `{ status: "none" }` when the coach is offline. */
export interface CoachLiveCurrent {
  id?: string;
  title?: string | null;
  status: string | null;
  started_at?: string | null;
  provider_channel_id?: string | null;
  audience_count?: number;
}

export interface CoachLiveSessionStats {
  session_id: string;
  status: string;
  audience_count: number;
  watching_now?: number;
}

export type CoachLiveChatMessage = import("./api").CoachingLiveChatMessage;

/** Host join payload returned by `/live/start` (Agora app_id/channel/token/uid). */
export interface CoachLiveStart {
  session_id: string;
  provider: string;
  app_id: string;
  channel: string;
  token: string;
  uid: number;
  role: string;
  status: string;
  title: string | null;
  token_expires_at?: string | null;
}

export function getCurrentLive(token: string): Promise<CoachLiveCurrent> {
  return coachRequest<CoachLiveCurrent>("/live/current", { token });
}

export interface CoachLiveSessionRow {
  id: string;
  title: string | null;
  status: string;
  scheduled_start_at?: string | null;
  scheduled_end_at?: string | null;
  description?: string | null;
  is_public?: boolean | null;
}

export function listCoachLiveSessions(
  token: string,
): Promise<{ sessions: CoachLiveSessionRow[] }> {
  return coachRequest<{ sessions: CoachLiveSessionRow[] }>("/live-sessions", { token });
}

/** Announce an upcoming call. `is_public` = whole FitFo app; otherwise community. */
export function createCoachLiveSession(
  token: string,
  input: {
    title: string;
    scheduled_start_at: string;
    description?: string;
    is_public?: boolean;
  },
): Promise<CoachLiveSessionRow> {
  return coachRequest<CoachLiveSessionRow>("/live-sessions", {
    method: "POST",
    token,
    body: {
      title: input.title,
      description: input.description,
      scheduled_start_at: input.scheduled_start_at,
      is_public: Boolean(input.is_public),
      status: "scheduled",
    },
  });
}

export function updateCoachLiveSession(
  token: string,
  sessionId: string,
  patch: {
    title?: string;
    scheduled_start_at?: string;
    status?: string;
    is_public?: boolean;
  },
): Promise<CoachLiveSessionRow> {
  return coachRequest<CoachLiveSessionRow>(
    `/live-sessions/${encodeURIComponent(sessionId)}`,
    { method: "PATCH", token, body: patch },
  );
}

/** Re-send the “Call tonight” push for a scheduled session. */
export function reannounceCoachLiveSession(
  token: string,
  sessionId: string,
): Promise<{
  ok: boolean;
  session_id: string;
  recipients?: number;
  tokens?: number;
  is_public?: boolean;
}> {
  return coachRequest<{
    ok: boolean;
    session_id: string;
    recipients?: number;
    tokens?: number;
    is_public?: boolean;
  }>(`/live-sessions/${encodeURIComponent(sessionId)}/reannounce`, {
    method: "POST",
    token,
  });
}

export function startLive(
  token: string,
  title: string,
  isPublic = false,
): Promise<CoachLiveStart> {
  return coachRequest<CoachLiveStart>("/live/start", {
    method: "POST",
    token,
    body: { title, is_public: isPublic },
  });
}

export function endLive(token: string, sessionId: string): Promise<Row> {
  return coachRequest<Row>(`/live-sessions/${encodeURIComponent(sessionId)}/end`, {
    method: "POST",
    token,
  });
}

export function joinLiveAsHost(token: string, sessionId: string): Promise<CoachLiveStart> {
  return coachRequest<CoachLiveStart>(`/live-sessions/${encodeURIComponent(sessionId)}/join`, {
    method: "POST",
    token,
  });
}

export function getLiveSessionStats(token: string, sessionId: string): Promise<CoachLiveSessionStats> {
  return coachRequest<CoachLiveSessionStats>(
    `/live-sessions/${encodeURIComponent(sessionId)}/stats`,
    { token },
  );
}

export function getCoachLiveChat(
  token: string,
  sessionId: string,
): Promise<{ messages: CoachLiveChatMessage[] }> {
  return coachRequest<{ messages: CoachLiveChatMessage[] }>(
    `/live-sessions/${encodeURIComponent(sessionId)}/chat`,
    { token },
  );
}

export function sendCoachLiveChat(
  token: string,
  sessionId: string,
  message: string,
  messageType: "message" | "reaction" = "message",
): Promise<CoachLiveChatMessage> {
  return coachRequest<CoachLiveChatMessage>(
    `/live-sessions/${encodeURIComponent(sessionId)}/chat`,
    {
      method: "POST",
      token,
      body: { message, message_type: messageType },
    },
  );
}

export interface CoachLiveChatMute {
  coach_id: string;
  user_id: string;
  muted_until: string | null;
}

/** Active live-chat mutes for a session (shared across duo co-hosts). */
export function getCoachLiveChatMutes(
  token: string,
  sessionId: string,
): Promise<{ mutes: CoachLiveChatMute[] }> {
  return coachRequest<{ mutes: CoachLiveChatMute[] }>(
    `/live-sessions/${encodeURIComponent(sessionId)}/mutes`,
    { token },
  );
}

/** Mute a participant's live chat for a preset duration. */
export function muteLiveChatParticipant(
  token: string,
  sessionId: string,
  userId: string,
  duration: CoachMuteDuration,
): Promise<CoachLiveChatMute> {
  return coachRequest<CoachLiveChatMute>(
    `/live-sessions/${encodeURIComponent(sessionId)}/mutes`,
    { method: "PUT", token, body: { user_id: userId, duration } },
  );
}

/** Lift a participant's live-chat mute. */
export function unmuteLiveChatParticipant(
  token: string,
  sessionId: string,
  userId: string,
): Promise<CoachLiveChatMute> {
  return coachRequest<CoachLiveChatMute>(
    `/live-sessions/${encodeURIComponent(sessionId)}/mutes/${encodeURIComponent(userId)}`,
    { method: "DELETE", token },
  );
}

// ─── Direct messages (coach 1:1 thread) ──────────────────────────────────────

export interface ChatAttachment {
  id: string;
  url: string;
  content_type: string;
  filename: string;
}

export interface CoachChatMessage {
  id: string;
  content: string;
  created_at: string | null;
  message_type: string;
  attachments: ChatAttachment[];
  author: { id: string; name: string; is_coach?: boolean; client_id?: string };
}

export interface CoachChatThread {
  current_user_id: string;
  messages: CoachChatMessage[];
}

/** Load the coach's 1:1 thread with a client. */
export function getClientThread(token: string, clientId: string): Promise<CoachChatThread> {
  return coachRequest<CoachChatThread>(
    `/clients/${encodeURIComponent(clientId)}/messages`,
    { token },
  );
}

/** Send a message to a client's thread as the coach. */
export async function sendClientMessage(
  token: string,
  clientId: string,
  content: string,
): Promise<CoachChatMessage> {
  const res = await coachRequest<{ message: CoachChatMessage }>(
    `/clients/${encodeURIComponent(clientId)}/messages`,
    { method: "POST", token, body: { content } },
  );
  return res.message;
}

// ─── Coach chat (Whop embedded) ─────────────────────────────────────────────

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

export function fetchCoachChatConfig(token: string): Promise<CoachChatConfig> {
  return coachRequest<CoachChatConfig>("/me/chat/config", { token });
}

export function fetchCoachChatToken(token: string): Promise<{ token: string }> {
  return coachRequest<{ token: string }>("/me/chat/token", { method: "POST", token });
}

export function listCoachChatRooms(token: string): Promise<{ rooms: CoachChatRoom[] }> {
  return coachRequest<{ rooms: CoachChatRoom[] }>("/me/chat/rooms", { token });
}

// ─── Coach room chat (native) + moderation ───────────────────────────────────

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
  messages: CoachChatMessage[];
  member_mutes: CoachMemberMute[];
}

/** Load a shared room (general/announcements/ask) as the coach, with mute state. */
export function getRoomMessages(token: string, roomId: string): Promise<CoachRoomThread> {
  return coachRequest<CoachRoomThread>(
    `/me/chat/rooms/${encodeURIComponent(roomId)}/messages`,
    { token },
  );
}

/** Post to a shared room as the coach. */
export async function sendRoomMessage(
  token: string,
  roomId: string,
  content: string,
): Promise<CoachChatMessage> {
  const res = await coachRequest<{ message: CoachChatMessage }>(
    `/me/chat/rooms/${encodeURIComponent(roomId)}/messages`,
    { method: "POST", token, body: { content } },
  );
  return res.message;
}

/** Post a pic or form video to Ask as the coach. */
export async function sendRoomMessageWithMedia(
  token: string,
  roomId: string,
  content: string,
  asset: { uri: string; mimeType?: string | null; kind: "image" | "video" },
): Promise<CoachChatMessage> {
  const mime =
    asset.mimeType?.trim() ||
    (asset.kind === "video" ? guessVideoMimeFromUri(asset.uri) : guessImageMimeFromUri(asset.uri));
  const name =
    asset.kind === "video"
      ? mime === "video/quicktime"
        ? "form.mov"
        : "form.mp4"
      : mime === "image/png"
        ? "progress.png"
        : mime === "image/webp"
          ? "progress.webp"
          : "progress.jpg";

  const form = new FormData();
  form.append("content", content);
  form.append(
    "file",
    {
      uri: asset.uri,
      name,
      type: mime,
    } as unknown as Blob,
  );

  let res: Response;
  try {
    res = await fetch(
      `${COACHING_API_BASE}/me/chat/rooms/${encodeURIComponent(roomId)}/messages/media`,
      {
        method: "POST",
        headers: { "X-Coach-Token": token },
        body: form,
      },
    );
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

  const data = (await res.json()) as { message: CoachChatMessage };
  return data.message;
}

function guessImageMimeFromUri(uri: string): string {
  const lower = uri.split("?")[0]?.toLowerCase() ?? "";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function guessVideoMimeFromUri(uri: string): string {
  const lower = uri.split("?")[0]?.toLowerCase() ?? "";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".m4v")) return "video/mp4";
  return "video/mp4";
}

/** Moderation: remove a message from one of the coach's rooms. */
export function deleteRoomMessage(
  token: string,
  roomId: string,
  messageId: string,
): Promise<void> {
  return coachRequest<void>(
    `/me/chat/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
    { method: "DELETE", token },
  );
}

export function listMemberMutes(token: string): Promise<{ mutes: CoachMemberMute[] }> {
  return coachRequest<{ mutes: CoachMemberMute[] }>("/me/chat/member-mutes", { token });
}

/** Mute (timed) or unmute a client in the coach's group channels. */
export function setMemberMute(
  token: string,
  body: { client_id: string; muted: boolean; duration?: CoachMuteDuration },
): Promise<{ client_id: string; muted: boolean; muted_until: string | null }> {
  return coachRequest<{ client_id: string; muted: boolean; muted_until: string | null }>(
    "/me/chat/member-mutes",
    { method: "PUT", token, body },
  );
}

// ─── Private 1:1 calls ───────────────────────────────────────────────────

export type {
  PrivateCall,
  PrivateCallJoin,
  PrivateCallMediaMode,
  PrivateCallStatus,
} from "./privateCallTypes";

export function startPrivateCall(
  token: string,
  clientId: string,
  mediaMode: PrivateCallMediaMode = "video",
): Promise<PrivateCall> {
  return coachRequest<PrivateCall>("/private-calls", {
    method: "POST",
    token,
    body: { client_id: clientId, media_mode: mediaMode },
  });
}

export function getCoachPrivateCall(token: string, callId: string): Promise<PrivateCall> {
  return coachRequest<PrivateCall>(`/private-calls/${encodeURIComponent(callId)}`, { token });
}

export function getCoachActivePrivateCall(token: string): Promise<PrivateCall> {
  return coachRequest<PrivateCall>("/private-calls/active", { token });
}

export function cancelPrivateCall(token: string, callId: string): Promise<PrivateCall> {
  return coachRequest<PrivateCall>(`/private-calls/${encodeURIComponent(callId)}/cancel`, {
    method: "POST",
    token,
  });
}

export function endCoachPrivateCall(token: string, callId: string): Promise<PrivateCall> {
  return coachRequest<PrivateCall>(`/private-calls/${encodeURIComponent(callId)}/end`, {
    method: "POST",
    token,
  });
}

export function joinCoachPrivateCall(token: string, callId: string): Promise<PrivateCall> {
  return coachRequest<PrivateCall>(`/private-calls/${encodeURIComponent(callId)}/join`, {
    method: "POST",
    token,
  });
}
