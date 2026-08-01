import type {
  AccountStatusRequest,
  AccountStatusResponse,
  AppleSignInRequest,
  AppleSignInResponse,
  GoogleSignInRequest,
  GoogleSignInResponse,
  PasswordAuthResponse,
  PasswordLoginRequest,
  EmailLoginRequest,
  RequestPasswordResetRequest,
  RequestPasswordResetResponse,
  FindAccountRequest,
  FindAccountResponse,
  ResetPasswordRequest,
  EmailSignupRequest,
  PasswordSignupRequest,
  AuthMethodsResponse,
  LinkMethodResponse,
  LinkPhoneSendResponse,
  MergeAccountResponse,
  MergePhoneSendResponse,
  BodyWeightEntryCreateRequest,
  BodyWeightEntryRecord,
  BodyProgressGoalRecord,
  BodyProgressGoalUpsertRequest,
  BodyWaistEntryCreateRequest,
  BodyWaistEntryRecord,
  UserCustomExerciseCreateRequest,
  UserCustomExerciseRecord,
  CompletedWorkoutCreateRequest,
  CompletedWorkoutRecord,
  CompletedWorkoutUpdateRequest,
  CreatorCodeRedeemRequest,
  CreatorCodeRedeemResponse,
  CreatorCodeValidateRequest,
  CreatorCodeValidateResponse,
  CreatorPassRedeemRequest,
  CreatorPassRedeemResponse,
  CsvImportResponse,
  ExerciseFormGuideData,
  ActiveWorkoutPresencePayload,
  FriendChallengeCreateRequest,
  FriendChallengeListResponse,
  FriendChallengeRecord,
  FriendProfileResponse,
  FriendRequestsResponse,
  FriendsListResponse,
  WorkoutTogetherInviteRequest,
  LeaderboardResponse,
  LiveHopInResponse,
  LiveWorkoutLeaderboardResponse,
  LiftLatestSetSnapshot,
  IngestRequest,
  IngestResponse,
  JobResponse,
  MeResponse,
  PatchProfileRequest,
  SaveInstagramHandleRequest,
  SaveInstagramHandleResponse,
  SaveOnboardingRequest,
  SaveOnboardingResponse,
  SaveEmailRequest,
  SaveEmailResponse,
  SaveUsernameRequest,
  SaveUsernameResponse,
  SavedWorkoutRecord,
  SavedWorkoutUpdateRequest,
  SavedWorkoutUpsertRequest,
  ScheduledWorkoutCreateRequest,
  ScheduledWorkoutRecord,
  ScheduledWorkoutUpdateRequest,
  SendEmailOtpRequest,
  SendEmailOtpResponse,
  SendOtpRequest,
  SendOtpResponse,
  UsernameCheckResponse,
  VerifyEmailOtpRequest,
  VerifyEmailOtpResponse,
  VerifyOtpRequest,
  VerifyOtpResponse,
  WorkoutPlan,
  WorkoutGroupCreateRequest,
  WorkoutGroupPresenceRequest,
  WorkoutGroupResponse,
  WorkoutPost,
  WorkoutPostCreateRequest,
  WorkoutRow,
  CoachingClientMe,
  CoachingIntakeSubmission,
  ClientNutrition,
  NutritionLogEntry,
  NutritionFoodItem,
  NutritionFoodDetails,
  NutritionAiParseResult,
  NutritionMealPlan,
  NutritionMealPlanMeal,
  NutritionSavedMeal,
  NutritionTargets,
  ChallengeRecord,
  ChallengeDetail,
  ChallengeListResponse,
  ChallengeCreateRequest,
  ChallengeMessage,
  ChallengeVerificationPost,
  ChallengeVoteValue,
  PublicChallengeDetail,
  PublicChallengeListResponse,
} from "../types";

import Constants from "expo-constants";

import { getAppVersionPlatform, getNativeAppVersion } from "./appVersion";
import { normalizeWeightUnit } from "./measurementUnits";
import type { RevenueCatSyncSubscriptionSnapshot } from "./revenueCat";
import type { PrivateCall } from "./privateCallTypes";
import type {
  CommunityAdjustmentResult,
  CommunityChangeRequestPhoto,
  CommunityChangeRequestResponse,
  CommunityChangeRequestStatus,
  CommunityCheckInInput,
  CommunityCurrentResponse,
  CommunityExerciseLogInput,
  CommunityIntakeResponse,
  CommunityNextWorkoutResponse,
  CommunityProgrammingIntake,
  CommunityProgram,
  CommunityProgramAdjustment,
  CommunityWorkoutCompletionResponse,
} from "./communityProgramming";

export function logRevenueCatSyncError(
  context: string,
  error: unknown,
  subscription?: RevenueCatSyncSubscriptionSnapshot | null,
) {
  const payload = {
    message: error instanceof Error ? error.message : String(error),
    status: error instanceof ApiError ? error.status : undefined,
    subscription,
    error,
  };
  // Fire-and-forget background sync — warn instead of error so transient
  // network hiccups don't surface as a blocking LogBox overlay in dev.
  const isTransient =
    !(error instanceof ApiError) ||
    error.status === 0 ||
    AUTH_INFRASTRUCTURE_STATUSES.has(error.status);
  const log = isTransient ? console.warn : console.error;
  log(`[RevenueCat] ${context}`, payload);
}

const PRODUCTION_API_BASE = "https://api.fitfo.app";
const LOCAL_DEV_API_BASE = "http://localhost:8000";

function trimTrailingSlash(url: string): string {
  return url.replace(/\/$/, "");
}

function normalizeApiBaseCandidate(url: string): string {
  return trimTrailingSlash(url.trim());
}

/** LAN / localhost bases must never ship in TestFlight or App Store builds. */
export function isDevOnlyApiBase(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.endsWith(".local")
    ) {
      return true;
    }
    if (
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return true;
    }
    if (parsed.protocol === "http:") {
      return true;
    }
  } catch {
    return true;
  }
  return false;
}

/** Resolve API host — env at build time, app.config extra, then safe release default. */
export function getApiBaseUrl(): string {
  const candidates: string[] = [];
  const fromEnv = normalizeApiBaseCandidate(process.env.EXPO_PUBLIC_API_URL ?? "");
  if (fromEnv) {
    candidates.push(fromEnv);
  }

  const extra = Constants.expoConfig?.extra as Record<string, unknown> | undefined;
  const fromExtra = normalizeApiBaseCandidate(
    typeof extra?.apiUrl === "string" ? extra.apiUrl : "",
  );
  if (fromExtra && !candidates.includes(fromExtra)) {
    candidates.push(fromExtra);
  }

  if (__DEV__) {
    return candidates[0] ?? LOCAL_DEV_API_BASE;
  }

  for (const candidate of candidates) {
    if (!isDevOnlyApiBase(candidate)) {
      return candidate;
    }
  }

  if (candidates.length > 0) {
    console.warn(
      "[Fitfo API] Release build had dev-only API URL; using production:",
      candidates[0],
    );
  }

  return PRODUCTION_API_BASE;
}

function resolveRequestApiBase(init?: RequestOptions): string {
  return init?.apiBaseUrl ?? getApiBaseUrl();
}

export interface AppVersionRequirementsResponse {
  minimum_supported_version: string;
  update_required: boolean;
}

export interface TranslationBatchRequest {
  targetLanguage: string;
  targetLanguageName?: string;
  strings: string[];
}

export interface TranslationBatchResponse {
  target_language: string;
  translations: Record<string, string>;
}

export async function fetchAppVersionRequirements(params: {
  appVersion: string;
  platform: "ios" | "android";
}): Promise<AppVersionRequirementsResponse> {
  const query = new URLSearchParams({
    app_version: params.appVersion,
    platform: params.platform,
  });
  return request<AppVersionRequirementsResponse>(`/app/version?${query}`);
}

export interface AppTopStreakEntry {
  rank: number;
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  current_streak_days: number;
}

export interface AppCommunityStatsResponse {
  total_users: number;
  top_streaks?: AppTopStreakEntry[];
}

export async function fetchAppCommunityStats(): Promise<AppCommunityStatsResponse> {
  return request<AppCommunityStatsResponse>("/app/community-stats");
}

export interface AppPublicUser {
  id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url: string;
}

export interface AppUsersResponse {
  users: AppPublicUser[];
}

export async function fetchAppUsers(
  limit = 12,
): Promise<AppUsersResponse> {
  const query = new URLSearchParams({
    limit: String(Math.max(1, Math.min(limit, 24))),
  });
  return request<AppUsersResponse>(`/app/users?${query}`);
}

export async function translateAppStrings(
  params: TranslationBatchRequest,
): Promise<TranslationBatchResponse> {
  const init: RequestOptions = {
    method: "POST",
    body: JSON.stringify({
      target_language: params.targetLanguage,
      target_language_name: params.targetLanguageName,
      strings: params.strings,
    }),
    retries: 1,
    timeoutMs: 45_000,
  };

  try {
    return await request<TranslationBatchResponse>("/app/translations", init);
  } catch (error) {
    if (
      __DEV__ &&
      error instanceof ApiError &&
      error.status === 404 &&
      getApiBaseUrl() !== LOCAL_DEV_API_BASE
    ) {
      return request<TranslationBatchResponse>("/app/translations", {
        ...init,
        apiBaseUrl: LOCAL_DEV_API_BASE,
        retries: 0,
        timeoutMs: 12_000,
      });
    }
    throw error;
  }
}

// ─── Paywall / IAP policy (App Store Guideline 3.1.1) ──────────────────────
//
// Any future paywall in the iOS build MUST use StoreKit via Apple's In-App
// Purchase system (we recommend `react-native-purchases` / RevenueCat). Do
// NOT add calls to a web-hosted Stripe/Paddle/LemonSqueezy checkout here,
// do NOT add "subscribe on our website" buttons, and do NOT deep-link to
// an external purchase URL for digital unlocks. Apple will reject the
// binary. Android can keep a Play Billing path (also via RevenueCat).
//
// Backend subscription verification must validate Apple App Store Server
// receipts — never trust the client's claim of purchase status.
// ───────────────────────────────────────────────────────────────────────────

export class ApiError extends Error {
  status: number;
  code?: string;
  mergeMethod?: "apple" | "google" | "phone";
  fieldErrors?: Record<string, string>;

  constructor(
    status: number,
    message: string,
    options?: {
      code?: string;
      mergeMethod?: "apple" | "google" | "phone";
      fieldErrors?: Record<string, string>;
    },
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = options?.code;
    this.mergeMethod = options?.mergeMethod;
    this.fieldErrors = options?.fieldErrors;
  }
}

export const AUTH_SERVER_UNAVAILABLE_TITLE = "Servers might be down";
export const AUTH_SERVER_UNAVAILABLE_MESSAGE =
  "We're having trouble reaching FitFo right now. Please try again in a few minutes.";

/** Shown when a request fails due to timeout or unreachable servers (not the user's Wi‑Fi). */
export const FITFO_UNAVAILABLE_MESSAGE =
  "FitFo is having trouble right now. Please try again in a moment.";

const AUTH_INFRASTRUCTURE_STATUSES = new Set([0, 408, 425, 429, 500, 502, 503, 504]);

/** Network, timeout, or upstream failures — not wrong OTP / validation. */
export function isAuthInfrastructureError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return AUTH_INFRASTRUCTURE_STATUSES.has(error.status);
  }
  if (error instanceof TypeError) {
    const message = error.message.toLowerCase();
    return (
      message.includes("network request failed") ||
      message.includes("failed to fetch")
    );
  }
  return false;
}

function defaultMessageForStatus(status: number): string {
  switch (status) {
    case 502:
    case 503:
    case 504:
      return "Service temporarily unavailable. Please try again in a moment.";
    case 404:
      return "Resource not found.";
    case 401:
    case 403:
      return "Request not authorized.";
    default:
      return `Something went wrong (${status}). Please try again.`;
  }
}

function looksLikeHtmlPayload(text: string): boolean {
  const t = text.trim().toLowerCase();
  return (
    t.startsWith("<!doctype") ||
    t.startsWith("<html") ||
    t.includes("<html") ||
    t.includes("<body") ||
    t.includes("nginx/") ||
    t.includes("bad gateway")
  );
}

/** Turn proxy/HTML error pages into a short user-facing string. */
function humanizeErrorPayload(status: number, rawBody: string): string {
  const body = rawBody.trim();
  if (!body) {
    return defaultMessageForStatus(status);
  }
  if (looksLikeHtmlPayload(body)) {
    return defaultMessageForStatus(status);
  }
  if (body.length > 280) {
    return defaultMessageForStatus(status);
  }
  return body;
}

function normalizeApiErrorMessage(message: string): string {
  if (/free plan|within this week on the free plan|maxed out your imported workouts/i.test(message)) {
    return "Fitfo could not complete that request because the API is out of date. Please try again after the app updates.";
  }
  if (message === "chat_unavailable") {
    return "Messaging isn't available right now. Check-ins and live calls still work.";
  }
  if (message === "invalid_code") {
    return "That code wasn't found. Use the code from your payment receipt email, or email support@fitfo.app.";
  }
  if (message === "code_already_claimed") {
    return "This code was already used on another account. Email support@fitfo.app if that's not right.";
  }
  if (message === "community_unavailable") {
    return "We couldn't set up the Jacob & Nuno community right now. Try again in a moment or email support@fitfo.app.";
  }
  if (message === "redeem_failed" || message === "preview_failed") {
    return "Something went wrong joining your community. Try again or email support@fitfo.app.";
  }
  if (message === "not_linked") {
    return "We couldn't connect your coaching account yet. Pull to refresh and try again, or email support@fitfo.app.";
  }
  if (message === "email_already_linked") {
    return "This email is still tied to a previous coaching account. Pull to refresh, or email support@fitfo.app and we can reset it.";
  }
  return message;
}

function formatValidationLocation(loc: unknown): string {
  if (!Array.isArray(loc)) {
    return "";
  }
  return loc
    .map((part) => String(part))
    .filter((part) => !["body", "query", "path"].includes(part))
    .join(".");
}

function messageFromValidationDetail(detail: unknown): string | null {
  if (!Array.isArray(detail)) {
    return null;
  }
  const messages = detail
    .map((entry) => {
      if (!entry || typeof entry !== "object") {
        return null;
      }
      const record = entry as { loc?: unknown; msg?: unknown };
      if (typeof record.msg !== "string" || !record.msg.trim()) {
        return null;
      }
      const loc = formatValidationLocation(record.loc);
      return loc ? `${loc}: ${record.msg.trim()}` : record.msg.trim();
    })
    .filter((value): value is string => Boolean(value));

  if (messages.length === 0) {
    return null;
  }
  return messages.slice(0, 3).join("\n");
}

interface RequestOptions extends RequestInit {
  accessToken?: string;
  apiBaseUrl?: string;
  /**
   * Number of *additional* attempts for transient failures. Defaults to a
   * small retry budget for idempotent (GET/HEAD) requests and 0 for
   * mutations so we never accidentally double-write. Pass `0` to opt out.
   */
  retries?: number;
  /** Per-attempt timeout in ms before the request is aborted and retried. */
  timeoutMs?: number;
}

// Statuses that are typically transient (proxy warm-up, cold starts, rate
// limits) and safe to retry for idempotent requests.
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const DEFAULT_REQUEST_TIMEOUT_MS = 15000;
const DEFAULT_IDEMPOTENT_RETRIES = 2;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "AbortError"
  );
}

/** Exponential backoff with jitter, capped so the UI never hangs too long. */
function retryDelayMs(retryNumber: number): number {
  const base = 400 * 2 ** (retryNumber - 1);
  return Math.min(base + Math.random() * 200, 2500);
}

async function performFetch(
  path: string,
  init: RequestOptions | undefined,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init?.signal ?? undefined;
  const onExternalAbort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort);
    }
  }

  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const apiBaseUrl = resolveRequestApiBase(init);
  const {
    accessToken,
    apiBaseUrl: _apiBaseUrl,
    retries: _retries,
    timeoutMs: _timeoutMs,
    ...fetchInit
  } = init ?? {};

  try {
    return await fetch(`${apiBaseUrl}${path}`, {
      ...fetchInit,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(accessToken
          ? {
              Authorization: `Bearer ${accessToken}`,
              "X-App-Version": getNativeAppVersion(),
              "X-App-Platform": getAppVersionPlatform(),
            }
          : {}),
        ...fetchInit.headers,
      },
    });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

async function errorFromResponse(response: Response): Promise<ApiError> {
  const body = await response.text().catch(() => "");
  let message = defaultMessageForStatus(response.status);
  let code: string | undefined;
  let mergeMethod: "apple" | "google" | "phone" | undefined;
  let fieldErrors: Record<string, string> | undefined;

  try {
    const parsed = JSON.parse(body) as { detail?: unknown; error?: unknown };
    const detail = parsed.detail ?? parsed.error;
    const validationMessage = messageFromValidationDetail(detail);
    if (validationMessage) {
      message = validationMessage;
    } else if (
      detail &&
      typeof detail === "object" &&
      !Array.isArray(detail) &&
      typeof (detail as { message?: unknown }).message === "string"
    ) {
      const structured = detail as {
        message?: string;
        code?: string;
        method?: string;
        field_errors?: Record<string, unknown>;
      };
      message = structured.message?.trim() || message;
      code = structured.code?.trim() || undefined;
      if (
        structured.method === "apple" ||
        structured.method === "google" ||
        structured.method === "phone"
      ) {
        mergeMethod = structured.method;
      }
      if (
        structured.field_errors &&
        typeof structured.field_errors === "object" &&
        !Array.isArray(structured.field_errors)
      ) {
        const mapped: Record<string, string> = {};
        for (const [key, value] of Object.entries(structured.field_errors)) {
          if (typeof value === "string" && value.trim()) {
            mapped[key] = value.trim();
          }
        }
        if (Object.keys(mapped).length > 0) {
          fieldErrors = mapped;
        }
      }
    } else if (typeof detail === "string" && detail.trim()) {
      message = looksLikeHtmlPayload(detail)
        ? defaultMessageForStatus(response.status)
        : detail.trim();
    }
  } catch {
    message = humanizeErrorPayload(response.status, body);
  }

  return new ApiError(response.status, normalizeApiErrorMessage(message), {
    code,
    mergeMethod,
    fieldErrors,
  });
}

export async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const idempotent = method === "GET" || method === "HEAD";
  const maxRetries = init?.retries ?? (idempotent ? DEFAULT_IDEMPOTENT_RETRIES : 0);
  const timeoutMs = init?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

  let attempt = 0;

  for (;;) {
    let response: Response;

    try {
      response = await performFetch(path, init, timeoutMs);
    } catch (error) {
      // Network failure or our own timeout abort. Caller-driven aborts are
      // surfaced immediately; everything else is retried when the caller
      // opted in via `retries` (including idempotent POST mutations).
      const externallyAborted = Boolean(init?.signal?.aborted);
      if (attempt < maxRetries && !externallyAborted) {
        attempt += 1;
        await sleep(retryDelayMs(attempt));
        continue;
      }
      if (externallyAborted) {
        throw error;
      }
      const message = isAbortError(error)
        ? "The request timed out. Please try again."
        : FITFO_UNAVAILABLE_MESSAGE;
      throw new ApiError(0, message);
    }

    if (!response.ok) {
      const apiError = await errorFromResponse(response);
      if (
        attempt < maxRetries &&
        RETRYABLE_STATUS.has(apiError.status)
      ) {
        attempt += 1;
        await sleep(retryDelayMs(attempt));
        continue;
      }
      throw apiError;
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const bodyText = await response.text();
    if (!bodyText.trim()) {
      return undefined as T;
    }

    try {
      return JSON.parse(bodyText) as T;
    } catch {
      throw new ApiError(
        response.status,
        "The server returned an unexpected response.",
      );
    }
  }
}

function normalizeLoggedField(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return "";
}

function normalizeCompletedWorkoutRecord(
  record: CompletedWorkoutRecord,
): CompletedWorkoutRecord {
  // Defensive normalization: older records or backend transforms may return
  // `logged_weight` / `logged_reps` or numeric values.
  const exercises = Array.isArray(record.exercises) ? record.exercises : [];

  return {
    ...record,
    exercises: exercises.map((exercise: any) => {
      const sets = Array.isArray(exercise?.sets) ? exercise.sets : [];
      return {
        ...exercise,
        sets: sets.map((set: any) => {
          const weightUnit = normalizeWeightUnit(
            set?.weightUnit ?? set?.weight_unit,
          );
          return {
            ...set,
            loggedWeight: normalizeLoggedField(set?.loggedWeight ?? set?.logged_weight),
            loggedReps: normalizeLoggedField(set?.loggedReps ?? set?.logged_reps),
            rir: normalizeLoggedField(set?.rir ?? set?.RIR),
            ...(weightUnit ? { weightUnit } : {}),
          };
        }),
      };
    }),
  };
}

export async function createIngestionJob(
  sourceUrl: string,
  accessToken: string,
): Promise<IngestResponse> {
  const body: IngestRequest = { source_url: sourceUrl };

  return request<IngestResponse>("/ingest", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function getJob(
  jobId: string,
  accessToken: string,
): Promise<JobResponse> {
  return request<JobResponse>(`/jobs/${jobId}`, {
    accessToken,
  });
}

export async function getWorkoutByJob(
  jobId: string,
  accessToken: string,
): Promise<WorkoutRow> {
  return request<WorkoutRow>(`/jobs/${jobId}/workout`, {
    accessToken,
  });
}

export async function fetchExerciseById(
  exerciseId: string,
): Promise<ExerciseFormGuideData> {
  return request<ExerciseFormGuideData>(
    `/exercises/${encodeURIComponent(exerciseId)}`,
  );
}

export async function resolveExerciseByName(
  name: string,
): Promise<ExerciseFormGuideData | null> {
  const res = await fetch(
    `${getApiBaseUrl()}/exercises/resolve?name=${encodeURIComponent(name)}`,
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`resolve exercise failed: ${res.status}`);
  return res.json() as Promise<ExerciseFormGuideData>;
}

export async function checkAccountStatus(
  phone: string,
  countryCode?: string,
): Promise<AccountStatusResponse> {
  const body: AccountStatusRequest = {
    phone,
    ...(countryCode ? { country_code: countryCode } : {}),
  };

  return request<AccountStatusResponse>("/auth/account-status", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function validateCreatorCode(
  accessToken: string,
  body: CreatorCodeValidateRequest,
): Promise<CreatorCodeValidateResponse> {
  return request<CreatorCodeValidateResponse>("/billing/creator-code/validate", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function redeemCreatorCode(
  accessToken: string,
  body: CreatorCodeRedeemRequest,
): Promise<CreatorCodeRedeemResponse> {
  return request<CreatorCodeRedeemResponse>("/billing/creator-code/redeem", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export interface NotificationOpenRequest {
  kind: string;
  promo_code?: string | null;
}

export interface NotificationOpenResponse {
  ok: boolean;
  recorded: boolean;
}

export async function recordNotificationOpen(
  accessToken: string,
  body: NotificationOpenRequest,
): Promise<NotificationOpenResponse> {
  return request<NotificationOpenResponse>("/notifications/events/open", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function redeemCreatorPass(
  accessToken: string,
  body: CreatorPassRedeemRequest,
): Promise<CreatorPassRedeemResponse> {
  return request<CreatorPassRedeemResponse>("/billing/creator-pass/redeem", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

// ─── Referrals ─────────────────────────────────────────────────────────────

export interface ReferralItem {
  name: string;
  avatar_url?: string | null;
  status?: string | null;
  joined_at?: string | null;
}

export interface ReferralSummary {
  code: string;
  link: string;
  referred_count: number;
  rewarded_count: number;
  months_earned: number;
  pro_bonus_expires_at?: string | null;
  referrals: ReferralItem[];
}

export interface ReferralValidateResponse {
  valid: boolean;
  referrer_name?: string;
}

export interface ReferralRedeemResponse {
  ok: boolean;
  referred_reward_days: number;
  referrer_name?: string | null;
}

/** The current user's invite code, link, and referral progress. */
export async function fetchReferralSummary(
  accessToken: string,
): Promise<ReferralSummary> {
  return request<ReferralSummary>("/referrals/me", { accessToken });
}

/** Confirm/prefill an invite code on the signup screen (no auth needed). */
export async function validateReferralCode(
  code: string,
): Promise<ReferralValidateResponse> {
  return request<ReferralValidateResponse>(
    `/referrals/validate?code=${encodeURIComponent(code)}`,
  );
}

/** Apply an invite code for the signed-in (newly created) account. */
export async function redeemReferralCode(
  accessToken: string,
  code: string,
): Promise<ReferralRedeemResponse> {
  return request<ReferralRedeemResponse>("/referrals/redeem", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ code }),
  });
}

export async function sendOtp(
  body: SendOtpRequest,
): Promise<SendOtpResponse> {
  const digits = body.phone.replace(/\D/g, "");
  const phoneTail = digits.length >= 4 ? digits.slice(-4) : digits || "?";
  // Metro / Xcode / adb logcat — use when debugging “send code” failures.
  console.log("[Fitfo OTP] POST /auth/send-otp →", {
    intent: body.intent,
    phoneTail,
    signupHasFullName:
      body.intent === "signup"
        ? Boolean((body.full_name ?? "").trim())
        : undefined,
    apiUrl: getApiBaseUrl(),
  });

  try {
    const response = await request<SendOtpResponse>("/auth/send-otp", {
      method: "POST",
      body: JSON.stringify(body),
    });
    console.log("[Fitfo OTP] send-otp OK:", {
      twilioFlowStatus: response.status,
      normalized_phone: response.normalized_phone,
      messagePreview: response.message?.slice(0, 80),
    });
    return response;
  } catch (error) {
    if (error instanceof ApiError) {
      console.log("[Fitfo OTP] send-otp FAILED:", {
        status: error.status,
        message: error.message,
      });
    } else {
      console.log("[Fitfo OTP] send-otp FAILED:", error);
    }
    throw error;
  }
}

export async function verifyOtp(
  body: VerifyOtpRequest,
): Promise<VerifyOtpResponse> {
  return request<VerifyOtpResponse>("/auth/verify-otp", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

const emailLogHint = (email: string): string => {
  const clean = (email || "").trim().toLowerCase();
  const at = clean.indexOf("@");
  if (at <= 0) return "***";
  return `${clean[0]}***@${clean.slice(at + 1)}`;
};

export async function sendEmailOtp(
  body: SendEmailOtpRequest,
): Promise<SendEmailOtpResponse> {
  // Metro / Xcode / adb logcat — use when debugging "send code" failures.
  console.log("[Fitfo OTP] POST /auth/send-email-otp →", {
    intent: body.intent,
    emailHint: emailLogHint(body.email),
    signupHasFullName:
      body.intent === "signup"
        ? Boolean((body.full_name ?? "").trim())
        : undefined,
    apiUrl: getApiBaseUrl(),
  });

  try {
    const response = await request<SendEmailOtpResponse>(
      "/auth/send-email-otp",
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    );
    console.log("[Fitfo OTP] send-email-otp OK:", {
      status: response.status,
      emailHint: emailLogHint(response.email),
      messagePreview: response.message?.slice(0, 80),
    });
    return response;
  } catch (error) {
    if (error instanceof ApiError) {
      console.log("[Fitfo OTP] send-email-otp FAILED:", {
        status: error.status,
        message: error.message,
      });
    } else {
      console.log("[Fitfo OTP] send-email-otp FAILED:", error);
    }
    throw error;
  }
}

export async function verifyEmailOtp(
  body: VerifyEmailOtpRequest,
): Promise<VerifyEmailOtpResponse> {
  return request<VerifyEmailOtpResponse>("/auth/verify-email-otp", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function appleSignIn(
  body: AppleSignInRequest,
): Promise<AppleSignInResponse> {
  return request<AppleSignInResponse>("/auth/apple", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function googleSignIn(
  body: GoogleSignInRequest,
): Promise<GoogleSignInResponse> {
  return request<GoogleSignInResponse>("/auth/google", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function emailSignup(
  body: EmailSignupRequest,
): Promise<PasswordAuthResponse> {
  return request<PasswordAuthResponse>("/auth/email/signup", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function emailLogin(
  body: EmailLoginRequest,
): Promise<PasswordAuthResponse> {
  return request<PasswordAuthResponse>("/auth/email/login", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function requestPasswordReset(
  body: RequestPasswordResetRequest,
): Promise<RequestPasswordResetResponse> {
  return request<RequestPasswordResetResponse>("/auth/email/request-password-reset", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function findAccount(
  body: FindAccountRequest,
): Promise<FindAccountResponse> {
  return request<FindAccountResponse>("/auth/find-account", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function resetPassword(
  body: ResetPasswordRequest,
): Promise<PasswordAuthResponse> {
  return request<PasswordAuthResponse>("/auth/email/reset-password", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function passwordSignup(
  body: PasswordSignupRequest,
): Promise<PasswordAuthResponse> {
  return request<PasswordAuthResponse>("/auth/password/signup", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function passwordLogin(
  body: PasswordLoginRequest,
): Promise<PasswordAuthResponse> {
  return request<PasswordAuthResponse>("/auth/password/login", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

// ── linked sign-in methods (settings) ────────────────────────────────────────

export async function getAuthMethods(
  accessToken: string,
): Promise<AuthMethodsResponse> {
  return request<AuthMethodsResponse>("/auth/methods", {
    method: "GET",
    accessToken,
  });
}

export async function linkGoogleAccount(
  accessToken: string,
  idToken: string,
): Promise<LinkMethodResponse> {
  return request<LinkMethodResponse>("/auth/link/google", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ id_token: idToken }),
  });
}

export async function unlinkGoogleAccount(
  accessToken: string,
): Promise<AuthMethodsResponse> {
  return request<AuthMethodsResponse>("/auth/unlink/google", {
    method: "DELETE",
    accessToken,
  });
}

export async function linkAppleAccount(
  accessToken: string,
  identityToken: string,
  rawNonce?: string,
): Promise<LinkMethodResponse> {
  return request<LinkMethodResponse>("/auth/link/apple", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ identity_token: identityToken, raw_nonce: rawNonce }),
  });
}

export async function linkPhoneSend(
  accessToken: string,
  phone: string,
  countryCode?: string,
  smsMarketingConsent = true,
): Promise<LinkPhoneSendResponse> {
  return request<LinkPhoneSendResponse>("/auth/link/phone/send", {
    method: "POST",
    accessToken,
    body: JSON.stringify({
      phone,
      sms_marketing_consent: smsMarketingConsent,
      ...(countryCode ? { country_code: countryCode } : {}),
    }),
  });
}

export async function linkPhoneVerify(
  accessToken: string,
  phone: string,
  code: string,
  countryCode?: string,
  smsMarketingConsent = true,
): Promise<LinkMethodResponse> {
  return request<LinkMethodResponse>("/auth/link/phone/verify", {
    method: "POST",
    accessToken,
    body: JSON.stringify({
      phone,
      code,
      sms_marketing_consent: smsMarketingConsent,
      ...(countryCode ? { country_code: countryCode } : {}),
    }),
  });
}

export async function linkEmailAccount(
  accessToken: string,
  email: string,
  password: string,
): Promise<LinkMethodResponse> {
  return request<LinkMethodResponse>("/auth/link/email", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ email, password }),
  });
}

export async function removeLoginCredential(
  accessToken: string,
  credentialId: string,
): Promise<AuthMethodsResponse> {
  return request<AuthMethodsResponse>(
    `/auth/methods/login-credentials/${encodeURIComponent(credentialId)}`,
    {
      method: "DELETE",
      accessToken,
    },
  );
}

export async function unlinkPrimaryEmailPassword(
  accessToken: string,
): Promise<LinkMethodResponse> {
  return request<LinkMethodResponse>("/auth/unlink/email-password", {
    method: "DELETE",
    accessToken,
  });
}

export type MergeAccountMethod = "apple" | "google" | "phone";

export interface MergeAccountRequestBody {
  method: MergeAccountMethod;
  identity_token?: string;
  raw_nonce?: string;
  id_token?: string;
  phone?: string;
  country_code?: string;
  code?: string;
}

export async function mergePhoneSend(
  accessToken: string,
  phone: string,
  countryCode?: string,
): Promise<MergePhoneSendResponse> {
  return request<MergePhoneSendResponse>("/auth/merge/phone/send", {
    method: "POST",
    accessToken,
    body: JSON.stringify({
      phone,
      ...(countryCode ? { country_code: countryCode } : {}),
    }),
  });
}

export async function mergeAccounts(
  accessToken: string,
  body: MergeAccountRequestBody,
): Promise<MergeAccountResponse> {
  return request<MergeAccountResponse>("/auth/merge", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export function isIdentityConflictError(
  error: unknown,
): error is ApiError & { mergeMethod: MergeAccountMethod } {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    error.code === "identity_conflict" &&
    (error.mergeMethod === "apple" ||
      error.mergeMethod === "google" ||
      error.mergeMethod === "phone")
  );
}

export async function getCurrentUser(
  accessToken: string,
): Promise<MeResponse> {
  return request<MeResponse>("/auth/me", {
    method: "GET",
    accessToken,
  });
}

export async function startFreeAccess(accessToken: string): Promise<MeResponse> {
  return request<MeResponse>("/auth/free-access", {
    method: "POST",
    accessToken,
  });
}

export async function patchProfile(
  accessToken: string,
  body: PatchProfileRequest,
): Promise<MeResponse> {
  return request<MeResponse>("/auth/me", {
    method: "PATCH",
    accessToken,
    body: JSON.stringify(body),
  });
}

function guessImageMimeFromUri(uri: string): string {
  const lower = uri.split("?")[0]?.toLowerCase() ?? "";
  if (lower.endsWith(".png")) {
    return "image/png";
  }
  if (lower.endsWith(".webp")) {
    return "image/webp";
  }
  return "image/jpeg";
}

export async function uploadProfileAvatar(
  accessToken: string,
  asset: { uri: string; mimeType?: string | null },
): Promise<MeResponse> {
  const mime = asset.mimeType?.trim() || guessImageMimeFromUri(asset.uri);
  const name =
    mime === "image/png"
      ? "avatar.png"
      : mime === "image/webp"
        ? "avatar.webp"
        : "avatar.jpg";

  const form = new FormData();
  form.append(
    "file",
    {
      uri: asset.uri,
      name,
      type: mime,
    } as unknown as Blob,
  );

  const response = await fetch(`${getApiBaseUrl()}/auth/me/avatar`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: form,
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = defaultMessageForStatus(response.status);
    try {
      const parsed = JSON.parse(bodyText) as { detail?: unknown };
      const detail = parsed.detail;
      if (typeof detail === "string" && detail.trim()) {
        message = looksLikeHtmlPayload(detail)
          ? defaultMessageForStatus(response.status)
          : detail.trim();
      }
    } catch {
      message = humanizeErrorPayload(response.status, bodyText);
    }
    throw new ApiError(response.status, normalizeApiErrorMessage(message));
  }

  return response.json() as Promise<MeResponse>;
}

/**
 * Upload a workout-export CSV (Hevy/Strong/generic). The backend parses the
 * file into one or more workouts and persists each to ``saved_workouts``.
 */
export async function importWorkoutsFromCsv(
  accessToken: string,
  asset: { uri: string; name?: string | null; mimeType?: string | null; size?: number | null },
): Promise<CsvImportResponse> {
  const name = (asset.name?.trim() || "workouts.csv").replace(/[^A-Za-z0-9._-]+/g, "_");
  const mime = asset.mimeType?.trim() || "text/csv";

  const form = new FormData();
  form.append(
    "file",
    {
      uri: asset.uri,
      name,
      type: mime,
    } as unknown as Blob,
  );

  const response = await fetch(`${getApiBaseUrl()}/imports/workouts/csv`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: form,
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = defaultMessageForStatus(response.status);
    try {
      const parsed = JSON.parse(bodyText) as { detail?: unknown };
      const detail = parsed.detail;
      if (typeof detail === "string" && detail.trim()) {
        message = looksLikeHtmlPayload(detail)
          ? defaultMessageForStatus(response.status)
          : detail.trim();
      }
    } catch {
      message = humanizeErrorPayload(response.status, bodyText);
    }
    throw new ApiError(response.status, normalizeApiErrorMessage(message));
  }

  return response.json() as Promise<CsvImportResponse>;
}

export async function deleteProfileAvatar(accessToken: string): Promise<MeResponse> {
  return request<MeResponse>("/auth/me/avatar", {
    method: "DELETE",
    accessToken,
  });
}

export interface SyncRevenueCatUserResponse {
  ok: boolean;
  supabase_user_id: string;
  revenuecat_app_user_id: string;
}

interface SyncRevenueCatUserRequest {
  subscription?: RevenueCatSyncSubscriptionSnapshot;
}

/**
 * Tell the backend to upsert the RevenueCat ↔ Supabase user mapping for
 * the signed-in user. The client doesn't need to send identity fields —
 * the server pulls phone / Apple provider id from the authenticated
 * profile and sets ``revenuecat_app_user_id`` equal to ``profiles.id``
 * (matching what the RC SDK is configured with on this device).
 *
 * Called after auth restore / login / signup, alongside Purchases.logIn.
 */
export async function syncRevenueCatUser(
  accessToken: string,
  subscription?: RevenueCatSyncSubscriptionSnapshot | null,
): Promise<SyncRevenueCatUserResponse> {
  const body: SyncRevenueCatUserRequest = {};
  if (subscription) {
    body.subscription = subscription;
  }
  return request<SyncRevenueCatUserResponse>("/revenuecat/sync-user", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
    // Idempotent upsert — safe to retry on transient network failures.
    retries: 2,
    timeoutMs: 20_000,
  });
}

/** Register device for server-driven push notifications. */
export async function registerExpoPushToken(
  accessToken: string,
  expoPushToken: string,
  timezone?: string,
): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>("/auth/expo-push-token", {
    method: "POST",
    accessToken,
    body: JSON.stringify({
      expo_push_token: expoPushToken,
      ...(timezone ? { timezone } : {}),
    }),
  });
}

/**
 * Sync the device IANA timezone to the profile, independent of push
 * permission. Server-side streak day bucketing uses profiles.timezone; when
 * it is unset the server falls back to UTC, which drifts from the on-device
 * streak for non-UTC users. Best-effort: swallow errors.
 */
export async function syncDeviceTimezone(
  accessToken: string,
): Promise<{ ok: boolean }> {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim();
  if (!timezone) {
    return { ok: false };
  }
  return request<{ ok: boolean }>("/auth/timezone", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ timezone }),
  });
}

export async function saveOnboarding(
  accessToken: string,
  body: SaveOnboardingRequest,
): Promise<SaveOnboardingResponse> {
  return request<SaveOnboardingResponse>("/auth/onboarding", {
    method: "PUT",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function saveMeasurementUnit(
  accessToken: string,
  measurementUnit: "imperial" | "metric",
): Promise<{ ok: boolean; measurement_unit: "imperial" | "metric" }> {
  // Soft-succeed on older API builds / pre-migration so unit toggles never
  // break the app. Local AsyncStorage remains the source of truth until sync.
  try {
    return await request("/auth/measurement-unit", {
      method: "POST",
      accessToken,
      body: JSON.stringify({ measurement_unit: measurementUnit }),
    });
  } catch {
    return { ok: true, measurement_unit: measurementUnit };
  }
}

export async function checkUsername(
  accessToken: string,
  username: string,
): Promise<UsernameCheckResponse> {
  const query = new URLSearchParams({ username });
  return request<UsernameCheckResponse>(`/auth/username/check?${query}`, {
    accessToken,
  });
}

/**
 * Public username availability check — used by the onboarding carousel before
 * the user has an access token. Race conditions vs. {@link saveUsername} are
 * resolved by the API's 409 response, so a "yes available" answer is a
 * best-effort hint, not a hold.
 */
export async function checkUsernameAvailability(
  username: string,
): Promise<UsernameCheckResponse> {
  const query = new URLSearchParams({ username });
  return request<UsernameCheckResponse>(
    `/auth/username/availability?${query}`,
  );
}

export async function saveUsername(
  accessToken: string,
  body: SaveUsernameRequest,
): Promise<SaveUsernameResponse> {
  return request<SaveUsernameResponse>("/auth/username", {
    method: "PUT",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function saveProfileEmail(
  accessToken: string,
  body: SaveEmailRequest,
): Promise<SaveEmailResponse> {
  const { logChatDebug, logChatError } = await import("./chatDebug");
  logChatDebug("api.saveProfileEmail.start", { email: body.email });
  try {
    const response = await request<SaveEmailResponse>("/auth/email", {
      method: "PUT",
      accessToken,
      body: JSON.stringify(body),
    });
    logChatDebug("api.saveProfileEmail.ok", {
      email: response.profile.email,
      profileId: response.profile.id,
    });
    return response;
  } catch (error) {
    logChatError("api.saveProfileEmail.failed", error, { email: body.email });
    throw error;
  }
}

export async function saveInstagramHandle(
  accessToken: string,
  body: SaveInstagramHandleRequest,
): Promise<SaveInstagramHandleResponse> {
  return request<SaveInstagramHandleResponse>("/auth/instagram-handle", {
    method: "PUT",
    accessToken,
    body: JSON.stringify(body),
  });
}

export interface InstagramLookupResponse {
  status: "valid" | "invalid" | "unavailable";
  username: string;
  reason?: string;
  display_name?: string | null;
  profile_picture_url?: string | null;
  followers_count?: number | null;
  following_count?: number | null;
  posts_count?: number | null;
  bio?: string | null;
  is_private?: boolean | null;
  is_verified_on_instagram?: boolean | null;
  source?: string | null;
}

export async function lookupInstagramProfile(
  accessToken: string,
  username: string,
): Promise<InstagramLookupResponse> {
  const response = await performFetch(
    "/instagram/lookup",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ username }),
      retries: 0,
      timeoutMs: 45000,
    },
    45000,
  );

  let parsed: InstagramLookupResponse | null = null;
  try {
    parsed = (await response.json()) as InstagramLookupResponse;
  } catch {
    parsed = null;
  }

  if (parsed && typeof parsed.status === "string") {
    return parsed;
  }

  if (!response.ok) {
    throw await errorFromResponse(response);
  }

  throw new ApiError(500, "Invalid Instagram lookup response");
}

export function instagramHandleSaveErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409) {
      return "That Instagram handle is already linked to another Fitfo account.";
    }
    if (/profiles_instagram_handle_lower_key/i.test(error.message)) {
      return "That Instagram handle is already linked to another Fitfo account.";
    }
    return error.message;
  }
  return error instanceof Error
    ? error.message
    : "Unable to save that Instagram handle right now.";
}

export interface DeleteAccountResponse {
  ok: boolean;
  message: string;
  apple_revoked: boolean;
}

/**
 * Permanently delete the authenticated user's account (App Store 5.1.1(v)).
 * The server cascades deletion across every table the user owns and asks
 * Apple to revoke Sign-in-with-Apple refresh tokens when configured.
 */
export async function deleteAccount(
  accessToken: string,
): Promise<DeleteAccountResponse> {
  return request<DeleteAccountResponse>("/auth/me", {
    method: "DELETE",
    accessToken,
    retries: 1,
    timeoutMs: 45_000,
  });
}

export async function listSavedWorkouts(
  accessToken: string,
): Promise<SavedWorkoutRecord[]> {
  const rows = await request<SavedWorkoutRecord[]>("/saved-workouts", {
    method: "GET",
    accessToken,
  });
  return Array.isArray(rows) ? rows : [];
}

export async function saveWorkoutForLater(
  accessToken: string,
  body: SavedWorkoutUpsertRequest,
): Promise<SavedWorkoutRecord> {
  return request<SavedWorkoutRecord>("/saved-workouts", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function updateSavedWorkout(
  accessToken: string,
  savedWorkoutId: string,
  body: SavedWorkoutUpdateRequest,
): Promise<SavedWorkoutRecord> {
  return request<SavedWorkoutRecord>(`/saved-workouts/${savedWorkoutId}`, {
    method: "PATCH",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function deleteSavedWorkout(
  accessToken: string,
  savedWorkoutId: string,
): Promise<SavedWorkoutRecord> {
  return request<SavedWorkoutRecord>(`/saved-workouts/${savedWorkoutId}`, {
    method: "DELETE",
    accessToken,
  });
}

export async function listCompletedWorkouts(
  accessToken: string,
): Promise<CompletedWorkoutRecord[]> {
  const rows = await request<CompletedWorkoutRecord[]>("/completed-workouts", {
    method: "GET",
    accessToken,
  });
  if (!Array.isArray(rows)) {
    return [];
  }
  return rows.map(normalizeCompletedWorkoutRecord);
}

export async function getCompletedWorkout(
  accessToken: string,
  completedWorkoutId: string,
): Promise<CompletedWorkoutRecord> {
  const row = await request<CompletedWorkoutRecord>(`/completed-workouts/${completedWorkoutId}`, {
    method: "GET",
    accessToken,
  });
  return normalizeCompletedWorkoutRecord(row);
}

export async function createCompletedWorkout(
  accessToken: string,
  body: CompletedWorkoutCreateRequest,
): Promise<CompletedWorkoutRecord> {
  // Finishing a workout can be slow on cellular / cold API; the server also
  // dedupes by started_at so a timeout retry will not double-write.
  const row = await request<CompletedWorkoutRecord>("/completed-workouts", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
    timeoutMs: 45_000,
    retries: 2,
  });
  return normalizeCompletedWorkoutRecord(row);
}

export async function createRestDayWorkout(
  accessToken: string,
): Promise<CompletedWorkoutRecord> {
  const row = await request<CompletedWorkoutRecord>(
    "/completed-workouts/rest-day",
    {
      method: "POST",
      accessToken,
    },
  );
  return normalizeCompletedWorkoutRecord(row);
}

export interface FitFoWorkoutScoreApiResponse {
  score: number;
  letter_grade: string;
  breakdown: Array<{
    id: string;
    label: string;
    description: string;
    points: number;
    maxPoints: number;
  }>;
  disclaimer: string;
  ai_powered: boolean;
}

export interface FitFoWorkoutScoreApiRequest {
  title: string;
  exercises: CompletedWorkoutRecord["exercises"];
  duration_sec: number;
  workout_type?: string | null;
  prior_workout_count?: number;
  prior_tonnage?: number | null;
  pr_count?: number;
  athlete?: {
    goals?: string[];
    weight_lbs?: number | null;
    height_inches?: number | null;
    experience_level?: string | null;
    days_per_week?: number | null;
    age?: number | null;
    sex?: string | null;
  };
}

export async function fetchFitFoWorkoutScore(
  accessToken: string,
  body: FitFoWorkoutScoreApiRequest,
): Promise<FitFoWorkoutScoreApiResponse> {
  return request<FitFoWorkoutScoreApiResponse>("/completed-workouts/fitfo-score", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function updateCompletedWorkout(
  accessToken: string,
  completedWorkoutId: string,
  body: CompletedWorkoutUpdateRequest,
): Promise<CompletedWorkoutRecord> {
  const row = await request<CompletedWorkoutRecord>(
    `/completed-workouts/${completedWorkoutId}`,
    {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(body),
    },
  );
  return normalizeCompletedWorkoutRecord(row);
}

export async function deleteCompletedWorkout(
  accessToken: string,
  completedWorkoutId: string,
): Promise<void> {
  const response = await fetch(
    `${getApiBaseUrl()}/completed-workouts/${encodeURIComponent(completedWorkoutId)}`,
    {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    let message = defaultMessageForStatus(response.status);
    try {
      const parsed = JSON.parse(body) as { detail?: unknown };
      const detail = parsed.detail;
      if (typeof detail === "string" && detail.trim()) {
        message = looksLikeHtmlPayload(detail)
          ? defaultMessageForStatus(response.status)
          : detail.trim();
      }
    } catch {
      message = humanizeErrorPayload(response.status, body);
    }

    throw new ApiError(response.status, normalizeApiErrorMessage(message));
  }
}

export async function listWorkoutPosts(
  accessToken: string,
): Promise<WorkoutPost[]> {
  return request<WorkoutPost[]>("/workout-posts", {
    method: "GET",
    accessToken,
  });
}

export async function createWorkoutPost(
  accessToken: string,
  body: WorkoutPostCreateRequest,
): Promise<WorkoutPost> {
  return request<WorkoutPost>("/workout-posts", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function uploadWorkoutPostPhoto(
  accessToken: string,
  asset: { uri: string; mimeType?: string | null },
): Promise<string> {
  const mime = asset.mimeType?.trim() || guessImageMimeFromUri(asset.uri);
  const name =
    mime === "image/png"
      ? "post.png"
      : mime === "image/webp"
        ? "post.webp"
        : "post.jpg";

  const form = new FormData();
  form.append(
    "file",
    {
      uri: asset.uri,
      name,
      type: mime,
    } as unknown as Blob,
  );

  const response = await fetch(`${getApiBaseUrl()}/workout-posts/photo`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: form,
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = defaultMessageForStatus(response.status);
    try {
      const parsed = JSON.parse(bodyText) as { detail?: unknown };
      const detail = parsed.detail;
      if (typeof detail === "string" && detail.trim()) {
        message = looksLikeHtmlPayload(detail)
          ? defaultMessageForStatus(response.status)
          : detail.trim();
      }
    } catch {
      message = humanizeErrorPayload(response.status, bodyText);
    }
    throw new ApiError(response.status, normalizeApiErrorMessage(message));
  }

  const parsed = (await response.json()) as { photo_url?: string };
  if (!parsed.photo_url) {
    throw new ApiError(response.status, "Photo upload did not return a URL.");
  }
  return parsed.photo_url;
}

export async function deleteWorkoutPost(
  accessToken: string,
  postId: string,
): Promise<void> {
  const response = await fetch(
    `${getApiBaseUrl()}/workout-posts/${encodeURIComponent(postId)}`,
    {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    let message = defaultMessageForStatus(response.status);
    try {
      const parsed = JSON.parse(body) as { detail?: unknown };
      const detail = parsed.detail;
      if (typeof detail === "string" && detail.trim()) {
        message = looksLikeHtmlPayload(detail)
          ? defaultMessageForStatus(response.status)
          : detail.trim();
      }
    } catch {
      message = humanizeErrorPayload(response.status, body);
    }
    throw new ApiError(response.status, normalizeApiErrorMessage(message));
  }
}

// ── Coaching (client side) ──────────────────────────────────────────────

export async function fetchCoachingClientMe(
  accessToken: string,
): Promise<CoachingClientMe> {
  return request<CoachingClientMe>("/coaching/client/me", {
    method: "GET",
    accessToken,
  });
}

export type DailyDashboardTargetKey =
  | "calories"
  | "protein"
  | "steps"
  | "water"
  | "cardio";

export interface DailyDashboardTarget {
  key: DailyDashboardTargetKey | string;
  current: number;
  target: number;
  unit: string;
  progress: number;
  on_track: boolean;
}

export interface ClientDailyDashboard {
  linked: boolean;
  available: boolean;
  reason?: string | null;
  date?: string;
  client_id?: string | null;
  coach_id?: string | null;
  header: {
    coach?: {
      id: string;
      name?: string | null;
      handle?: string | null;
      brand_name?: string | null;
      photo_url?: string | null;
    } | null;
    program_name?: string | null;
    current_week?: number | null;
    total_weeks?: number | null;
    phase?: string | null;
    primary_goal?: string | null;
    latest_coach_update?: {
      id?: string;
      kind?: string;
      preview?: string;
      created_at?: string | null;
    } | null;
    latest_review?: {
      id?: string;
      coach_feedback?: string | null;
      coach_adjustments?: Record<string, unknown> | null;
      reviewed_at?: string | null;
      review_state?: string | null;
    } | null;
    plan_delivery_status?: string | null;
  } | null;
  today_workout: {
    state: "ready" | "completed" | "rest" | "unavailable" | "continue" | "locked" | string;
    kind?: "workout" | "cardio" | "recovery" | "swim" | string | null;
    reason?: string | null;
    available_on?: string | null;
    workout?: {
      name?: string | null;
      day?: number | null;
      exercise_count?: number | null;
      focus?: string | null;
      kind?: "swim" | string | null;
      swim?: {
        total_distance?: number | null;
        unit?: string | null;
        estimated_minutes?: number | null;
        target_rpe?: number | null;
      } | null;
    } | null;
    cardio?: {
      id?: string | null;
      weekday?: number | null;
      modality?: string | null;
      duration_min?: number | null;
      notes?: string | null;
      completed?: boolean | null;
    } | null;
    week_number?: number | null;
    day?: number | null;
    session_id?: string | null;
    phase?: string | null;
  } | null;
  daily_targets: {
    available: boolean;
    items: DailyDashboardTarget[];
    reason?: string | null;
  };
  next_action: {
    key: string;
    label: string;
    subtitle?: string | null;
  } | null;
  weekly_progress: {
    workouts?: {
      available?: boolean;
      planned?: number;
      completed?: number;
      adherence_pct?: number | null;
      week_number?: number | null;
    };
    nutrition_adherence_pct?: number | null;
    avg_steps?: number | null;
    latest_weight_lbs?: number | null;
    weight_trend?: {
      direction?: "up" | "down" | "flat" | string;
      delta_lbs?: number | null;
    } | null;
    checkin?: {
      due?: boolean;
      submitted?: boolean;
      days_left?: number | null;
      label?: string | null;
    } | null;
  } | null;
}

/** Hub daily coaching command center — composed from existing coaching sources. */
export async function fetchClientDailyDashboard(
  accessToken: string,
  coachId?: string | null,
): Promise<ClientDailyDashboard> {
  const query = coachId?.trim()
    ? `?coach_id=${encodeURIComponent(coachId.trim())}`
    : "";
  return request<ClientDailyDashboard>(`/coaching/client/daily-dashboard${query}`, {
    method: "GET",
    accessToken,
  });
}

export async function claimCoaching(
  accessToken: string,
  code: string,
): Promise<{ claimed: boolean; coach?: { name?: string; brand_name?: string } | null }> {
  return request<{ claimed: boolean; coach?: { name?: string; brand_name?: string } | null }>(
    "/coaching/client/claim",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ code }),
    },
  );
}

export async function completeCoachingWorkout(
  accessToken: string,
  body: {
    week?: number;
    day?: number;
    name?: string;
    program_id?: string;
    duration_min?: number;
    started_at?: string;
    logs?: Array<{
      exercise_name: string;
      set_number: number;
      reps?: number;
      weight_lbs?: number;
      notes?: string;
    }>;
  },
): Promise<unknown> {
  return request<unknown>("/coaching/client/workout-complete", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export interface CoachingWorkoutLogEntry {
  id: string;
  session_id: string;
  exercise_name: string;
  set_number: number;
  reps: number | null;
  weight_lbs: number | null;
  rpe: number | null;
  notes: string | null;
  original_weight_lbs: number | null;
  original_reps: number | null;
  edited_at: string | null;
  created_at: string;
}

export async function getCoachingWorkoutLogs(
  accessToken: string,
  sessionId: string,
): Promise<{ logs: CoachingWorkoutLogEntry[] }> {
  return request<{ logs: CoachingWorkoutLogEntry[] }>(
    `/coaching/client/sessions/${sessionId}/workout-logs`,
    {
      method: "GET",
      accessToken,
    },
  );
}

/** Self-edit a previously logged set (e.g. fixing a typo'd weight/rep entry). */
export async function updateCoachingWorkoutLog(
  accessToken: string,
  logId: string,
  body: { weight_lbs?: number; reps?: number },
): Promise<CoachingWorkoutLogEntry> {
  return request<CoachingWorkoutLogEntry>(
    `/coaching/client/workout-logs/${logId}`,
    {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(body),
    },
  );
}

export type CoachingProgramWeekAssignment = {
  day: number;
  weekday: number;
};

export async function scheduleCoachingProgramWeek(
  accessToken: string,
  week = 1,
  assignments?: CoachingProgramWeekAssignment[],
): Promise<{ scheduled_count: number }> {
  return request<{ scheduled_count: number }>("/coaching/client/schedule-program", {
    method: "POST",
    accessToken,
    body: JSON.stringify({
      week,
      ...(assignments && assignments.length > 0 ? { assignments } : {}),
    }),
  });
}

// ── Scheduled 1:1 calls (client side) ───────────────────────────────────

export type ClientScheduledCallStatus =
  | "pending"
  | "confirmed"
  | "declined"
  | "cancelled"
  | "completed";

export type ClientScheduledCall = {
  id: string;
  coach_id: string;
  client_id: string;
  title: string;
  note?: string | null;
  scheduled_start_at: string;
  duration_minutes: number;
  requires_approval: boolean;
  status: ClientScheduledCallStatus | string;
  media_mode: string;
  responded_at?: string | null;
  private_call_id?: string | null;
  started_at?: string | null;
  /** True when the call is close enough in time to join. */
  can_start: boolean;
};

/** Upcoming calls the coach booked with this athlete. */
export async function fetchClientScheduledCalls(
  accessToken: string,
  options?: { coachId?: string | null; includePast?: boolean },
): Promise<{ calls: ClientScheduledCall[] }> {
  const params = new URLSearchParams();
  if (options?.coachId) params.set("coach_id", options.coachId);
  if (options?.includePast) params.set("include_past", "true");
  const query = params.toString();
  return request<{ calls: ClientScheduledCall[] }>(
    `/coaching/client/scheduled-calls${query ? `?${query}` : ""}`,
    { method: "GET", accessToken },
  );
}

export async function acceptClientScheduledCall(
  accessToken: string,
  callId: string,
): Promise<ClientScheduledCall> {
  return request<ClientScheduledCall>(
    `/coaching/client/scheduled-calls/${encodeURIComponent(callId)}/accept`,
    { method: "POST", accessToken },
  );
}

export async function declineClientScheduledCall(
  accessToken: string,
  callId: string,
  reason?: string,
): Promise<ClientScheduledCall> {
  return request<ClientScheduledCall>(
    `/coaching/client/scheduled-calls/${encodeURIComponent(callId)}/decline`,
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ reason: reason ?? null }),
    },
  );
}

export async function cancelClientScheduledCall(
  accessToken: string,
  callId: string,
  reason?: string,
): Promise<ClientScheduledCall> {
  return request<ClientScheduledCall>(
    `/coaching/client/scheduled-calls/${encodeURIComponent(callId)}/cancel`,
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ reason: reason ?? null }),
    },
  );
}

export type CoachingCardioWeekAssignment = { id: string; weekday: number };

export async function scheduleCoachingCardioWeek(
  accessToken: string,
  week: number,
  assignments: CoachingCardioWeekAssignment[],
): Promise<{ week: number; cardio: unknown[] }> {
  return request<{ week: number; cardio: unknown[] }>("/coaching/client/schedule-cardio", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ week, assignments }),
  });
}

export async function logCoachingCardio(
  accessToken: string,
  body: {
    modality: string;
    duration_min: number;
    notes?: string;
    source_cardio_id?: string;
    program_week?: number;
    date?: string;
    distance?: number;
    distance_unit?: "mi" | "km";
    intensity?: "easy" | "moderate" | "hard";
    calories?: number;
    avg_hr?: number;
    metrics?: Record<string, unknown>;
    route?: Array<[number, number]>;
  },
): Promise<{ log: Record<string, unknown> }> {
  return request<{ log: Record<string, unknown> }>("/coaching/client/cardio-logs", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

function intakeCompatibilityNote(submission: CoachingIntakeSubmission): string {
  const label = (value: string) =>
    value
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (character) => character.toUpperCase());
  const lines = [
    "COACHING BRIEF",
    submission.preferred_name?.trim()
      ? `Name: ${submission.preferred_name.trim()}`
      : null,
    `Goal: ${label(submission.primary_goal)}`,
    `Success looks like: ${submission.goal_detail.trim()}`,
    `Timeframe: ${label(submission.goal_timeframe)}`,
    `Experience: ${label(submission.experience_level)}`,
    `Training days: ${submission.training_days.map(label).join(", ")}`,
    `Session length: ${submission.time_per_session} min`,
    `Equipment: ${submission.equipment.map(label).join(", ")}`,
    `Nutrition: ${label(submission.nutrition_support)}`,
    submission.food_restrictions?.trim()
      ? `Food restrictions: ${submission.food_restrictions.trim()}`
      : null,
    submission.injuries?.trim() ? `Injuries or limitations: ${submission.injuries.trim()}` : null,
    submission.extra_notes?.trim() ? `Additional notes: ${submission.extra_notes.trim()}` : null,
  ].filter((line): line is string => Boolean(line));

  // The legacy check-in endpoint accepts a maximum 2,000-character note.
  return lines.join("\n").slice(0, 1900);
}

export async function getCoachingIntake(
  accessToken: string,
): Promise<{ intake: CoachingIntakeSubmission | null }> {
  return request<{ intake: CoachingIntakeSubmission | null }>("/coaching/client/intake", {
    method: "GET",
    accessToken,
  });
}

export async function submitCoachingIntake(
  accessToken: string,
  body: CoachingIntakeSubmission,
): Promise<{ intake_completed: boolean; used_compatibility_path?: boolean }> {
  const localPhotos = body.localPhotos ?? [];
  const retained =
    body.retained_photos ??
    (body.photos ?? [])
      .filter((photo) => photo.url && photo.angle)
      .map((photo) => ({ angle: photo.angle, url: photo.url as string }));

  const payload = {
    preferred_name: body.preferred_name,
    primary_goal: body.primary_goal,
    goal_detail: body.goal_detail,
    goal_timeframe: body.goal_timeframe,
    experience_level: body.experience_level,
    training_days: body.training_days,
    time_per_session: body.time_per_session,
    equipment: body.equipment,
    nutrition_support: body.nutrition_support,
    food_restrictions: body.food_restrictions,
    injuries: body.injuries,
    extra_notes: body.extra_notes,
    extra: body.extra,
    retained_photos: retained.length ? retained : undefined,
  };

  try {
    if (localPhotos.length) {
      const form = new FormData();
      form.append("payload", JSON.stringify(payload));
      form.append(
        "photo_angles",
        JSON.stringify(localPhotos.map((photo) => photo.angle)),
      );
      for (const [index, photo] of localPhotos.entries()) {
        const name = `intake-${photo.angle || index}.jpg`.replace(/[^A-Za-z0-9._-]+/g, "_");
        form.append(
          "photos",
          {
            uri: photo.uri,
            name,
            type: photo.mimeType?.trim() || "image/jpeg",
          } as unknown as Blob,
        );
      }
      const response = await fetch(`${getApiBaseUrl()}/coaching/client/intake`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
      });
      if (!response.ok) {
        throw await errorFromResponse(response);
      }
      return response.json() as Promise<{ intake_completed: boolean }>;
    }

    return await request<{ intake_completed: boolean }>("/coaching/client/intake", {
      method: "POST",
      accessToken,
      body: JSON.stringify(payload),
    });
  } catch (error) {
    // Older deployed APIs do not have /coaching/client/intake yet. Their
    // check-in endpoint is authenticated and coach-visible, so preserve the
    // complete brief there rather than trapping the client behind a 404.
    if (!(error instanceof ApiError) || error.status !== 404) {
      throw error;
    }
    await submitCoachingCheckin(accessToken, {
      notes: intakeCompatibilityNote(body),
    });
    return { intake_completed: true, used_compatibility_path: true };
  }
}

export async function reportDislikedExercise(
  accessToken: string,
  exerciseName: string,
): Promise<{ ok: boolean; disliked_exercises?: string[] }> {
  try {
    return await request<{ ok: boolean; disliked_exercises?: string[] }>(
      "/coaching/client/exercise-preferences/dislike",
      {
        method: "POST",
        accessToken,
        body: JSON.stringify({ exercise_name: exerciseName.trim() }),
      },
    );
  } catch (error) {
    // Coaching clients without the endpoint deployed still keep local dislikes.
    if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
      return { ok: false };
    }
    throw error;
  }
}

export async function requestCoachingPlanChanges(
  accessToken: string,
  requestNote: string,
): Promise<{ ok: boolean; status: string; deliver_at?: string | null }> {
  return request<{ ok: boolean; status: string; deliver_at?: string | null }>(
    "/coaching/client/plan/change-request",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ request: requestNote }),
    },
  );
}

export type DailyPulseQuestion = {
  id: string;
  section: "workout" | "nutrition" | "cardio" | "overall" | string;
  prompt: string;
  low_label: string;
  high_label: string;
};

export type DailyCheckinToday = {
  date: string;
  questions: DailyPulseQuestion[];
  sections: { id: string; label: string }[];
  answers: Record<string, number>;
  checkin: Record<string, unknown> | null;
  completed: boolean;
};

export async function getDailyCheckinToday(
  accessToken: string,
  date?: string,
): Promise<DailyCheckinToday> {
  const q = date ? `?date=${encodeURIComponent(date)}` : "";
  return request<DailyCheckinToday>(`/coaching/client/checkin/today${q}`, {
    method: "GET",
    accessToken,
  });
}

/** One past daily check-in row, as stored in coaching_daily_checkins. */
export interface DailyCheckinHistoryItem {
  id?: string;
  date: string;
  weight?: number | null;
  daily_steps?: number | null;
  sleep_hours?: number | null;
  hunger?: number | null;
  soreness?: number | null;
  mood?: number | null;
  notes?: string | null;
  photo_url?: string | null;
  photo_urls?: WeeklyCheckInPhoto[] | null;
  submitted_at?: string | null;
}

/** Past daily check-ins for the member (newest first) — powers their review screen. */
export async function listDailyCheckins(
  accessToken: string,
  limit = 60,
): Promise<DailyCheckinHistoryItem[]> {
  return request<DailyCheckinHistoryItem[]>(
    `/coaching/client/checkin/history?limit=${encodeURIComponent(String(limit))}`,
    { method: "GET", accessToken },
  );
}

export async function uploadDailyCheckinPhoto(
  accessToken: string,
  photo: {
    uri: string;
    mimeType?: string | null;
    name?: string | null;
    angle?: "front" | "side" | "back" | string;
  },
): Promise<WeeklyCheckInPhoto> {
  return uploadDailyCheckinMedia(accessToken, { ...photo, kind: "photo" });
}

export async function uploadDailyCheckinMedia(
  accessToken: string,
  media: {
    uri: string;
    mimeType?: string | null;
    name?: string | null;
    angle?: "front" | "side" | "back" | string;
    durationSec?: number;
    kind?: "photo" | "video";
  },
): Promise<WeeklyCheckInPhoto> {
  const form = new FormData();
  if (media.angle) form.append("angle", media.angle);
  if (media.durationSec != null && Number.isFinite(media.durationSec)) {
    form.append("duration_sec", String(media.durationSec));
  }
  const isVideo = media.kind === "video" || (media.mimeType || "").startsWith("video/");
  const name = (
    media.name?.trim() ||
    (isVideo ? `daily-video.mp4` : `daily-${media.angle || "photo"}.jpg`)
  ).replace(/[^A-Za-z0-9._-]+/g, "_");
  form.append(
    "file",
    {
      uri: media.uri,
      name,
      type: media.mimeType?.trim() || (isVideo ? "video/mp4" : "image/jpeg"),
    } as unknown as Blob,
  );
  const response = await fetch(`${getApiBaseUrl()}/coaching/client/checkin/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
  const parsed = (await response.json()) as {
    url?: string;
    photo_url?: string;
    angle?: string;
    kind?: string;
    duration_sec?: number;
  };
  const url = parsed.url || parsed.photo_url;
  if (!url) {
    throw new ApiError(response.status, "Upload did not return a URL.");
  }
  const angleRaw = (parsed.angle || media.angle || "").trim().toLowerCase();
  const angle =
    angleRaw === "front" || angleRaw === "side" || angleRaw === "back"
      ? (angleRaw as "front" | "side" | "back")
      : undefined;
  const kind =
    parsed.kind === "video" || media.kind === "video" || isVideo ? "video" : "photo";
  return {
    url,
    angle,
    kind,
    duration_sec: parsed.duration_sec ?? media.durationSec,
  };
}

export async function submitCoachingCheckin(
  accessToken: string,
  body: {
    date?: string;
    pulse_answers?: Record<string, number>;
    answers?: Record<string, number>;
    workout_completed?: string;
    nutrition_on_plan?: string;
    weight?: number;
    daily_steps?: number;
    cardio_minutes?: number;
    cardio_modality?: string;
    mood?: number;
    sleep_hours?: number;
    soreness?: number;
    hunger?: number;
    workout_hardness?: number;
    bored?: string;
    photo_url?: string | null;
    photo_urls?: WeeklyCheckInPhoto[] | null;
    notes?: string;
  },
): Promise<unknown> {
  return request<unknown>("/coaching/client/checkin", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

// ── Nutrition ────────────────────────────────────────────────────────────

export async function getClientNutrition(
  accessToken: string,
  opts: { onDate?: string } = {},
): Promise<ClientNutrition> {
  const query = opts.onDate ? `?on_date=${encodeURIComponent(opts.onDate)}` : "";
  return request<ClientNutrition>(`/coaching/client/nutrition${query}`, {
    method: "GET",
    accessToken,
  });
}

export interface NutritionLogInput {
  date?: string;
  meal_name?: string;
  meal_type?: string;
  food_id?: string;
  food_name?: string;
  portion_g?: number;
  portion_label?: string;
  calories?: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
  notes?: string;
}

export async function logClientNutrition(
  accessToken: string,
  entry: NutritionLogInput,
): Promise<{ ok: boolean; log: NutritionLogEntry }> {
  return request<{ ok: boolean; log: NutritionLogEntry }>("/coaching/client/nutrition/log", {
    method: "POST",
    accessToken,
    body: JSON.stringify(entry),
  });
}

export async function logClientNutritionBatch(
  accessToken: string,
  entries: NutritionLogInput[],
): Promise<{ ok: boolean; logs: NutritionLogEntry[] }> {
  if (entries.length === 0) return { ok: true, logs: [] };
  if (entries.length === 1) {
    const { log } = await logClientNutrition(accessToken, entries[0]);
    return { ok: true, logs: [log] };
  }
  return request<{ ok: boolean; logs: NutritionLogEntry[] }>(
    "/coaching/client/nutrition/log/batch",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ entries }),
    },
  );
}

export async function updateClientNutritionLog(
  accessToken: string,
  logId: string,
  entry: NutritionLogInput,
): Promise<{ ok: boolean; log: NutritionLogEntry }> {
  return request<{ ok: boolean; log: NutritionLogEntry }>(
    `/coaching/client/nutrition/log/${encodeURIComponent(logId)}`,
    {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(entry),
    },
  );
}

export async function deleteClientNutritionLog(
  accessToken: string,
  logId: string,
): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(
    `/coaching/client/nutrition/log/${encodeURIComponent(logId)}`,
    {
      method: "DELETE",
      accessToken,
    },
  );
}

export async function listSavedNutritionMeals(
  accessToken: string,
): Promise<{ meals: NutritionSavedMeal[] }> {
  return request<{ meals: NutritionSavedMeal[] }>(
    "/coaching/client/nutrition/saved-meals",
    { method: "GET", accessToken },
  );
}

export async function createSavedNutritionMeal(
  accessToken: string,
  meal: {
    name: string;
    meal_type?: string;
    items: Array<Record<string, unknown>>;
    total_calories?: number;
    total_protein_g?: number;
    total_carbs_g?: number;
    total_fat_g?: number;
  },
): Promise<{ ok: boolean; meal: NutritionSavedMeal }> {
  return request<{ ok: boolean; meal: NutritionSavedMeal }>(
    "/coaching/client/nutrition/saved-meals",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify(meal),
    },
  );
}

export async function updateSavedNutritionMeal(
  accessToken: string,
  mealId: string,
  meal: {
    name: string;
    meal_type?: string;
    items: Array<Record<string, unknown>>;
    total_calories?: number;
    total_protein_g?: number;
    total_carbs_g?: number;
    total_fat_g?: number;
  },
): Promise<{ ok: boolean; meal: NutritionSavedMeal }> {
  return request<{ ok: boolean; meal: NutritionSavedMeal }>(
    `/coaching/client/nutrition/saved-meals/${encodeURIComponent(mealId)}`,
    {
      method: "PUT",
      accessToken,
      body: JSON.stringify(meal),
    },
  );
}

export async function deleteSavedNutritionMeal(
  accessToken: string,
  mealId: string,
): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>(
    `/coaching/client/nutrition/saved-meals/${encodeURIComponent(mealId)}`,
    { method: "DELETE", accessToken },
  );
}

export async function touchSavedNutritionMeal(
  accessToken: string,
  mealId: string,
): Promise<{ ok: boolean; meal: NutritionSavedMeal }> {
  return request<{ ok: boolean; meal: NutritionSavedMeal }>(
    `/coaching/client/nutrition/saved-meals/${encodeURIComponent(mealId)}/touch`,
    { method: "POST", accessToken },
  );
}

export async function generateClientMealPlan(
  accessToken: string,
): Promise<{ status: string; job_id?: string; reason?: string }> {
  return request<{ status: string; job_id?: string; reason?: string }>(
    "/coaching/client/nutrition/generate-plan",
    {
      method: "POST",
      accessToken,
    },
  );
}

export async function rerollClientNutritionMeal(
  accessToken: string,
  body: { day: string; meal_id?: string; slot?: string },
): Promise<{
  status: string;
  meal?: NutritionMealPlanMeal;
  meal_plan?: NutritionMealPlan;
}> {
  return request<{
    status: string;
    meal?: NutritionMealPlanMeal;
    meal_plan?: NutritionMealPlan;
  }>("/coaching/client/nutrition/reroll-meal", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function generateClientRecipe(
  accessToken: string,
  prompt: string,
): Promise<{
  status: string;
  meal: NutritionMealPlanMeal;
}> {
  return request<{
    status: string;
    meal: NutritionMealPlanMeal;
  }>("/coaching/client/nutrition/generate-recipe", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ prompt }),
  });
}

export interface NutritionTargetsInput {
  calories?: number;
  protein_g?: number;
  carbs_g?: number;
  fat_g?: number;
  water_oz?: number;
  steps?: number;
  goal_tier?: "cut" | "maintain" | "bulk";
  maintenance_calories?: number;
}

export async function updateClientNutritionTargets(
  accessToken: string,
  targets: NutritionTargetsInput,
): Promise<{ ok: boolean; targets: NutritionTargets }> {
  return request<{ ok: boolean; targets: NutritionTargets }>(
    "/coaching/client/nutrition/targets",
    {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(targets),
    },
  );
}

export async function searchNutritionFoods(
  accessToken: string,
  query: string,
  options?: { signal?: AbortSignal },
): Promise<{ foods: NutritionFoodItem[] }> {
  const q = encodeURIComponent(query.trim());
  return request<{ foods: NutritionFoodItem[] }>(
    `/coaching/client/nutrition/foods/search?q=${q}`,
    {
      method: "GET",
      accessToken,
      // Fail fast so the search UI never hangs: one quick retry, then surface
      // a retry state instead of spinning through the default long timeout.
      timeoutMs: 8000,
      retries: 1,
      signal: options?.signal,
    },
  );
}

export async function getNutritionFoodDetails(
  accessToken: string,
  foodId: string,
): Promise<{ food: NutritionFoodDetails }> {
  return request<{ food: NutritionFoodDetails }>(
    `/coaching/client/nutrition/foods/${encodeURIComponent(foodId)}`,
    {
      method: "GET",
      accessToken,
    },
  );
}

export async function logNutritionWater(
  accessToken: string,
  glassesDelta: number,
  opts: { date?: string } = {},
): Promise<{ ok: boolean; water: { glasses: number; oz: number } }> {
  return request<{ ok: boolean; water: { glasses: number; oz: number } }>(
    "/coaching/client/nutrition/water",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({
        glasses_delta: glassesDelta,
        ...(opts.date ? { date: opts.date } : {}),
      }),
    },
  );
}

export async function syncNutritionSteps(
  accessToken: string,
  steps: number,
  source = "apple_health",
  opts: { date?: string } = {},
): Promise<{ ok: boolean; steps: { steps: number; source: string } }> {
  return request<{ ok: boolean; steps: { steps: number; source: string } }>(
    "/coaching/client/nutrition/steps",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({
        steps,
        source,
        ...(opts.date ? { date: opts.date } : {}),
      }),
    },
  );
}

export async function askNutritionAi(
  accessToken: string,
  message: string,
  mode: "ask" | "parse_meal" = "ask",
): Promise<
  | { ok: true; mode: "ask"; result: { answer: string } }
  | { ok: true; mode: "parse_meal"; result: NutritionAiParseResult }
> {
  return request(
    "/coaching/client/nutrition/ai",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ message, mode }),
    },
  );
}

export async function transcribeNutritionSpeech(
  accessToken: string,
  audioUri: string,
  mimeType = "audio/m4a",
): Promise<{ text: string }> {
  const type = mimeType.trim() || "audio/m4a";
  const ext = type.includes("wav") ? "wav" : type.includes("mpeg") ? "mp3" : "m4a";
  const form = new FormData();
  form.append("audio", {
    uri: audioUri,
    name: `nutrition-meal.${ext}`,
    type,
  } as unknown as Blob);

  const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";
  const response = await fetch(`${API_BASE}/coaching/client/nutrition/transcribe`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = `Something went wrong (${response.status}). Please try again.`;
    try {
      const parsed = JSON.parse(bodyText) as { detail?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        message = parsed.detail.trim();
      }
    } catch {
      // keep default
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as { text: string };
}

export async function parseNutritionPhoto(
  accessToken: string,
  photoUri: string,
  options: { mimeType?: string; fileName?: string; note?: string } = {},
): Promise<{ ok: boolean; mode: "parse_photo"; result: NutritionAiParseResult }> {
  const type = options.mimeType?.trim() || "image/jpeg";
  const name = options.fileName?.trim() || (type.includes("png") ? "meal.png" : "meal.jpg");
  const form = new FormData();
  form.append("photo", {
    uri: photoUri,
    name,
    type,
  } as unknown as Blob);
  if (options.note?.trim()) {
    form.append("note", options.note.trim());
  }

  const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";
  const response = await fetch(`${API_BASE}/coaching/client/nutrition/photo`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = `Something went wrong (${response.status}). Please try again.`;
    try {
      const parsed = JSON.parse(bodyText) as { detail?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        message = parsed.detail.trim();
      }
    } catch {
      // keep default
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as {
    ok: boolean;
    mode: "parse_photo";
    result: NutritionAiParseResult;
  };
}

export async function fetchLiftLatestSnapshot(
  accessToken: string,
): Promise<LiftLatestSetSnapshot[]> {
  const payload = await request<{ snapshots: LiftLatestSetSnapshot[] }>(
    "/lift-history/latest-snapshot",
    {
      method: "GET",
      accessToken,
    },
  );
  return payload.snapshots ?? [];
}

export async function fetchStreakLeaderboard(
  accessToken: string,
  options?: { limit?: number; metric?: "score" | "streak" },
): Promise<LeaderboardResponse> {
  const params = new URLSearchParams();
  if (options?.limit) params.set("limit", String(options.limit));
  if (options?.metric) params.set("metric", options.metric);
  const query = params.toString() ? `?${params.toString()}` : "";
  return request<LeaderboardResponse>(`/leaderboard${query}`, {
    method: "GET",
    accessToken,
  });
}

export async function fetchFriendsStreakLeaderboard(
  accessToken: string,
  options?: { limit?: number; metric?: "score" | "streak" },
): Promise<LeaderboardResponse> {
  const params = new URLSearchParams();
  if (options?.limit) params.set("limit", String(options.limit));
  if (options?.metric) params.set("metric", options.metric);
  const query = params.toString() ? `?${params.toString()}` : "";
  return request<LeaderboardResponse>(`/leaderboard/friends${query}`, {
    method: "GET",
    accessToken,
  });
}

export async function fetchCommunityStreakLeaderboard(
  accessToken: string,
  communityId: string,
  options?: { limit?: number; metric?: "score" | "streak" },
): Promise<LeaderboardResponse> {
  const params = new URLSearchParams({ community_id: communityId });
  if (options?.limit) {
    params.set("limit", String(options.limit));
  }
  if (options?.metric) {
    params.set("metric", options.metric);
  }
  return request<LeaderboardResponse>(`/leaderboard/community?${params.toString()}`, {
    method: "GET",
    accessToken,
  });
}

export async function fetchLiveWorkoutLeaderboard(
  accessToken: string,
  options?: { limit?: number },
): Promise<LiveWorkoutLeaderboardResponse> {
  const query = options?.limit ? `?limit=${options.limit}` : "";
  return request<LiveWorkoutLeaderboardResponse>(`/leaderboard/live${query}`, {
    method: "GET",
    accessToken,
  });
}

export async function upsertActiveWorkoutPresence(
  accessToken: string,
  body: ActiveWorkoutPresencePayload,
): Promise<void> {
  await request<void>("/leaderboard/presence", {
    method: "PUT",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function clearActiveWorkoutPresence(accessToken: string): Promise<void> {
  await request<void>("/leaderboard/presence", {
    method: "DELETE",
    accessToken,
  });
}

export async function fetchLiveHopInPreview(
  accessToken: string,
  userId: string,
): Promise<LiveHopInResponse> {
  return request<LiveHopInResponse>(`/leaderboard/live/${encodeURIComponent(userId)}/hop-in`, {
    method: "GET",
    accessToken,
  });
}

export async function createWorkoutGroup(
  accessToken: string,
  body: WorkoutGroupCreateRequest,
): Promise<WorkoutGroupResponse> {
  return request<WorkoutGroupResponse>("/workout-groups", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function fetchWorkoutGroup(
  accessToken: string,
  groupId: string,
): Promise<WorkoutGroupResponse> {
  return request<WorkoutGroupResponse>(
    `/workout-groups/${encodeURIComponent(groupId)}`,
    {
      method: "GET",
      accessToken,
    },
  );
}

export async function joinWorkoutGroup(
  accessToken: string,
  groupId: string,
): Promise<WorkoutGroupResponse> {
  return request<WorkoutGroupResponse>(
    `/workout-groups/${encodeURIComponent(groupId)}/join`,
    {
      method: "POST",
      accessToken,
    },
  );
}

export async function updateWorkoutGroupPresence(
  accessToken: string,
  groupId: string,
  body: WorkoutGroupPresenceRequest,
): Promise<void> {
  await request<void>(`/workout-groups/${encodeURIComponent(groupId)}/presence`, {
    method: "PUT",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function postWorkoutGroupMessage(
  accessToken: string,
  groupId: string,
  body: string,
): Promise<void> {
  await request<void>(`/workout-groups/${encodeURIComponent(groupId)}/messages`, {
    method: "POST",
    accessToken,
    body: JSON.stringify({ body }),
  });
}

export async function leaveWorkoutGroup(
  accessToken: string,
  groupId: string,
): Promise<void> {
  await request<void>(`/workout-groups/${encodeURIComponent(groupId)}/leave`, {
    method: "POST",
    accessToken,
  });
}

export async function updateLiveLeaderboardVisibility(
  accessToken: string,
  visible: boolean,
): Promise<{ ok: boolean; show_on_live_leaderboard: boolean }> {
  return request<{ ok: boolean; show_on_live_leaderboard: boolean }>(
    "/leaderboard/live-visibility",
    {
      method: "PUT",
      accessToken,
      body: JSON.stringify({ visible }),
    },
  );
}

export async function fetchFriends(accessToken: string): Promise<FriendsListResponse> {
  return request<FriendsListResponse>("/friends", {
    method: "GET",
    accessToken,
  });
}

export async function fetchFriendProfile(
  accessToken: string,
  friendUserId: string,
  options?: { resolveLiveHopIn?: boolean },
): Promise<FriendProfileResponse> {
  const params = new URLSearchParams();
  if (options?.resolveLiveHopIn) {
    params.set("resolve_live_hop_in", "true");
  }
  const query = params.toString();
  return request<FriendProfileResponse>(
    `/friends/${encodeURIComponent(friendUserId)}/profile${query ? `?${query}` : ""}`,
    {
      method: "GET",
      accessToken,
    },
  );
}

export async function fetchMemberCompletedWorkout(
  accessToken: string,
  memberUserId: string,
  completedWorkoutId: string,
): Promise<CompletedWorkoutRecord> {
  return request<CompletedWorkoutRecord>(
    `/friends/${encodeURIComponent(memberUserId)}/completed-workouts/${encodeURIComponent(completedWorkoutId)}`,
    {
      method: "GET",
      accessToken,
    },
  );
}

export async function fetchMemberSavedWorkout(
  accessToken: string,
  memberUserId: string,
  savedWorkoutId: string,
): Promise<SavedWorkoutRecord> {
  return request<SavedWorkoutRecord>(
    `/friends/${encodeURIComponent(memberUserId)}/saved-workouts/${encodeURIComponent(savedWorkoutId)}`,
    {
      method: "GET",
      accessToken,
    },
  );
}

export async function takeMemberSavedWorkout(
  accessToken: string,
  memberUserId: string,
  savedWorkoutId: string,
): Promise<SavedWorkoutRecord> {
  return request<SavedWorkoutRecord>(
    `/friends/${encodeURIComponent(memberUserId)}/saved-workouts/${encodeURIComponent(savedWorkoutId)}/take`,
    {
      method: "POST",
      accessToken,
    },
  );
}

export async function takeMemberCompletedWorkout(
  accessToken: string,
  memberUserId: string,
  completedWorkoutId: string,
): Promise<SavedWorkoutRecord> {
  return request<SavedWorkoutRecord>(
    `/friends/${encodeURIComponent(memberUserId)}/completed-workouts/${encodeURIComponent(completedWorkoutId)}/take`,
    {
      method: "POST",
      accessToken,
    },
  );
}

export async function fetchFriendRequests(
  accessToken: string,
): Promise<FriendRequestsResponse> {
  return request<FriendRequestsResponse>("/friends/requests", {
    method: "GET",
    accessToken,
  });
}

export async function sendFriendRequest(
  accessToken: string,
  friendUserId: string,
): Promise<void> {
  await request<void>(`/friends/${encodeURIComponent(friendUserId)}`, {
    method: "PUT",
    accessToken,
  });
}

export async function acceptFriendRequest(
  accessToken: string,
  fromUserId: string,
): Promise<void> {
  await request<void>(
    `/friends/requests/${encodeURIComponent(fromUserId)}/accept`,
    {
      method: "PUT",
      accessToken,
    },
  );
}

export async function declineFriendRequest(
  accessToken: string,
  fromUserId: string,
): Promise<void> {
  await request<void>(
    `/friends/requests/${encodeURIComponent(fromUserId)}/decline`,
    {
      method: "PUT",
      accessToken,
    },
  );
}

export async function cancelFriendRequest(
  accessToken: string,
  toUserId: string,
): Promise<void> {
  await request<void>(`/friends/requests/${encodeURIComponent(toUserId)}`, {
    method: "DELETE",
    accessToken,
  });
}

export async function addFriend(
  accessToken: string,
  friendUserId: string,
): Promise<void> {
  await sendFriendRequest(accessToken, friendUserId);
}

export async function removeFriend(
  accessToken: string,
  friendUserId: string,
): Promise<void> {
  await request<void>(`/friends/${encodeURIComponent(friendUserId)}`, {
    method: "DELETE",
    accessToken,
  });
}

export async function fetchFriendChallenges(
  accessToken: string,
): Promise<FriendChallengeListResponse> {
  return request<FriendChallengeListResponse>("/friend-challenges", {
    method: "GET",
    accessToken,
  });
}

export async function createFriendChallenge(
  accessToken: string,
  body: FriendChallengeCreateRequest,
): Promise<FriendChallengeRecord> {
  return request<FriendChallengeRecord>("/friend-challenges", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function acceptFriendChallenge(
  accessToken: string,
  challengeId: string,
): Promise<FriendChallengeRecord> {
  return request<FriendChallengeRecord>(
    `/friend-challenges/${encodeURIComponent(challengeId)}/accept`,
    {
      method: "PUT",
      accessToken,
    },
  );
}

export async function declineFriendChallenge(
  accessToken: string,
  challengeId: string,
): Promise<FriendChallengeRecord> {
  return request<FriendChallengeRecord>(
    `/friend-challenges/${encodeURIComponent(challengeId)}/decline`,
    {
      method: "PUT",
      accessToken,
    },
  );
}

export async function inviteFriendsWorkoutTogether(
  accessToken: string,
  body: WorkoutTogetherInviteRequest,
): Promise<FriendChallengeRecord[]> {
  return request<FriendChallengeRecord[]>(
    "/friend-challenges/workout-together/invite",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify(body),
    },
  );
}

// --- Social challenges (participant-based) ---

export async function fetchChallenges(
  accessToken: string,
): Promise<ChallengeListResponse> {
  return request<ChallengeListResponse>("/challenges", {
    method: "GET",
    accessToken,
  });
}

export async function createChallenge(
  accessToken: string,
  body: ChallengeCreateRequest,
): Promise<ChallengeDetail> {
  return request<ChallengeDetail>("/challenges", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function fetchChallengeDetail(
  accessToken: string,
  challengeId: string,
): Promise<ChallengeDetail> {
  return request<ChallengeDetail>(`/challenges/${challengeId}`, {
    method: "GET",
    accessToken,
  });
}

export async function acceptChallenge(
  accessToken: string,
  challengeId: string,
): Promise<ChallengeDetail> {
  return request<ChallengeDetail>(`/challenges/${challengeId}/accept`, {
    method: "PUT",
    accessToken,
  });
}

export async function declineChallenge(
  accessToken: string,
  challengeId: string,
): Promise<ChallengeRecord> {
  return request<ChallengeRecord>(`/challenges/${challengeId}/decline`, {
    method: "PUT",
    accessToken,
  });
}

// --- Open public challenges (Strava-style) ---

export async function fetchPublicChallenges(
  accessToken: string,
): Promise<PublicChallengeListResponse> {
  // `/challenges/public` is shadowed by `/{challenge_id}` on some deployed
  // API builds (Postgres: invalid uuid "public"). Prefer shadow-safe URLs.
  const attempts = [
    "/challenges/browse/public",
    "/challenges?browse=public",
    "/challenges/public",
  ] as const;

  let lastError: unknown;
  for (const path of attempts) {
    try {
      const result = await request<PublicChallengeListResponse>(path, {
        method: "GET",
        accessToken,
        // Shelf load competes with boot traffic; allow a bit longer than default.
        timeoutMs: 20_000,
        retries: 2,
      });
      return {
        challenges: Array.isArray(result?.challenges) ? result.challenges : [],
      };
    } catch (err) {
      lastError = err;
      const message = err instanceof Error ? err.message : "";
      const shadowed =
        message.includes('"public"') ||
        message.includes("invalid input syntax for type uuid");
      if (shadowed) {
        continue;
      }
      if (err instanceof ApiError && (err.status === 404 || err.status === 503)) {
        continue;
      }
      // Transport failure on one path (connection reset / proxy blip) — try the
      // next shadow-safe URL before giving up on the whole shelf.
      if (err instanceof ApiError && err.status === 0) {
        continue;
      }
      throw err;
    }
  }
  if (
    lastError instanceof ApiError &&
    (lastError.status === 404 || lastError.status === 503)
  ) {
    // Router not deployed yet (404) or migration pending behind the guard
    // (503): the shelf simply does not exist on this API build. Degrade to an
    // empty list so the panel shows its pull-to-refresh empty card instead of
    // an error banner; the next refresh after the deploy will populate it.
    console.warn(
      "[Challenges] public shelf unavailable, degrading to empty",
      { status: lastError.status },
    );
    return { challenges: [] };
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to load challenges.");
}

export async function fetchPublicChallengeDetail(
  accessToken: string,
  challengeId: string,
): Promise<PublicChallengeDetail> {
  return request<PublicChallengeDetail>(
    `/challenges/public/${encodeURIComponent(challengeId)}`,
    { method: "GET", accessToken },
  );
}

export async function joinPublicChallenge(
  accessToken: string,
  challengeId: string,
): Promise<PublicChallengeDetail> {
  return request<PublicChallengeDetail>(
    `/challenges/public/${encodeURIComponent(challengeId)}/join`,
    { method: "PUT", accessToken },
  );
}

export async function leavePublicChallenge(
  accessToken: string,
  challengeId: string,
): Promise<PublicChallengeDetail> {
  return request<PublicChallengeDetail>(
    `/challenges/public/${encodeURIComponent(challengeId)}/leave`,
    { method: "PUT", accessToken },
  );
}

export async function voteOnChallengeProof(
  accessToken: string,
  postId: string,
  vote: ChallengeVoteValue,
): Promise<ChallengeVerificationPost> {
  return request<ChallengeVerificationPost>(`/challenges/proof/${postId}/vote`, {
    method: "PUT",
    accessToken,
    body: JSON.stringify({ vote }),
  });
}

export async function postChallengeMessage(
  accessToken: string,
  challengeId: string,
  body: { body: string; verification_post_id?: string | null },
): Promise<ChallengeMessage> {
  return request<ChallengeMessage>(`/challenges/${challengeId}/messages`, {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function submitChallengeProof(
  accessToken: string,
  challengeId: string,
  asset: { uri: string; mimeType?: string | null },
  opts: {
    mediaType: "video" | "photo";
    sourceType: "in_app_camera" | "camera_roll_upload";
    caption?: string | null;
    claimedValue?: number | null;
  },
): Promise<ChallengeVerificationPost> {
  const mime =
    asset.mimeType?.trim() ||
    (opts.mediaType === "photo" ? "image/jpeg" : "video/mp4");
  const name =
    opts.mediaType === "photo"
      ? mime === "image/png"
        ? "proof.png"
        : "proof.jpg"
      : "proof.mp4";

  const form = new FormData();
  form.append("media", { uri: asset.uri, name, type: mime } as unknown as Blob);
  form.append("media_type", opts.mediaType);
  form.append("source_type", opts.sourceType);
  if (opts.caption?.trim()) {
    form.append("caption", opts.caption.trim());
  }
  if (opts.claimedValue != null && Number.isFinite(opts.claimedValue)) {
    form.append("claimed_value", String(opts.claimedValue));
  }

  const response = await fetch(
    `${getApiBaseUrl()}/challenges/${challengeId}/proof`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    },
  );

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = defaultMessageForStatus(response.status);
    try {
      const parsed = JSON.parse(bodyText) as { detail?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        message = parsed.detail.trim();
      }
    } catch {
      // keep default
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as ChallengeVerificationPost;
}

export async function listBodyWeightEntries(
  accessToken: string,
): Promise<BodyWeightEntryRecord[]> {
  return request<BodyWeightEntryRecord[]>("/body-weight", {
    method: "GET",
    accessToken,
  });
}

export async function createBodyWeightEntry(
  accessToken: string,
  body: BodyWeightEntryCreateRequest,
): Promise<BodyWeightEntryRecord> {
  return request<BodyWeightEntryRecord>("/body-weight", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export type CardioModality =
  | "run"
  | "walk"
  | "bike"
  | "row"
  | "elliptical"
  | "swim"
  | "hike"
  | "jump_rope"
  | "hiit"
  | "stair_climber"
  | "other";

export interface CardioLogRecord {
  id: string;
  user_id: string;
  logged_on: string;
  modality: CardioModality | string;
  duration_min: number;
  distance?: number | null;
  distance_unit?: "mi" | "km" | null;
  intensity?: string | null;
  calories?: number | null;
  avg_hr?: number | null;
  notes?: string | null;
  /** Session detail blob: splits, avg pace, elevation, stroke rate, etc. */
  metrics?: Record<string, unknown> | null;
  /** Downsampled GPS trace as [lat, lng] pairs. */
  route?: Array<[number, number]> | null;
  source?: string | null;
  created_at?: string | null;
}

export async function listCardioLogs(
  accessToken: string,
  limit = 60,
): Promise<{ logs: CardioLogRecord[] }> {
  const qs = new URLSearchParams({ limit: String(limit) });
  return request<{ logs: CardioLogRecord[] }>(`/cardio-logs?${qs}`, {
    method: "GET",
    accessToken,
  });
}

export async function createCardioLog(
  accessToken: string,
  body: {
    modality: CardioModality | string;
    durationMin: number;
    loggedOn?: string;
    distance?: number;
    distanceUnit?: "mi" | "km";
    intensity?: string;
    calories?: number;
    avgHr?: number;
    notes?: string;
    bodyWeightLbs?: number;
    metrics?: Record<string, unknown>;
    route?: Array<[number, number]>;
    source?: "manual" | "timer" | "gps" | "healthkit";
  },
): Promise<CardioLogRecord> {
  const res = await request<{ log: CardioLogRecord }>("/cardio-logs", {
    method: "POST",
    accessToken,
    body: JSON.stringify({
      modality: body.modality,
      duration_min: body.durationMin,
      logged_on: body.loggedOn,
      distance: body.distance,
      distance_unit: body.distanceUnit,
      intensity: body.intensity,
      calories: body.calories,
      avg_hr: body.avgHr,
      notes: body.notes,
      body_weight_lbs: body.bodyWeightLbs,
      metrics: body.metrics,
      route: body.route,
      source: body.source,
    }),
  });
  return res.log;
}

export async function deleteCardioLog(
  accessToken: string,
  logId: string,
): Promise<void> {
  await request<{ ok: boolean }>(`/cardio-logs/${encodeURIComponent(logId)}`, {
    method: "DELETE",
    accessToken,
  });
}

export async function listBodyWaistEntries(
  accessToken: string,
): Promise<BodyWaistEntryRecord[]> {
  return request<BodyWaistEntryRecord[]>("/body-progress/waist", {
    method: "GET",
    accessToken,
  });
}

export async function createBodyWaistEntry(
  accessToken: string,
  body: BodyWaistEntryCreateRequest,
): Promise<BodyWaistEntryRecord> {
  return request<BodyWaistEntryRecord>("/body-progress/waist", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function listBodyProgressGoals(
  accessToken: string,
): Promise<BodyProgressGoalRecord[]> {
  return request<BodyProgressGoalRecord[]>("/body-progress/goals", {
    method: "GET",
    accessToken,
  });
}

export async function upsertBodyProgressGoal(
  accessToken: string,
  body: BodyProgressGoalUpsertRequest,
): Promise<BodyProgressGoalRecord> {
  return request<BodyProgressGoalRecord>("/body-progress/goals", {
    method: "PUT",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function deleteBodyProgressGoal(
  accessToken: string,
  metric: BodyProgressGoalUpsertRequest["metric"],
): Promise<void> {
  await request<void>(`/body-progress/goals/${metric}`, {
    method: "DELETE",
    accessToken,
  });
}

export async function listUserCustomExercises(
  accessToken: string,
): Promise<UserCustomExerciseRecord[]> {
  return request<UserCustomExerciseRecord[]>("/user-custom-exercises", {
    method: "GET",
    accessToken,
  });
}

export async function createUserCustomExercise(
  accessToken: string,
  body: UserCustomExerciseCreateRequest,
): Promise<UserCustomExerciseRecord> {
  return request<UserCustomExerciseRecord>("/user-custom-exercises", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function deleteUserCustomExercise(
  accessToken: string,
  exerciseId: string,
): Promise<UserCustomExerciseRecord> {
  return request<UserCustomExerciseRecord>(`/user-custom-exercises/${exerciseId}`, {
    method: "DELETE",
    accessToken,
  });
}

export async function listScheduledWorkouts(
  accessToken: string,
  params?: { start?: string; end?: string },
): Promise<ScheduledWorkoutRecord[]> {
  const query = new URLSearchParams();
  if (params?.start) {
    query.set("start", params.start);
  }
  if (params?.end) {
    query.set("end", params.end);
  }
  const suffix = query.toString();
  const path = suffix ? `/scheduled-workouts?${suffix}` : "/scheduled-workouts";
  return request<ScheduledWorkoutRecord[]>(path, {
    method: "GET",
    accessToken,
  });
}

export async function createScheduledWorkout(
  accessToken: string,
  body: ScheduledWorkoutCreateRequest,
): Promise<ScheduledWorkoutRecord> {
  return request<ScheduledWorkoutRecord>("/scheduled-workouts", {
    method: "POST",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function updateScheduledWorkout(
  accessToken: string,
  scheduledWorkoutId: string,
  body: ScheduledWorkoutUpdateRequest,
): Promise<ScheduledWorkoutRecord> {
  return request<ScheduledWorkoutRecord>(
    `/scheduled-workouts/${scheduledWorkoutId}`,
    {
      method: "PATCH",
      accessToken,
      body: JSON.stringify(body),
    },
  );
}

export async function deleteScheduledWorkout(
  accessToken: string,
  scheduledWorkoutId: string,
): Promise<ScheduledWorkoutRecord> {
  return request<ScheduledWorkoutRecord>(
    `/scheduled-workouts/${scheduledWorkoutId}`,
    {
      method: "DELETE",
      accessToken,
    },
  );
}

// ─── creator workouts (public, admin-curated library) ──────────────────────

export interface CreatorWorkoutApiEntry {
  id: string;
  title: string | null;
  plan: WorkoutPlan | null;
  caption: string | null;
  source_url: string | null;
  thumbnail_url: string | null;
  workout_type: string | null;
  muscle_groups: string[];
  goals: string[];
  equipment: string[];
}

export interface CreatorWorkoutApiCreator {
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
  metadata?: Record<string, unknown>;
  workouts: CreatorWorkoutApiEntry[];
}

export interface CreatorWorkoutsResponse {
  creators: CreatorWorkoutApiCreator[];
}

/** Public endpoint — approved creator workouts grouped by creator. No auth. */
export async function getCreatorWorkouts(): Promise<CreatorWorkoutsResponse> {
  return request<CreatorWorkoutsResponse>("/creator-workouts", {
    timeoutMs: 30_000,
  });
}

// ─── coaching coaches (public, from the Coaching admin) ─────────────────────

export interface CoachingCoachApi {
  id: string;
  handle: string | null;
  name: string | null;
  brand_name: string | null;
  avatar_url: string | null;
  specialty: string | null;
  tagline: string | null;
  bio: string | null;
  social_links: Record<string, string | null>;
  onboarded: boolean;
  public_profile?: Record<string, unknown> | null;
  not_best_for?: string[];
  coaching_price_cents?: number | null;
  pricing_model?: string | null;
  offer_includes?: string[];
  member_count?: number | null;
  member_avatar_urls?: string[] | null;
  community_name?: string | null;
  duo_avatar_urls?: string[] | null;
}

export interface CoachingCoachesResponse {
  coaches: CoachingCoachApi[];
}

/** Public endpoint — every active coach from the Coaching admin. No auth. */
export async function getCoachingCoaches(): Promise<CoachingCoachesResponse> {
  return request<CoachingCoachesResponse>("/coaching/coaches", {
    timeoutMs: 20_000,
  });
}

export interface CoachClaimPreview {
  coach: {
    id: string;
    name: string | null;
    handle: string | null;
    brand_name: string | null;
    photo_url: string | null;
    bio: string | null;
  } | null;
  already_claimed_by_me: boolean;
  /** Redeemed by me before, but access has since lapsed (cancelled). */
  claim_lapsed?: boolean;
  status: string | null;
}

/**
 * Resolve an access (claim) code to the coach/community it links to, WITHOUT
 * redeeming it. Lets onboarding confirm who the user is joining before they
 * claim. Requires the FitFo profile token.
 */
export async function getCoachClaimPreview(
  accessToken: string,
  code: string,
): Promise<CoachClaimPreview> {
  return request<CoachClaimPreview>(
    `/coaching/client/claim/preview?code=${encodeURIComponent(code)}`,
    { accessToken },
  );
}

export interface LaunchCommunityPreview {
  coach: CoachClaimPreview["coach"];
  community_name: string;
  already_claimed_by_me: boolean;
  /** Redeemed by me before, but access has since lapsed (cancelled). */
  claim_lapsed?: boolean;
}

/**
 * Preview a 2:1 launch community access code (e.g. "JN-XXXXXX"). This is the
 * code a launch buyer receives by email/text after starting the $100/mo
 * subscription — distinct from a coach's own claim code. Lets onboarding show
 * the community before redeeming. Throws ApiError(404) for an unknown code and
 * ApiError(409) when it was already redeemed by another account.
 */
export async function previewLaunchCommunityCode(
  accessToken: string,
  code: string,
): Promise<LaunchCommunityPreview> {
  return request<LaunchCommunityPreview>(
    `/coaching/2on1-launch/preview?code=${encodeURIComponent(code)}`,
    { accessToken },
  );
}

export interface LaunchCommunityRedeemResult {
  ok: boolean;
  community_id?: string;
  community_name?: string;
  coach?: { name?: string; brand_name?: string } | null;
}

/**
 * Redeem a 2:1 launch community access code: grants the Pro-bearing coaching
 * entitlement and joins the Jacob & Nuno community. Used as the fallback when a
 * code isn't a coach claim code.
 */
export async function redeemLaunchCommunityCode(
  accessToken: string,
  code: string,
): Promise<LaunchCommunityRedeemResult> {
  return request<LaunchCommunityRedeemResult>("/coaching/2on1-launch/redeem", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ code }),
  });
}

// ─── Coach Hub (member-only, entitlement-gated) ─────────────────────────────

export type CoachingLiveStatus = "none" | "scheduled" | "live" | "replay" | "ended";

export interface CoachingHubCoach {
  id: string;
  name: string | null;
  handle: string | null;
  avatarUrl: string | null;
  /** Vertical this coach sells. Missing/unknown means lift. */
  sport?: "lift" | "swim" | string | null;
}

export interface CoachingHubCheckIn {
  submittedThisWeek: boolean;
  intervalDays?: number;
  frequencyLabel?: string | null;
  dueAt: string | null;
  nextOpensAt: string | null;
  lastSubmittedAt: string | null;
  daysLeft: number | null;
}

export interface CoachingHubLive {
  status: CoachingLiveStatus;
  id?: string;
  title?: string | null;
  scheduledStartAt?: string | null;
  joinUrl?: string | null;
  replayUrl?: string | null;
  provider?: "agora" | "livekit" | string | null;
  questionCount?: number | null;
}

export interface CoachingHubRoomRef {
  id?: string;
  unreadCount?: number;
}

export interface CoachingHubSubscription {
  isSubscription: boolean;
  billingActive?: boolean;
  billingRequired?: boolean;
  canManageBilling?: boolean;
  launchCheckoutUrl?: string | null;
  priceCents?: number | null;
  interval?: string | null;
  status: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  presalePreview?: boolean;
  launchAt?: string | null;
}

export interface CoachingHubTestimonial {
  canSubmit: boolean;
  locked: boolean;
  daysRemaining: number;
  hasSubmitted: boolean;
  submittedQuote?: string | null;
}

export interface CoachingHubDirectCoach extends CoachingHubCoach {
  directRoom?: CoachingHubRoomRef;
}

export type CoachingTier = "low_tier" | "high_tier";

export interface CoachingHubEntitlement {
  id: string;
  coach: CoachingHubCoach;
  /**
   * Tier pinned on the grant itself (low_tier / high_tier). Preferred over
   * `offer.tier` so a low_tier access code opens the right flow even when the
   * coach has no published low_tier offer to resolve to.
   */
  tier?: CoachingTier | null;
  offer: { id: string; title: string | null; tier?: CoachingTier | null } | null;
  subscription?: CoachingHubSubscription;
  checkIn: CoachingHubCheckIn;
  communityRoom: CoachingHubRoomRef;
  presaleRoom?: CoachingHubRoomRef;
  directRoom: CoachingHubRoomRef;
  /**
   * Per-person Direct targets for 2:1 / equal-duo communities. When present
   * with 2+ coaches, the Coach tab should offer a DM per person.
   */
  directCoaches?: CoachingHubDirectCoach[];
  live: CoachingHubLive;
  testimonial?: CoachingHubTestimonial;
}

export interface CoachingHubCommunity {
  id: string;
  name: string | null;
  coachId: string | null;
  coach?: {
    id: string;
    name: string | null;
    handle: string | null;
    avatarUrl: string | null;
  } | null;
  leaderboardPreview?: LeaderboardResponse | null;
}

export interface CoachingHubResponse {
  activeEntitlements: CoachingHubEntitlement[];
  communities?: CoachingHubCommunity[];
}

/** One payload for the mobile Coach Hub. Empty list when the user has no access. */
export async function getCoachingHub(accessToken: string): Promise<CoachingHubResponse> {
  return request<CoachingHubResponse>("/coaching/client/hub", { method: "GET", accessToken });
}

export interface ClientTestimonialRecord {
  id: string;
  quote: string;
  status: string | null;
  createdAt: string | null;
}

/** Submit a testimonial for a coach (unlocked after 2 weeks of coaching). */
export async function submitClientTestimonial(
  accessToken: string,
  input: { coachId: string; quote: string },
): Promise<ClientTestimonialRecord> {
  return request<ClientTestimonialRecord>("/coaching/client/testimonials", {
    method: "POST",
    accessToken,
    body: JSON.stringify({
      coach_id: input.coachId,
      quote: input.quote,
    }),
  });
}

/** Current billing/cancellation state for one of the caller's subscriptions. */
export interface CoachingSubscriptionState {
  entitlementId: string;
  coachId: string | null;
  status: string | null;
  accessActive: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  cancelRequestedAt: string | null;
  coachName?: string | null;
  offerName?: string | null;
}

/**
 * Cancel the caller's coaching subscription at the end of the paid period.
 * `entitlementId`/`coachId` are only needed when the user has more than one.
 */
export type CoachingCancelSurveyPayload = {
  primary_reasons: string[];
  tenure: string;
  checkin_frequency: string;
  coach_responsiveness: string;
  value_for_money: string;
  would_return: string;
  retention_levers: string[];
  talked_to_coach: string;
  primary_reason_detail: string;
  retention_needs: string;
  what_we_could_do_differently: string;
  least_valuable: string;
  most_frustrating: string;
  coach_feedback: string;
  product_feedback: string;
  anything_else: string;
  confirm_period_end: true;
  confirm_considered_retention: true;
  confirm_answers_honest: true;
};

export async function cancelCoachingSubscription(
  accessToken: string,
  opts: {
    entitlementId?: string;
    coachId?: string;
    survey: CoachingCancelSurveyPayload;
  },
): Promise<CoachingSubscriptionState> {
  return request<CoachingSubscriptionState>("/coaching/client/subscription/cancel", {
    method: "POST",
    accessToken,
    // AI survey review can take a bit longer than a normal write.
    timeoutMs: 90_000,
    body: JSON.stringify({
      entitlement_id: opts.entitlementId,
      coach_id: opts.coachId,
      survey: opts.survey,
    }),
  });
}

/** Active coaching subscriptions the caller can cancel / manage. */
export async function listCoachingSubscriptions(
  accessToken: string,
): Promise<CoachingSubscriptionState[]> {
  const response = await request<{ subscriptions: CoachingSubscriptionState[] }>(
    "/coaching/client/subscriptions",
    { method: "GET", accessToken },
  );
  return response.subscriptions ?? [];
}

/** Undo a pending cancellation so the subscription keeps renewing. */
export async function reactivateCoachingSubscription(
  accessToken: string,
  opts: { entitlementId?: string; coachId?: string } = {},
): Promise<CoachingSubscriptionState> {
  return request<CoachingSubscriptionState>("/coaching/client/subscription/reactivate", {
    method: "POST",
    accessToken,
    body: JSON.stringify({
      entitlement_id: opts.entitlementId,
      coach_id: opts.coachId,
    }),
  });
}

/** Accept cancel-retention: 50% off the next coaching invoice, stay subscribed. */
export async function acceptCoachingRetentionOffer(
  accessToken: string,
  opts: { entitlementId?: string; coachId?: string } = {},
): Promise<CoachingSubscriptionState> {
  return request<CoachingSubscriptionState>("/coaching/client/subscription/retention-offer", {
    method: "POST",
    accessToken,
    body: JSON.stringify({
      entitlement_id: opts.entitlementId,
      coach_id: opts.coachId,
    }),
  });
}

export interface CommunityInviteSummary {
  code: string;
  link: string;
  coach_id: string;
  coach_handle?: string | null;
  reward: { percent_off: number; duration: string; label: string };
  stats: { rewarded: number; pending: number };
  referrals?: Array<{
    id: string;
    status: string;
    created_at?: string;
    rewarded_at?: string | null;
  }>;
}

/** Member community invite — friends join via link, you get 50% off next month. */
export async function fetchCommunityInvite(
  accessToken: string,
  coachId: string,
): Promise<CommunityInviteSummary> {
  const qs = new URLSearchParams({ coach_id: coachId });
  return request<CommunityInviteSummary>(`/coaching/client/community-invite?${qs}`, {
    accessToken,
  });
}

export interface WeeklyCheckInQuestionnaire {
  workouts_planned?: number;
  workouts_completed?: number;
  adherence_workout_pct?: number;
  avg_calories?: number;
  avg_protein_g?: number;
  avg_steps?: number;
  latest_weight_lbs?: number;
  weight_change_lbs?: number;
  workout_completion?: string;
  pain_this_week?: string[];
  fatigue_level?: number;
  stress_level?: number;
  hunger_level?: number;
  sleep_quality?: number;
  soreness_level?: number;
  energy_level?: number;
  illness_this_week?: boolean;
  digestion_notes?: string;
  menstrual_cycle_effects?: string;
  biggest_wins?: string;
  biggest_struggles?: string;
  want_to_improve?: string;
  questions_for_coach?: string;
  schedule_changes?: string;
  exercise_feedback?: { exercise: string; feedback: string }[];
  next_week_focus?: string;
}

export interface WeeklyCheckInPhoto {
  url: string;
  angle?: "front" | "side" | "back" | null;
  kind?: "photo" | "video";
  duration_sec?: number;
}

export interface WeeklyCheckInWeekPrefill {
  week_start_date?: string;
  workouts_planned?: number;
  workouts_completed?: number;
  adherence_workout_pct?: number | null;
  avg_calories?: number | null;
  avg_protein_g?: number | null;
  avg_steps?: number | null;
  latest_weight_lbs?: number | null;
  weight_change_lbs?: number | null;
  prior_checkin_weight_lbs?: number | null;
  prior_photo_urls?: Array<string | WeeklyCheckInPhoto>;
  show_menstrual_prompt?: boolean;
}

export interface WeeklyCheckInRecord {
  id: string;
  weight: number | null;
  notes: string | null;
  photo_urls: Array<string | WeeklyCheckInPhoto>;
  week_start_date: string;
  submitted_at: string | null;
  questionnaire?: WeeklyCheckInQuestionnaire;
}

export interface WeeklyCheckInStatus {
  week_start_date: string;
  submitted_this_week: boolean;
  submitted_this_period?: boolean;
  submitted_today?: boolean;
  can_submit_new?: boolean;
  full_checkin_open?: boolean;
  full_checkin_monday_only?: boolean;
  next_full_checkin_date?: string;
  interval_days?: number;
  frequency_label?: string;
  due_at: string;
  next_opens_at: string;
  days_left: number;
  last_checkin: WeeklyCheckInRecord | null;
  week_prefill?: WeeklyCheckInWeekPrefill | null;
}

export async function getWeeklyCheckInStatus(
  accessToken: string,
  coachId: string,
): Promise<WeeklyCheckInStatus> {
  return request<WeeklyCheckInStatus>(
    `/coaching/client/checkins/status?coach_id=${encodeURIComponent(coachId)}`,
    { method: "GET", accessToken },
  );
}

/** A past check-in, slimmed for the check-in hub's weight trend + photo grid. */
export interface WeeklyCheckInHistoryItem {
  id: string;
  weight: number | null;
  photo_urls: Array<string | WeeklyCheckInPhoto>;
  week_start_date: string;
  submitted_at: string | null;
}

/** Past check-ins for the client's coach, newest first. Powers the hub. */
export async function listWeeklyCheckIns(
  accessToken: string,
  coachId: string,
): Promise<WeeklyCheckInHistoryItem[]> {
  return request<WeeklyCheckInHistoryItem[]>(
    `/coaching/client/checkins?coach_id=${encodeURIComponent(coachId)}`,
    { method: "GET", accessToken },
  );
}

export async function getWeeklyCheckInDetail(
  accessToken: string,
  checkinId: string,
): Promise<WeeklyCheckInRecord> {
  return request<WeeklyCheckInRecord>(
    `/coaching/client/checkins/${encodeURIComponent(checkinId)}`,
    { method: "GET", accessToken },
  );
}

export async function markWeeklyCheckInReviewViewed(
  accessToken: string,
  checkinId: string,
): Promise<WeeklyCheckInRecord> {
  return request<WeeklyCheckInRecord>(
    `/coaching/client/checkins/${encodeURIComponent(checkinId)}/viewed`,
    { method: "POST", accessToken },
  );
}

/** Submit this week's check-in (multipart: weight, notes, progress photos). */
export async function submitWeeklyCheckIn(
  accessToken: string,
  input: {
    coachId: string;
    weight?: number | null;
    notes?: string | null;
    questionnaire?: WeeklyCheckInQuestionnaire;
    photos?: {
      uri: string;
      name?: string | null;
      mimeType?: string | null;
      angle: "front" | "side" | "back";
    }[];
    video?: {
      uri: string;
      name?: string | null;
      mimeType?: string | null;
      durationSec: number;
    } | null;
  },
): Promise<WeeklyCheckInRecord> {
  const form = new FormData();
  form.append("coach_id", input.coachId);
  if (input.weight != null && Number.isFinite(input.weight)) {
    form.append("weight", String(input.weight));
  }
  if (input.notes?.trim()) {
    form.append("notes", input.notes.trim());
  }
  if (input.questionnaire && Object.keys(input.questionnaire).length > 0) {
    form.append("questionnaire", JSON.stringify(input.questionnaire));
  }
  const photos = input.photos ?? [];
  if (photos.length) {
    form.append("photo_angles", JSON.stringify(photos.map((photo) => photo.angle)));
  }
  for (const [index, photo] of photos.entries()) {
    const name = (photo.name?.trim() || `checkin-${photo.angle || index}.jpg`).replace(
      /[^A-Za-z0-9._-]+/g,
      "_",
    );
    form.append(
      "photos",
      {
        uri: photo.uri,
        name,
        type: photo.mimeType?.trim() || "image/jpeg",
      } as unknown as Blob,
    );
  }
  if (input.video?.uri) {
    const vname = (input.video.name?.trim() || "checkin-video.mp4").replace(
      /[^A-Za-z0-9._-]+/g,
      "_",
    );
    form.append("video_duration_sec", String(input.video.durationSec));
    form.append(
      "video",
      {
        uri: input.video.uri,
        name: vname,
        type: input.video.mimeType?.trim() || "video/mp4",
      } as unknown as Blob,
    );
  }

  const response = await fetch(`${getApiBaseUrl()}/coaching/client/checkins`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
  return response.json() as Promise<WeeklyCheckInRecord>;
}

/** Update an existing check-in (multipart). Pass photos only when replacing images. */
export async function updateWeeklyCheckIn(
  accessToken: string,
  input: {
    checkinId: string;
    weight?: number | null;
    notes?: string | null;
    questionnaire?: WeeklyCheckInQuestionnaire;
    retainedPhotos?: WeeklyCheckInPhoto[];
    retainedPhotoUrls?: string[];
    photos?: {
      uri: string;
      name?: string | null;
      mimeType?: string | null;
      angle: "front" | "side" | "back";
    }[];
    video?: {
      uri: string;
      name?: string | null;
      mimeType?: string | null;
      durationSec: number;
    } | null;
  },
): Promise<WeeklyCheckInRecord> {
  const form = new FormData();
  if (input.weight != null && Number.isFinite(input.weight)) {
    form.append("weight", String(input.weight));
  }
  if (input.notes != null) {
    form.append("notes", input.notes.trim());
  }
  if (input.questionnaire && Object.keys(input.questionnaire).length > 0) {
    form.append("questionnaire", JSON.stringify(input.questionnaire));
  }
  if (input.retainedPhotos != null) {
    form.append("retained_photo_urls", JSON.stringify(input.retainedPhotos));
  } else if (input.retainedPhotoUrls != null) {
    form.append("retained_photo_urls", JSON.stringify(input.retainedPhotoUrls));
  }
  const photos = input.photos ?? [];
  if (photos.length) {
    form.append("photo_angles", JSON.stringify(photos.map((photo) => photo.angle)));
  }
  for (const [index, photo] of photos.entries()) {
    const name = (photo.name?.trim() || `checkin-${photo.angle || index}.jpg`).replace(
      /[^A-Za-z0-9._-]+/g,
      "_",
    );
    form.append(
      "photos",
      {
        uri: photo.uri,
        name,
        type: photo.mimeType?.trim() || "image/jpeg",
      } as unknown as Blob,
    );
  }
  if (input.video?.uri) {
    const vname = (input.video.name?.trim() || "checkin-video.mp4").replace(
      /[^A-Za-z0-9._-]+/g,
      "_",
    );
    form.append("video_duration_sec", String(input.video.durationSec));
    form.append(
      "video",
      {
        uri: input.video.uri,
        name: vname,
        type: input.video.mimeType?.trim() || "video/mp4",
      } as unknown as Blob,
    );
  }

  const response = await fetch(
    `${getApiBaseUrl()}/coaching/client/checkins/${encodeURIComponent(input.checkinId)}`,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    },
  );
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
  return response.json() as Promise<WeeklyCheckInRecord>;
}

export interface CoachingLiveSession {
  id: string;
  coach_id: string;
  title: string | null;
  description: string | null;
  status: CoachingLiveStatus | string;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  join_url: string | null;
  replay_url: string | null;
  provider?: "agora" | "livekit" | string | null;
  provider_channel_id?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  recording_url?: string | null;
  is_public?: boolean | null;
  /** Coach storefront handle for paid community CTA on public lives. */
  coach_handle?: string | null;
  coach_name?: string | null;
  /** Site path to the coach's paid community (e.g. /gabeoreki or /coaching/jacob-and-nuno). */
  community_path?: string | null;
}

export interface CoachingLiveQuestion {
  id: string;
  body: string;
  answer_body: string | null;
  answered_at: string | null;
  created_at: string;
}

export interface CoachingLiveJoinResponse {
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

export interface CoachingLiveChatMessage {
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

export async function getCoachLiveSessions(
  accessToken: string,
  coachId: string,
): Promise<CoachingLiveSession[]> {
  const payload = await request<{ sessions: CoachingLiveSession[] }>(
    `/coaching/client/live-sessions?coach_id=${encodeURIComponent(coachId)}`,
    { method: "GET", accessToken },
  );
  return payload.sessions ?? [];
}

export async function joinCoachLiveSession(
  accessToken: string,
  sessionId: string,
): Promise<CoachingLiveJoinResponse> {
  return request<CoachingLiveJoinResponse>(
    `/coaching/client/live-sessions/${encodeURIComponent(sessionId)}/join`,
    { method: "POST", accessToken },
  );
}

/** Best-effort leave stamp for webinar attendance. Never throws. */
export async function leaveCoachLiveSession(
  accessToken: string,
  sessionId: string,
): Promise<void> {
  try {
    await request<{ ok?: boolean }>(
      `/coaching/client/live-sessions/${encodeURIComponent(sessionId)}/leave`,
      { method: "POST", accessToken },
    );
  } catch {
    /* attendance must not block leaving */
  }
}

export async function getLiveSessionQuestions(
  accessToken: string,
  sessionId: string,
): Promise<CoachingLiveQuestion[]> {
  const payload = await request<{ questions: CoachingLiveQuestion[] }>(
    `/coaching/client/live-sessions/${encodeURIComponent(sessionId)}/questions`,
    { method: "GET", accessToken },
  );
  return payload.questions ?? [];
}

export async function askLiveQuestion(
  accessToken: string,
  sessionId: string,
  body: string,
): Promise<CoachingLiveQuestion> {
  return request<CoachingLiveQuestion>(
    `/coaching/client/live-sessions/${encodeURIComponent(sessionId)}/questions`,
    { method: "POST", accessToken, body: JSON.stringify({ body }) },
  );
}

export async function getLiveChatMessages(
  accessToken: string,
  sessionId: string,
): Promise<CoachingLiveChatMessage[]> {
  const payload = await request<{ messages: CoachingLiveChatMessage[] }>(
    `/coaching/client/live-sessions/${encodeURIComponent(sessionId)}/chat`,
    { method: "GET", accessToken },
  );
  return payload.messages ?? [];
}

export async function sendLiveChatMessage(
  accessToken: string,
  sessionId: string,
  message: string,
  messageType: "message" | "reaction" = "message",
): Promise<CoachingLiveChatMessage> {
  return request<CoachingLiveChatMessage>(
    `/coaching/client/live-sessions/${encodeURIComponent(sessionId)}/chat`,
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ message, message_type: messageType }),
    },
  );
}

// ─── Public (free) livestreams — joinable by any logged-in member ────────────

export async function getPublicLiveSessions(
  accessToken: string,
): Promise<CoachingLiveSession[]> {
  const payload = await request<{ sessions: CoachingLiveSession[] }>(
    `/coaching/client/public/live-sessions`,
    { method: "GET", accessToken },
  );
  return payload.sessions ?? [];
}

export async function joinPublicLiveSession(
  accessToken: string,
  sessionId: string,
): Promise<CoachingLiveJoinResponse> {
  return request<CoachingLiveJoinResponse>(
    `/coaching/client/public/live-sessions/${encodeURIComponent(sessionId)}/join`,
    { method: "POST", accessToken },
  );
}

/** Best-effort leave stamp for public live attendance. Never throws. */
export async function leavePublicLiveSession(
  accessToken: string,
  sessionId: string,
): Promise<void> {
  try {
    await request<{ ok?: boolean }>(
      `/coaching/client/public/live-sessions/${encodeURIComponent(sessionId)}/leave`,
      { method: "POST", accessToken },
    );
  } catch {
    /* attendance must not block leaving */
  }
}

export async function getPublicLiveChatMessages(
  accessToken: string,
  sessionId: string,
): Promise<CoachingLiveChatMessage[]> {
  const payload = await request<{ messages: CoachingLiveChatMessage[] }>(
    `/coaching/client/public/live-sessions/${encodeURIComponent(sessionId)}/chat`,
    { method: "GET", accessToken },
  );
  return payload.messages ?? [];
}

export async function sendPublicLiveChatMessage(
  accessToken: string,
  sessionId: string,
  message: string,
  messageType: "message" | "reaction" = "message",
): Promise<CoachingLiveChatMessage> {
  return request<CoachingLiveChatMessage>(
    `/coaching/client/public/live-sessions/${encodeURIComponent(sessionId)}/chat`,
    {
      method: "POST",
      accessToken,
      body: JSON.stringify({ message, message_type: messageType }),
    },
  );
}

export interface ChatRoomRef {
  room_id: string | null;
  whop_channel_id: string | null;
}

export type CoachingChatKind =
  | "announcement"
  | "general"
  | "ask"
  | "direct"
  | "community"
  | "presale";

export interface CoachingChatSnapshotChannel {
  coach_id: string;
  coach_name: string;
  kind: CoachingChatKind;
  message_id: string;
  created_at?: string | null;
  author_id: string;
  author_name: string;
  preview: string;
  is_mine: boolean;
  room_title: string;
}

export interface CoachingChatSnapshotResponse {
  channels: CoachingChatSnapshotChannel[];
}

export interface CoachingChatMuteEntry {
  coach_id: string;
  chat_kind: CoachingChatKind;
  muted: boolean;
}

export interface CoachingChatMutesResponse {
  mutes: CoachingChatMuteEntry[];
}

export interface CoachingChatAttachment {
  id: string;
  url: string;
  content_type: string;
  filename?: string;
}

export interface WebinarFollowupAction {
  id: string;
  label: string;
}

/**
 * Structured, interactive message payload. Currently only webinar follow-up DMs
 * use it. Clients render from this — never from parsing message content.
 */
export interface WebinarFollowupMetadata {
  type: "webinar_followup";
  campaign_id: string;
  recipient_id: string;
  live_session_id: string;
  state: "awaiting_response" | "interested" | "not_interested";
  actions?: WebinarFollowupAction[];
  offer_action?: WebinarFollowupAction;
}

export interface CoachingChatMessage {
  id: string;
  content: string;
  created_at: string | null;
  message_type?: "text" | "image" | "video" | "audio";
  attachments?: CoachingChatAttachment[];
  author: {
    id: string;
    name: string;
    is_coach?: boolean;
  };
  like_count?: number;
  liked_by_me?: boolean;
  metadata?: WebinarFollowupMetadata | Record<string, unknown>;
}

export interface WebinarFollowupOfferResolved {
  id: string;
  slug: string;
  name: string;
  offer_type: string;
  amount_cents: number;
  currency: string;
  deeplink: string | null;
}

/** Submit a structured webinar follow-up button response (idempotent server-side). */
export async function respondWebinarFollowup(
  accessToken: string,
  recipientId: string,
  response: "interested" | "not_interested",
): Promise<{ recipient: Record<string, unknown>; already_responded: boolean }> {
  return request(
    `/coaching/webinar-followup/${encodeURIComponent(recipientId)}/respond`,
    { method: "POST", accessToken, body: JSON.stringify({ response }) },
  );
}

/** Record a "View coaching" CTA click; returns the server-resolved offer. */
export async function recordWebinarFollowupOfferClick(
  accessToken: string,
  recipientId: string,
): Promise<{ offer: WebinarFollowupOfferResolved | null; attribution: Record<string, unknown> }> {
  return request(
    `/coaching/webinar-followup/${encodeURIComponent(recipientId)}/offer-click`,
    { method: "POST", accessToken },
  );
}

export interface CoachingChatMessagesResponse {
  current_user_id: string;
  can_post?: boolean;
  allow_uploads?: boolean;
  muted?: boolean;
  muted_until?: string | null;
  messages: CoachingChatMessage[];
}

export async function getClientChatConfig(
  accessToken: string,
): Promise<{ enabled: boolean }> {
  return request<{ enabled: boolean }>("/coaching/client/chat/config", {
    method: "GET",
    accessToken,
  });
}

export async function getClientChatToken(accessToken: string): Promise<{ token: string }> {
  return request<{ token: string }>("/coaching/client/chat/token", {
    method: "POST",
    accessToken,
  });
}

export async function openCommunityRoom(
  accessToken: string,
  coachId: string,
): Promise<ChatRoomRef> {
  return request<ChatRoomRef>("/coaching/client/chat/community/open", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ coach_id: coachId }),
  });
}

export async function openDirectRoom(
  accessToken: string,
  coachId: string,
): Promise<ChatRoomRef> {
  return request<ChatRoomRef>("/coaching/client/chat/direct/open", {
    method: "POST",
    accessToken,
    body: JSON.stringify({ coach_id: coachId }),
  });
}

export async function getCoachingChatSnapshot(
  accessToken: string,
): Promise<CoachingChatSnapshotResponse> {
  return request<CoachingChatSnapshotResponse>("/coaching/client/chat/snapshot", {
    method: "GET",
    accessToken,
  });
}

export async function getCoachingChatMutes(
  accessToken: string,
): Promise<CoachingChatMutesResponse> {
  return request<CoachingChatMutesResponse>("/coaching/client/chat/mutes", {
    method: "GET",
    accessToken,
  });
}

export async function setCoachingChatMute(
  accessToken: string,
  body: { coach_id: string; chat_kind: CoachingChatKind; muted: boolean },
): Promise<CoachingChatMuteEntry> {
  return request<CoachingChatMuteEntry>("/coaching/client/chat/mutes", {
    method: "PUT",
    accessToken,
    body: JSON.stringify(body),
  });
}

export async function getCoachingChatMessages(
  accessToken: string,
  coachId: string,
  kind: CoachingChatKind,
): Promise<CoachingChatMessagesResponse> {
  const { logChatDebug, logChatError } = await import("./chatDebug");
  const path = `/coaching/client/chat/${kind}/${encodeURIComponent(coachId)}/messages`;
  logChatDebug("api.getCoachingChatMessages.start", { coachId, kind, path });
  try {
    const response = await request<CoachingChatMessagesResponse>(path, {
      method: "GET",
      accessToken,
    });
    logChatDebug("api.getCoachingChatMessages.ok", {
      coachId,
      kind,
      messageCount: response.messages.length,
      currentUserId: response.current_user_id,
    });
    return response;
  } catch (error) {
    logChatError("api.getCoachingChatMessages.failed", error, { coachId, kind, path });
    throw error;
  }
}

export async function sendCoachingChatMessage(
  accessToken: string,
  coachId: string,
  kind: CoachingChatKind,
  content: string,
): Promise<{ message: CoachingChatMessage }> {
  return request<{ message: CoachingChatMessage }>(
    `/coaching/client/chat/${kind}/${encodeURIComponent(coachId)}/messages`,
    { method: "POST", accessToken, body: JSON.stringify({ content }) },
  );
}

export async function toggleCoachingChatMessageLike(
  accessToken: string,
  messageId: string,
): Promise<{ message_id: string; liked: boolean; like_count: number }> {
  return request<{ message_id: string; liked: boolean; like_count: number }>(
    `/coaching/client/chat/messages/${encodeURIComponent(messageId)}/like`,
    { method: "POST", accessToken },
  );
}

function guessVideoMimeFromUri(uri: string): string {
  const lower = uri.split("?")[0]?.toLowerCase() ?? "";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".m4v")) return "video/mp4";
  return "video/mp4";
}

export async function sendCoachingChatMessageWithMedia(
  accessToken: string,
  coachId: string,
  kind: CoachingChatKind,
  content: string,
  asset: { uri: string; mimeType?: string | null; kind: "image" | "video" },
): Promise<{ message: CoachingChatMessage }> {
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

  const response = await fetch(
    `${getApiBaseUrl()}/coaching/client/chat/${kind}/${encodeURIComponent(coachId)}/messages/media`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: form,
    },
  );

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = defaultMessageForStatus(response.status);
    try {
      const parsed = JSON.parse(bodyText) as { detail?: unknown };
      const detail = parsed.detail;
      if (typeof detail === "string" && detail.trim()) {
        message = looksLikeHtmlPayload(detail)
          ? defaultMessageForStatus(response.status)
          : detail.trim();
      }
    } catch {
      message = humanizeErrorPayload(response.status, bodyText);
    }
    throw new ApiError(response.status, normalizeApiErrorMessage(message));
  }

  return (await response.json()) as { message: CoachingChatMessage };
}

// ─── Private 1:1 calls (member) ──────────────────────────────────────────

export type {
  PrivateCall,
  PrivateCallJoin,
  PrivateCallMediaMode,
  PrivateCallStatus,
} from "./privateCallTypes";

export async function getActivePrivateCall(accessToken: string): Promise<PrivateCall> {
  return request<PrivateCall>("/coaching/client/private-calls/active", {
    method: "GET",
    accessToken,
  });
}

export async function getPrivateCall(
  accessToken: string,
  callId: string,
): Promise<PrivateCall> {
  return request<PrivateCall>(`/coaching/client/private-calls/${encodeURIComponent(callId)}`, {
    method: "GET",
    accessToken,
  });
}

export async function answerPrivateCall(
  accessToken: string,
  callId: string,
): Promise<PrivateCall> {
  return request<PrivateCall>(
    `/coaching/client/private-calls/${encodeURIComponent(callId)}/answer`,
    { method: "POST", accessToken },
  );
}

export async function declinePrivateCall(
  accessToken: string,
  callId: string,
): Promise<PrivateCall> {
  return request<PrivateCall>(
    `/coaching/client/private-calls/${encodeURIComponent(callId)}/decline`,
    { method: "POST", accessToken },
  );
}

export async function endPrivateCall(accessToken: string, callId: string): Promise<PrivateCall> {
  return request<PrivateCall>(
    `/coaching/client/private-calls/${encodeURIComponent(callId)}/end`,
    { method: "POST", accessToken },
  );
}

export async function joinPrivateCall(
  accessToken: string,
  callId: string,
): Promise<PrivateCall> {
  return request<PrivateCall>(
    `/coaching/client/private-calls/${encodeURIComponent(callId)}/join`,
    { method: "POST", accessToken },
  );
}

// ─── $30 community programming (deterministic, isolated from coaching V2) ──

export async function getCommunityProgrammingCurrent(
  accessToken: string,
): Promise<CommunityCurrentResponse> {
  return request<CommunityCurrentResponse>("/community-programming/current", {
    method: "GET",
    accessToken,
  });
}

export async function saveCommunityProgrammingIntake(
  accessToken: string,
  intake: CommunityProgrammingIntake,
): Promise<CommunityIntakeResponse> {
  return request<CommunityIntakeResponse>("/community-programming/intake", {
    method: "POST",
    accessToken,
    body: JSON.stringify(intake),
  });
}

export async function assignCommunityProgram(
  accessToken: string,
): Promise<{ program: CommunityProgram }> {
  return request<{ program: CommunityProgram }>("/community-programming/assign", {
    method: "POST",
    accessToken,
  });
}

export async function getCommunityNextWorkout(
  accessToken: string,
): Promise<CommunityNextWorkoutResponse> {
  return request<CommunityNextWorkoutResponse>(
    "/community-programming/workouts/next",
    { method: "GET", accessToken },
  );
}

export async function completeCommunityWorkout(
  accessToken: string,
  input: {
    workoutId: string;
    programId: string;
    dayIndex: number;
    exercises: CommunityExerciseLogInput[];
  },
): Promise<CommunityWorkoutCompletionResponse> {
  return request<CommunityWorkoutCompletionResponse>(
    `/community-programming/workouts/${encodeURIComponent(input.workoutId)}/complete`,
    {
      method: "POST",
      accessToken,
      // One retry covers flaky mobile networks without double-applying when the
      // first attempt already succeeded (server returns sequence mismatch).
      retries: 1,
      body: JSON.stringify({
        program_id: input.programId,
        day_index: input.dayIndex,
        exercises: input.exercises,
      }),
    },
  );
}

export async function submitCommunityProgrammingCheckIn(
  accessToken: string,
  input: CommunityCheckInInput,
): Promise<CommunityAdjustmentResult> {
  return request<CommunityAdjustmentResult>("/community-programming/check-ins", {
    method: "POST",
    accessToken,
    body: JSON.stringify(input),
  });
}

export async function changeCommunityProgrammingSchedule(
  accessToken: string,
  input: {
    training_days_per_week: number;
    preferred_training_days: string[];
  },
): Promise<CommunityAdjustmentResult> {
  return request<CommunityAdjustmentResult>(
    "/community-programming/change-schedule",
    {
      method: "POST",
      accessToken,
      body: JSON.stringify(input),
    },
  );
}

export async function getCommunityProgrammingAdjustments(
  accessToken: string,
): Promise<{ adjustments: CommunityProgramAdjustment[] }> {
  return request<{ adjustments: CommunityProgramAdjustment[] }>(
    "/community-programming/adjustments",
    { method: "GET", accessToken },
  );
}

export async function getCommunityChangeRequestStatus(
  accessToken: string,
): Promise<CommunityChangeRequestStatus> {
  return request<CommunityChangeRequestStatus>(
    "/community-programming/change-requests/status",
    { method: "GET", accessToken },
  );
}

export async function submitCommunityChangeRequest(
  accessToken: string,
  input: {
    message: string;
    photos?: CommunityChangeRequestPhoto[];
  },
): Promise<CommunityChangeRequestResponse> {
  const form = new FormData();
  form.append("message", input.message.trim());
  for (const [index, photo] of (input.photos ?? []).entries()) {
    const name = (
      photo.name?.trim() || `program-change-${index + 1}.jpg`
    ).replace(/[^A-Za-z0-9._-]+/g, "_");
    form.append(
      "photos",
      {
        uri: photo.uri,
        name,
        type: photo.mimeType?.trim() || "image/jpeg",
      } as unknown as Blob,
    );
  }
  const response = await fetch(
    `${getApiBaseUrl()}/community-programming/change-requests`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    },
  );
  if (!response.ok) {
    throw await errorFromResponse(response);
  }
  return (await response.json()) as CommunityChangeRequestResponse;
}

// ─── WHOOP integration ──────────────────────────────────────────────────────
// Server-side OAuth2 + synced Recovery / Sleep / Strain. The connect flow lives
// in lib/whoopService.ts (it opens the authorize_url below in a browser); these
// are the thin authenticated data calls.

export interface WhoopStatus {
  connected: boolean;
  connected_at?: string | null;
  scopes?: string | null;
}

export interface WhoopRecoverySummary {
  cycle_id?: number | null;
  recovery_score?: number | null;
  resting_heart_rate?: number | null;
  hrv_rmssd_milli?: number | null;
  score_state?: string | null;
  updated_at?: string | null;
}

export interface WhoopSleepSummary {
  sleep_id?: string | null;
  start?: string | null;
  end?: string | null;
  score_state?: string | null;
  performance_pct?: number | null;
  efficiency_pct?: number | null;
  consistency_pct?: number | null;
  respiratory_rate?: number | null;
  in_bed_time_milli?: number | null;
  rem_sleep_time_milli?: number | null;
  slow_wave_sleep_time_milli?: number | null;
  sleep_cycle_count?: number | null;
  disturbance_count?: number | null;
}

export interface WhoopStrainSummary {
  cycle_id?: number | null;
  start?: string | null;
  score_state?: string | null;
  strain?: number | null;
  kilojoule?: number | null;
  average_heart_rate?: number | null;
  max_heart_rate?: number | null;
}

export interface WhoopSummary {
  connected: boolean;
  recovery?: WhoopRecoverySummary | null;
  sleep?: WhoopSleepSummary | null;
  strain?: WhoopStrainSummary | null;
}

interface WhoopConnectResponse {
  authorize_url: string;
}

interface WhoopAvailabilityResponse {
  available: boolean;
}

export async function getWhoopAvailability(): Promise<boolean> {
  const response = await request<WhoopAvailabilityResponse>("/whoop/availability", {
    method: "GET",
  });
  return response.available;
}

export async function getWhoopStatus(accessToken: string): Promise<WhoopStatus> {
  return request<WhoopStatus>("/whoop/status", { method: "GET", accessToken });
}

export async function getWhoopSummary(accessToken: string): Promise<WhoopSummary> {
  return request<WhoopSummary>("/whoop/summary", { method: "GET", accessToken });
}

/** Fetch the WHOOP consent URL to open in a browser session. */
export async function getWhoopConnectUrl(accessToken: string): Promise<string> {
  const response = await request<WhoopConnectResponse>("/whoop/connect", {
    method: "GET",
    accessToken,
  });
  return response.authorize_url;
}

export async function disconnectWhoop(accessToken: string): Promise<void> {
  await request<void>("/whoop/disconnect", { method: "DELETE", accessToken });
}
