export type JobStatus =
  | "pending"
  | "fetching"
  | "transcribing"
  | "parsing"
  | "complete"
  | "failed";

export interface IngestRequest {
  source_url: string;
}

export interface IngestResponse {
  ok: boolean;
  source_url: string;
  normalized_url: string | null;
  format_ok: boolean;
  reachable: boolean | null;
  http_status: number | null;
  error: string | null;
  job_id: string | null;
}

export interface JobResponse {
  id: string;
  user_id: string | null;
  source_url: string;
  status: JobStatus;
  error: string | null;
  provider_meta: Record<string, unknown>;
  // Source video duration (seconds), once the fetch phase resolves and the
  // provider returns metadata. Null while pending or when the provider
  // didn't include duration in its payload. Surfaced by the backend so
  // clients don't have to dig through provider-specific shapes.
  video_duration_sec: number | null;
  // Best-effort thumbnail for the import flow: API prefers a frame from the
  // downloaded video (`preview_poster`), then TikTok oEmbed, then provider CDN.
  // ship a cover. CDN URLs are signed and rotate after a few hours, so
  // treat this as a short-lived preview asset, not a long-term reference.
  thumbnail_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkoutExercise {
  name: string;
  sets: number | null;
  reps: number | null;
  duration_sec: number | null;
  rest_sec: number | null;
  notes: string | null;
  /** User-created exercise not in the Fitfo catalog. */
  is_custom?: boolean;
  /** Picker muscle group chosen when the user created a local custom exercise. */
  custom_muscle_group?: string | null;
  /** Shared id for exercises performed back-to-back as a superset. */
  superset_id?: string | null;
}

export interface WorkoutBlock {
  name: string | null;
  exercises: WorkoutExercise[];
}

export type MuscleGroup = "chest" | "back" | "shoulders" | "arms" | "legs";

export interface WorkoutPlan {
  title: string | null;
  workout_type: string;
  /** Optional explicit estimate for generated plans with non-standard pacing. */
  estimated_minutes?: number | null;
  muscle_groups?: MuscleGroup[];
  equipment: string[];
  blocks: WorkoutBlock[];
  notes: string | null;
  /** Coach's custom note for the whole workout, shown before the workout starts. */
  coach_note?: string | null;
}

export interface WorkoutRow {
  id: string;
  job_id: string;
  title: string | null;
  schema_version: number;
  plan: WorkoutPlan;
  parser_model: string | null;
  created_at: string;
}

export interface UserProfile {
  id: string;
  full_name: string;
  username?: string | null;
  instagram_handle?: string | null;
  instagram_status?: "none" | "valid" | "invalid" | "unavailable" | null;
  phone: string | null;
  email: string | null;
  apple_user_id: string | null;
  avatar_url?: string | null;
  onboarding: UserOnboarding | null;
  created_at: string | null;
  updated_at: string | null;
  /** When true, API grants Pro (server allowlist); client should treat as paid tier. */
  fitfo_pro_bypass?: boolean;
  /** When true, server confirms Pro (bypass paths or active IAP subscription). */
  has_fitfo_pro_access?: boolean;
  /** When false, you are hidden from the global live workout leaderboard. */
  show_on_live_leaderboard?: boolean;
}

export type OnboardingGoal =
  | "build_muscle"
  | "lose_fat"
  | "get_stronger"
  | "improve_cardio"
  | "stay_active"
  | "athletic_performance";

export type TrainingSplit =
  | "ppl"
  | "upper_lower"
  | "bro_split"
  | "full_body"
  | "five_three_one"
  | "arnold_split"
  | "custom";

export type ExperienceLevel = "beginner" | "intermediate" | "advanced";

export type OnboardingSex = "male" | "female" | "prefer_not_to_say";

export interface UserOnboarding {
  goals: OnboardingGoal[];
  sex: OnboardingSex | null;
  training_split: TrainingSplit;
  training_splits?: TrainingSplit[];
  custom_split_notes: string | null;
  days_per_week: number;
  weight_lbs: number;
  height_inches: number;
  experience_level: ExperienceLevel;
  age: number;
  available_equipment?: string[];
  birth_date?: string | null;
  /** Preferred UI units from onboarding / settings. */
  measurement_unit?: "imperial" | "metric" | null;
  completed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface AccountStatusRequest {
  phone: string;
  country_code?: string;
}

export interface AccountStatusResponse {
  ok: boolean;
  exists: boolean;
  normalized_phone: string;
  message: string;
}

export interface PhoneAuthInput {
  phone: string;
  country_code: string;
  sms_marketing_consent?: boolean;
}

export interface CreatorCodeValidateRequest {
  code: string;
}

export interface CreatorCodeValidateResponse {
  valid: boolean;
  code: string;
  offering_id: string | null;
  expires_at: string | null;
  reason: "expired" | "unknown" | "not_configured" | null;
}

export interface CreatorCodeRedeemRequest {
  code: string;
}

export interface CreatorCodeRedeemResponse {
  ok: boolean;
  code: string;
  trial_expires_at: string | null;
  reason: "expired" | "unknown" | "not_configured" | "already_used" | null;
}

export interface CreatorPassRedeemRequest {
  code: string;
}

export interface CreatorPassRedeemResponse {
  ok: boolean;
  code: string;
  reason: "unknown" | "not_configured" | null;
}

export interface SendOtpRequest {
  phone: string;
  country_code?: string;
  intent: OtpIntent;
  full_name?: string;
  sms_marketing_consent?: boolean;
}

export interface SendOtpResponse {
  ok: boolean;
  status: string;
  normalized_phone: string;
  message: string;
}

export type AppTab =
  | "saved"
  | "logs"
  | "coach"
  | "coaching"
  | "feed"
  | "profile"
  | "charts"
  | "ai_coach";

// ── Coaching (client side of the coaching product) ──────────────────────
export interface CoachingProgramExercise {
  name: string;
  sets?: string;
  reps?: string;
  notes?: string;
}
// ── Swim vertical (see docs/swim-vertical.md) ──────────────────────────
/** One prescribed piece of a swim session, rendered as plain text. */
export interface SwimBlock {
  kind:
    | "warmup"
    | "drill"
    | "main"
    | "pull"
    | "kick"
    | "swim"
    | "cooldown"
    | "strength"
    | "test";
  label: string;
  text: string;
  distance?: number;
  rationale?: string;
}
export interface SwimSession {
  version: number;
  unit: "yd" | "m";
  pool_length?: number;
  environment?: "pool" | "open_water";
  total_distance?: number;
  estimated_minutes?: number;
  target_rpe?: number;
  blocks: SwimBlock[];
  rationale?: string;
}
export interface CoachingProgramWorkout {
  day?: number;
  /** Calendar weekday when assigned (0=Mon … 6=Sun). */
  weekday?: number | null;
  name: string;
  /**
   * Swim sessions keep `exercises` empty and carry their content in `swim`, so
   * every lift consumer reads them as a rest day and skips them.
   */
  exercises: CoachingProgramExercise[];
  kind?: "swim" | string;
  swim?: SwimSession;
}
/** Prescribed cardio for a program week (Mon=0 … Sun=6). */
export interface CoachingProgramCardioSession {
  id: string;
  weekday: number;
  modality: string;
  duration_min: number;
  notes?: string;
  allow_client_modality?: boolean;
}
export interface CoachingProgramCardioTarget {
  mode: "weekly_target";
  total_minutes: number;
  recommended_modality?: string;
  recommended_session_minutes?: number;
  min_session_minutes?: number;
  max_session_minutes?: number;
  allow_client_modality?: boolean;
  notes?: string;
}
export interface CoachingProgramWeek {
  week?: number;
  label?: string;
  status?: "generated" | "locked" | string;
  workouts: CoachingProgramWorkout[];
  cardio?: CoachingProgramCardioSession[];
  cardio_target?: CoachingProgramCardioTarget;
}
export interface CoachingProgram {
  id: string;
  name: string;
  status: string;
  weeks: CoachingProgramWeek[];
  /** ISO date (YYYY-MM-DD) when the program calendar started; used for week math. */
  start_date?: string | null;
  /** Vertical discriminator. Missing/unknown means lift — the default path. */
  sport?: "lift" | "swim" | string | null;
  metadata?: Record<string, unknown> | null;
}
export interface CoachingCardioLog {
  id: string;
  date: string;
  modality: string;
  duration_min?: number | null;
  notes?: string | null;
  source_cardio_id?: string | null;
  program_week?: number | null;
  created_at?: string | null;
}
export interface CoachingPlanDelivery {
  id?: string | null;
  status: "queued" | "generating" | "pending_review" | "ready" | "failed" | string;
  kind?: "initial" | "revision" | string | null;
  deliver_at?: string | null;
  delivered_at?: string | null;
  nutrition_plan?: {
    calories?: number | null;
    protein_g?: number | null;
    carbs_g?: number | null;
    fat_g?: number | null;
    water_oz?: number | null;
  } | null;
  nutrition_markdown?: string | null;
  change_pending?: boolean;
  change_request?: string | null;
}
export interface CoachingClientMe {
  linked: boolean;
  my_username?: string | null;
  coach?: {
    id: string;
    name?: string | null;
    handle?: string | null;
    brand_name?: string | null;
    photo_url?: string | null;
    bio?: string | null;
    /** Vertical this coach sells. Missing/unknown means lift. */
    sport?: "lift" | "swim" | string | null;
  } | null;
  client?: {
    id: string;
    name?: string | null;
    preferred_name?: string | null;
    status?: string | null;
    tier?: string | null;
    intake_completed_at?: string | null;
  } | null;
  program?: CoachingProgram | null;
  plan_delivery?: CoachingPlanDelivery | null;
  nutrition_targets?: NutritionTargets | null;
  current_week?: number | null;
  recent_sessions?: { id: string; day?: number | null; completed_at: string | null; notes?: string | null }[];
  cardio_logs?: CoachingCardioLog[];
  recent_checkins?: {
    id: string;
    date: string;
    workout_completed?: string | null;
    weight?: number | null;
    mood?: number | null;
  }[];
}

export interface CoachingIntakePhoto {
  angle: "front" | "side" | "back";
  url?: string;
  uri?: string;
  mimeType?: string | null;
  remote?: boolean;
}

export interface CoachingIntakeSubmission {
  /** Real name for coaches (roster + notifications). */
  preferred_name?: string;
  primary_goal: string;
  goal_detail: string;
  goal_timeframe: string;
  experience_level: string;
  training_days: string[];
  time_per_session: number;
  equipment: string[];
  nutrition_support: string;
  food_restrictions?: string;
  injuries?: string;
  extra_notes?: string;
  extra?: Record<string, unknown>;
  /** Hosted intake photos returned from get_intake / sent on JSON resume. */
  photos?: CoachingIntakePhoto[];
  /** Local new uploads (mobile multipart). */
  localPhotos?: {
    angle: "front" | "side" | "back";
    uri: string;
    mimeType?: string | null;
  }[];
  retained_photos?: { angle: "front" | "side" | "back"; url: string }[];
}

// ── Nutrition (client Nutrition tab) ─────────────────────────────────────
export interface NutritionTargets {
  calories?: number | null;
  protein_g?: number | null;
  carbs_g?: number | null;
  fat_g?: number | null;
  water_oz?: number | null;
  steps?: number | null;
  meals_per_day?: number | null;
  /** Diet phase derived from the client's goal: cut / maintain / bulk. */
  goal_tier?: "cut" | "maintain" | "bulk" | null;
  /** Estimated maintenance calories (target = maintenance ± 500 by tier). */
  maintenance_calories?: number | null;
}

export interface NutritionLogEntry {
  id: string;
  date?: string | null;
  meal_name?: string | null;
  meal_type?: string | null;
  food_id?: string | null;
  food_name?: string | null;
  portion_g?: number | null;
  portion_label?: string | null;
  calories?: number | null;
  protein_g?: number | null;
  carbs_g?: number | null;
  fat_g?: number | null;
  notes?: string | null;
  logged_at?: string | null;
}

export interface NutritionSavedMeal {
  id: string;
  name: string;
  meal_type?: string | null;
  items: Array<{
    food_id?: string | null;
    food_name?: string | null;
    portion_g?: number | null;
    portion_label?: string | null;
    protein_g?: number | null;
    carbs_g?: number | null;
    fat_g?: number | null;
    calories?: number | null;
  }>;
  total_calories?: number | null;
  total_protein_g?: number | null;
  total_carbs_g?: number | null;
  total_fat_g?: number | null;
  use_count?: number | null;
  last_used_at?: string | null;
  created_at?: string | null;
}

export interface NutritionMealRecipe {
  name?: string;
  ingredients?: { item: string; amount: number; unit: string }[];
  instructions?: string | string[] | null;
  servings?: number;
}

export interface NutritionMealPlanMeal {
  meal_id: string;
  slot: string;
  recipe?: NutritionMealRecipe | null;
  nutrition?: {
    calories?: number;
    protein_g?: number;
    carbs_g?: number;
    fat_g?: number;
  } | null;
}

export interface NutritionMealPlanDay {
  week_start?: string;
  day: string;
  meals: NutritionMealPlanMeal[];
}

export interface NutritionMealPlan {
  generated_at?: string;
  source?: string;
  days: NutritionMealPlanDay[];
}

export interface NutritionTotals {
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

export interface NutritionFoodItem {
  id: string;
  name: string;
  brand?: string | null;
  kcal_per_serving?: number | null;
  protein_g?: number | null;
  carbs_g?: number | null;
  fat_g?: number | null;
  serving_size_g?: number | null;
  serving_size_label?: string | null;
  verified?: boolean;
  source?: string;
  use_count?: number | null;
  portion_label?: string | null;
}

export interface NutritionFoodPortion {
  label: string;
  gram_weight: number;
}

export interface NutritionFoodDetails extends NutritionFoodItem {
  portions?: NutritionFoodPortion[];
  per_100g?: {
    calories?: number | null;
    protein_g?: number | null;
    carbs_g?: number | null;
    fat_g?: number | null;
    fiber_g?: number | null;
    sodium_mg?: number | null;
  } | null;
  ingredients?: string | null;
}

export interface NutritionAiParsedItem {
  name: string;
  brand?: string | null;
  amount: number;
  unit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  confidence: "high" | "medium" | "low";
  assumptions?: string[];
}

export interface NutritionAiParseResult {
  meal_name: string | null;
  items: NutritionAiParsedItem[];
  total: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
  };
}

export interface ClientNutrition {
  enabled: boolean;
  wants_meal_plan: boolean;
  targets: NutritionTargets | null;
  recommended_targets?: Partial<
    Record<"cut" | "maintain" | "bulk", NutritionTargets>
  > | null;
  meals_per_day?: number | null;
  meal_plan?: NutritionMealPlan | null;
  recent_foods?: NutritionFoodItem[];
  common_foods?: NutritionFoodItem[];
  today: {
    date: string;
    totals: NutritionTotals;
    logs: NutritionLogEntry[];
    water_glasses?: number;
    water_oz?: number;
    steps?: number;
    steps_source?: string | null;
  };
}

import type { ChatCitation } from "../lib/chat";
export type { ChatCitation };

export interface CoachChatMessage {
  role: "user" | "assistant";
  content: string;
  citations?: ChatCitation[];
  variant?: "feature_feedback" | "set_recommendation" | "set_logged" | "swap_suggestion";
  loggedSetLabel?: string;
  swapExerciseName?: string;
  swapFromExerciseName?: string;
  swapApplied?: boolean;
}

export interface CoachConversation {
  id: string;
  title: string;
  lastMessagePreview: string;
  updatedAt: string;
  messages: CoachChatMessage[];
  type: "workout" | "general";
  workoutTitle?: string;
}

export type AuthMode = "login" | "signup" | "otp";

export type OtpIntent = "login" | "signup";

export interface VerifyOtpRequest {
  phone: string;
  country_code?: string;
  code: string;
  intent: OtpIntent;
  full_name?: string;
  sms_marketing_consent?: boolean;
}

export interface VerifyOtpResponse {
  ok: boolean;
  verified: boolean;
  access_token: string;
  token_type: "bearer";
  profile: UserProfile;
  message: string;
}

export interface SendEmailOtpRequest {
  email: string;
  intent: OtpIntent;
  full_name?: string;
}

export interface SendEmailOtpResponse {
  ok: boolean;
  status: string;
  email: string;
  message: string;
}

export interface VerifyEmailOtpRequest {
  email: string;
  code: string;
  intent: OtpIntent;
  full_name?: string;
  password?: string;
}

export interface VerifyEmailOtpResponse {
  ok: boolean;
  verified: boolean;
  access_token: string;
  token_type: "bearer";
  profile: UserProfile;
  message: string;
}

export interface AppleSignInRequest {
  identity_token: string;
  raw_nonce?: string;
  full_name?: string;
  email?: string;
}

export interface AppleSignInResponse {
  ok: boolean;
  verified: boolean;
  access_token: string;
  token_type: "bearer";
  profile: UserProfile;
  message: string;
}

export interface GoogleSignInRequest {
  id_token: string;
}

export interface GoogleSignInResponse {
  ok: boolean;
  verified: boolean;
  access_token: string;
  token_type: "bearer";
  profile: UserProfile;
  message: string;
}

export interface EmailSignupRequest {
  full_name: string;
  email: string;
  password: string;
}

export interface EmailLoginRequest {
  email: string;
  password: string;
}

export interface RequestPasswordResetRequest {
  email?: string;
  username?: string;
}

export interface RequestPasswordResetResponse {
  ok: boolean;
  message: string;
}

export type FindAccountChannel = "auto" | "email" | "username" | "phone" | "name";

export interface FindAccountRequest {
  query: string;
  channel?: FindAccountChannel;
  country_code?: string;
}

export interface FindAccountPath {
  method: string;
  action: string;
  label: string;
  detail?: string | null;
}

export interface FindAccountMatch {
  matched_via: string;
  username?: string | null;
  username_exact?: string | null;
  name_hint?: string | null;
  avatar_url?: string | null;
  paths: FindAccountPath[];
}

export interface FindAccountResponse {
  ok: boolean;
  found: boolean;
  matched_via?: string | null;
  matches: FindAccountMatch[];
  message: string;
}

export interface ResetPasswordRequest {
  token: string;
  password: string;
}

export interface PasswordSignupRequest {
  full_name: string;
  username: string;
  password: string;
}

export interface PasswordLoginRequest {
  username: string;
  password: string;
}

export interface PasswordAuthResponse {
  ok: boolean;
  verified: boolean;
  access_token: string;
  token_type: "bearer";
  profile: UserProfile;
  message: string;
}

export interface LoginCredentialMethod {
  id: string;
  email: string;
  one_time: boolean;
  consumed: boolean;
  created_by_admin: boolean;
  created_at: string | null;
}

export interface AuthMethodsResponse {
  ok: boolean;
  phone: string | null;
  email: string | null;
  apple_linked: boolean;
  google_linked: boolean;
  google_email: string | null;
  password_linked: boolean;
  login_credentials?: LoginCredentialMethod[];
  credentials_limit?: number;
}

export interface LinkPhoneSendResponse {
  ok: boolean;
  status: string;
  normalized_phone: string;
  message: string;
}

export interface LinkMethodResponse {
  ok: boolean;
  profile: UserProfile;
  message: string;
}

export interface MergePhoneSendResponse {
  ok: boolean;
  status: string;
  normalized_phone: string;
  message: string;
}

export interface MergeAccountSummary {
  completed_workouts: number;
  saved_workouts: number;
  scheduled_workouts: number;
  body_weight_entries: number;
  lift_set_logs: number;
  workout_posts: number;
  user_custom_exercises: number;
  workouts: number;
  ingestion_jobs: number;
}

export interface MergeAccountResponse {
  ok: boolean;
  profile: UserProfile;
  message: string;
  summary: MergeAccountSummary;
}

export interface MeResponse {
  ok: boolean;
  profile: UserProfile;
}

export interface PatchProfileRequest {
  full_name: string;
}

export interface SaveEmailRequest {
  email: string;
}

export interface SaveEmailResponse {
  ok: boolean;
  profile: UserProfile;
  message: string;
}

export interface SaveUsernameRequest {
  username: string;
}

export interface UsernameCheckResponse {
  ok: boolean;
  username: string;
  available: boolean;
  message: string;
}

export interface SaveUsernameResponse {
  ok: boolean;
  profile: UserProfile;
  message: string;
}

export interface SaveInstagramHandleRequest {
  instagram_handle: string;
  instagram_status?: "none" | "valid" | "invalid" | "unavailable";
}

export interface SaveInstagramHandleResponse {
  ok: boolean;
  profile: UserProfile;
  message: string;
}

export interface SaveOnboardingRequest {
  goals: OnboardingGoal[];
  sex: OnboardingSex;
  training_split: TrainingSplit;
  training_splits?: TrainingSplit[];
  custom_split_notes?: string | null;
  days_per_week: number;
  weight_lbs: number;
  height_inches: number;
  experience_level: ExperienceLevel;
  age: number;
  available_equipment?: string[];
  /** ISO calendar date (YYYY-MM-DD) from the birthday step. */
  birth_date?: string | null;
  /** Preferred UI units (imperial lb/ft·in vs metric kg/cm). */
  measurement_unit?: "imperial" | "metric" | null;
}

export interface SaveOnboardingResponse {
  ok: boolean;
  profile: UserProfile;
  message: string;
}

export interface BodyWeightEntryRecord {
  id: string;
  user_id: string;
  weight_lbs: number;
  source: "onboarding" | "manual" | string;
  recorded_at: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface BodyWeightEntryCreateRequest {
  weight_lbs: number;
}

export type BodyProgressMetric = "weight" | "waist" | "bmi";

export interface BodyWaistEntryRecord {
  id: string;
  user_id: string;
  waist_in: number;
  source: "manual" | "checkin" | string;
  recorded_at: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface BodyWaistEntryCreateRequest {
  waist_in: number;
}

export interface BodyProgressGoalRecord {
  id: string;
  user_id: string;
  metric: BodyProgressMetric;
  target_value: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface BodyProgressGoalUpsertRequest {
  metric: BodyProgressMetric;
  target_value: number;
}

export interface BodyMeasurementLogPayload {
  weightLbs?: number | null;
  waistIn?: number | null;
  goals?: Partial<Record<BodyProgressMetric, number | null>>;
}

export interface UserCustomExerciseRecord {
  id: string;
  user_id: string;
  name: string;
  muscle_group: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface UserCustomExerciseCreateRequest {
  name: string;
  muscle_group?: string | null;
}

export interface PendingOtpChallenge {
  intent: OtpIntent;
  /** SMS: the E.164 number. Email: the address (display + verify target). */
  phone: string;
  countryCode: string | null;
  fullName: string | null;
  sentAt: number;
  /** Which transport carried the code; omitted means "sms" (legacy). */
  channel?: "sms" | "email";
  /** Email signup only: password collected on the form, applied at verify. */
  password?: string | null;
  /** Phone signup: TCPA consent captured before OTP send. */
  smsMarketingConsent?: boolean;
}

export interface StoredAuthSession {
  accessToken: string;
  profile: UserProfile | null;
}

export interface SavedRoutinePreview {
  id: string;
  savedWorkoutId?: string;
  scheduledWorkoutId?: string;
  workoutId?: string | null;
  jobId?: string | null;
  sourceUrl?: string | null;
  scheduledFor?: string;
  /** Minutes from local midnight (0–1439) when this workout is planned. */
  scheduledTimeMinutes?: number;
  title: string;
  description: string;
  metaLeft: string;
  metaRight: string;
  badgeLabel?: string;
  workoutPlan?: WorkoutPlan;
  /** When set, preview is browse-only until this ISO date (local calendar day). */
  startLockedUntil?: string | null;
  /** Metadata carried from Quick Start until the user confirms Begin. */
  generatedQuickStart?: {
    signature: string;
    workoutType: string;
  };
  // Best-effort cover image from the import job or persisted library rows.
  thumbnailUrl?: string | null;
}

export interface ActiveSetPreview {
  id: string;
  label: string;
  targetReps: number | null;
  targetDurationSec: number | null;
  loggedWeight: string;
  loggedReps: string;
  /** Optional reps in reserve for this set. 0 = failure, 4+ = plenty left. */
  rir?: string | null;
  completed: boolean;
  skipped?: boolean;
  /**
   * Free-form per-set note ("felt heavy", "drop set 60 → 50", etc).
   * Persisted into `completed_workouts.exercises[].sets[].notes` on finish so
   * users can review them when they reopen the workout from history.
   */
  notes?: string | null;
  /**
   * Unit the athlete used when typing `loggedWeight`. Stored alongside the
   * value so historical sets always render in the unit they were entered in,
   * even if the athlete later flips their imperial/metric preference. Older
   * rows that pre-date this field default to `lb` at read time.
   */
  weightUnit?: "lb" | "kg";
  /** When true, this set was inserted by the warm-up calculator. */
  isWarmup?: boolean;
  /**
   * Body side for unilateral (single-arm / single-leg) exercises. Unset for
   * normal bilateral sets. When present, each working set is split into a
   * `left` and `right` row so the athlete can log — and later review — how each
   * limb progresses independently. Persisted straight into the completed
   * workout JSON (no schema change needed).
   */
  side?: "left" | "right" | null;
}

export interface ActiveExercisePreview {
  id: string;
  name: string;
  subtitle: string;
  blockName: string | null;
  notes: string | null;
  restSeconds: number | null;
  sets: ActiveSetPreview[];
  /** User-created exercise not in the Fitfo catalog. */
  isCustom?: boolean;
  /** Muscle group chosen when creating a local custom exercise. */
  customMuscleGroup?: string | null;
  /**
   * True for unilateral movements (single-arm/leg). Drives per-side set rows
   * and add/remove-set behavior (sets are added/removed as left+right pairs).
   */
  isUnilateral?: boolean;
  /** Shared id for exercises performed back-to-back as a superset. */
  supersetId?: string | null;
}

export interface ActiveSessionPreview {
  title: string;
  description: string;
  startedAt: number;
  /**
   * When set, finishing the session marks this `scheduled_workouts` row
   * completed so it drops off the calendar and upcoming lists.
   */
  scheduledWorkoutId?: string | null;
  /**
   * Set when the in-session workout UI is dismissed — hub/logs cards use this
   * instead of Date.now so elapsed stops until the athlete resumes.
   */
  hubTimerFrozenWallMs?: number;
  /** Wall-clock ms when the athlete paused; null while the timer is running. */
  workoutPausedAtWallMs?: number | null;
  /** Total ms spent paused across this session (excluded from elapsed). */
  workoutPausedAccumulatorMs?: number;
  /** Absolute wall-clock time when the active between-set rest ends. */
  restEndAtMs?: number | null;
  /** The device currently recording the live HealthKit workout. */
  appleHealthWorkoutOwner?: "iphone" | "watch";
  /** Sensor summary reported by the Apple Watch when it finished the workout. */
  watchMetrics?: {
    averageHeartRateBpm: number | null;
    maxHeartRateBpm: number | null;
    activeCaloriesKcal: number | null;
  } | null;
  /**
   * Wall-clock ms when the athlete finished on the Apple Watch. A watch finish
   * can be applied long after it happened (queued while the phone app was
   * dead), so duration/Health end-time must use this instead of Date.now().
   */
  watchFinishedAtMs?: number | null;
  averageRestSeconds: number | null;
  exercises: ActiveExercisePreview[];
  sourceWorkoutId?: string | null;
  sourceJobId?: string | null;
  sourceUrl?: string | null;
  workoutPlan?: WorkoutPlan | null;
  /** Shared Pro workout session with friends (live progress + chat). */
  workoutGroupId?: string | null;
  /** When set, finishing the session also writes back to the coach dashboard. */
  coachingContext?: {
    programId: string;
    week: number;
    day: number;
    clientId: string;
  };
  /** Deterministic $30 program metadata used to update progression on finish. */
  communityProgrammingContext?: {
    programId: string;
    workoutId: string;
    dayIndex: number;
    exerciseAssignments: Array<{
      assignmentId: string;
      sessionExerciseId: string;
      prescribedWeight: number | null;
    }>;
  };
}

export interface SavedWorkoutRecord {
  id: string;
  user_id: string;
  workout_id: string | null;
  job_id: string | null;
  source_url: string | null;
  /** Present after API migration `013_saved_scheduled_thumbnail`; optional for older payloads. */
  thumbnail_url?: string | null;
  title: string;
  description: string | null;
  meta_left: string | null;
  meta_right: string | null;
  badge_label: string | null;
  workout_plan: WorkoutPlan | null;
  saved_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface SavedWorkoutUpsertRequest {
  workout_id?: string | null;
  job_id?: string | null;
  source_url?: string | null;
  thumbnail_url?: string | null;
  title: string;
  description?: string | null;
  meta_left?: string | null;
  meta_right?: string | null;
  badge_label?: string | null;
  workout_plan?: WorkoutPlan | null;
}

export interface SavedWorkoutUpdateRequest {
  title?: string;
  description?: string | null;
  meta_left?: string | null;
  meta_right?: string | null;
  badge_label?: string | null;
  workout_plan?: WorkoutPlan | null;
  source_url?: string | null;
}

export interface CsvImportedSet {
  set_index: number | null;
  set_type: string | null;
  weight_lbs: number | null;
  reps: number | null;
  distance_miles: number | null;
  duration_seconds: number | null;
  rpe: number | null;
}

export interface CsvImportedExercise {
  name: string;
  notes: string | null;
  superset_id: string | null;
  sets: CsvImportedSet[];
}

export interface CsvImportedWorkout {
  title: string;
  start_time: string | null;
  end_time: string | null;
  description: string | null;
  exercises: CsvImportedExercise[];
  workout_plan: WorkoutPlan | null;
  saved_workout: SavedWorkoutRecord;
}

export interface CsvImportResponse {
  success: boolean;
  source_app: "hevy" | "strong" | "generic_csv" | string;
  source_file_name: string | null;
  imported_workouts_count: number;
  imported_sets_count: number;
  workouts: CsvImportedWorkout[];
}

export type ScheduledWorkoutStatus =
  | "scheduled"
  | "completed"
  | "skipped"
  | "cancelled";

export interface ScheduledWorkoutRecord {
  id: string;
  user_id: string;
  source_workout_id: string | null;
  workout_id: string | null;
  job_id: string | null;
  source_url: string | null;
  /** Present after API migration `013_saved_scheduled_thumbnail`. */
  thumbnail_url?: string | null;
  scheduled_for: string;
  scheduled_time_minutes?: number | null;
  status: ScheduledWorkoutStatus;
  title: string;
  description: string | null;
  meta_left: string | null;
  meta_right: string | null;
  badge_label: string | null;
  workout_plan: WorkoutPlan | null;
  /** Device calendar event mirroring this schedule; present after migration `103_scheduled_workouts_calendar_event`. */
  calendar_event_id?: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface ScheduledWorkoutCreateRequest {
  source_workout_id?: string | null;
  workout_id?: string | null;
  job_id?: string | null;
  source_url?: string | null;
  thumbnail_url?: string | null;
  scheduled_for: string;
  scheduled_time_minutes?: number | null;
  title: string;
  description?: string | null;
  meta_left?: string | null;
  meta_right?: string | null;
  badge_label?: string | null;
  workout_plan?: WorkoutPlan | null;
}

export interface ScheduledWorkoutUpdateRequest {
  scheduled_for?: string;
  scheduled_time_minutes?: number | null;
  status?: ScheduledWorkoutStatus;
  title?: string;
  description?: string | null;
  meta_left?: string | null;
  meta_right?: string | null;
  badge_label?: string | null;
  workout_plan?: WorkoutPlan | null;
  source_url?: string | null;
  calendar_event_id?: string | null;
}

export interface CompletedWorkoutRecord {
  id: string;
  user_id: string;
  workout_id: string | null;
  job_id: string | null;
  source_url: string | null;
  title: string;
  description: string | null;
  summary: string | null;
  exercises: ActiveExercisePreview[];
  workout_plan: WorkoutPlan | null;
  notes: string | null;
  calories: number | null;
  difficulty: string | null;
  tags: string[];
  average_rest_seconds: number | null;
  started_at: string | null;
  completed_at: string;
  created_at: string | null;
  updated_at: string | null;
}

/** Snapshot of workout stats rendered on a post card. All fields optional. */
export interface WorkoutPostStats {
  title?: string;
  durationMin?: number;
  exerciseCount?: number;
  totalVolumeLbs?: number;
  streakDays?: number;
}

/** A personal training-feed post: caption + optional photo, optionally tied to a completed workout. */
export interface WorkoutPost {
  id: string;
  user_id: string;
  completed_workout_id: string | null;
  caption: string | null;
  photo_url: string | null;
  stats: WorkoutPostStats;
  created_at: string | null;
  updated_at: string | null;
}

export interface WorkoutPostCreateRequest {
  caption?: string | null;
  photo_url?: string | null;
  completed_workout_id?: string | null;
  stats?: WorkoutPostStats;
}

export interface CompletedWorkoutUpdateRequest {
  title?: string;
  completed_at?: string;
  started_at?: string | null;
  description?: string | null;
  summary?: string | null;
  exercises?: ActiveExercisePreview[];
  workout_plan?: WorkoutPlan | null;
  notes?: string | null;
  calories?: number | null;
  difficulty?: string | null;
  tags?: string[];
  average_rest_seconds?: number | null;
}

export interface CompletedWorkoutCreateRequest {
  workout_id?: string | null;
  job_id?: string | null;
  source_url?: string | null;
  title: string;
  description?: string | null;
  summary?: string | null;
  exercises: ActiveExercisePreview[];
  workout_plan?: WorkoutPlan | null;
  notes?: string | null;
  calories?: number | null;
  difficulty?: string | null;
  tags?: string[];
  average_rest_seconds?: number | null;
  started_at?: string | null;
  completed_at?: string | null;
}

/** Latest logged set from lift_set_logs /lift-history/latest-snapshot (per exercise_key + set slot). */
export interface LiftLatestSetSnapshot {
  exercise_key: string;
  exercise_name: string;
  set_position: number;
  weight_lbs: number | null;
  reps: number | null;
  duration_sec: number | null;
  recorded_at: string;
  last_session_recorded_at?: string | null;
  personal_record_weight_lbs?: number | null;
  personal_record_reps?: number | null;
  personal_record_recorded_at?: string | null;
}

/** One ranked row on the FitFo Score leaderboard (GET /leaderboard). */
export interface LeaderboardEntry {
  rank: number;
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  current_streak_days: number;
  longest_streak_days: number;
  total_workouts: number;
  /** All-time FitFo Score — primary rank metric (rest days via plan target). */
  fitfo_score?: number;
  is_current_user?: boolean;
  last_workout_id?: string | null;
  last_workout_title?: string | null;
  last_workout_completed_at?: string | null;
  last_workout_exercise_count?: number | null;
  is_live?: boolean;
}

export interface LiveWorkoutLeaderboardEntry {
  rank: number;
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  workout_title: string;
  started_at: string;
  is_paused?: boolean;
  exercise_count?: number;
  completed_set_count?: number;
  total_set_count?: number;
  elapsed_seconds?: number;
  current_exercise_name?: string | null;
  current_set_number?: number | null;
  is_current_user?: boolean;
}

export interface LiveWorkoutLeaderboardResponse {
  entries: LiveWorkoutLeaderboardEntry[];
  current_user_entry?: LiveWorkoutLeaderboardEntry | null;
}

export type LeaderboardMode = "score" | "streak";
export type LeaderboardScope = "global" | "friends";
export type FriendRelationshipStatus =
  | "none"
  | "friends"
  | "request_sent"
  | "request_received";

export interface ActiveWorkoutPresencePayload {
  title: string;
  started_at: string;
  is_paused: boolean;
  exercise_count: number;
  completed_set_count: number;
  total_set_count: number;
  current_exercise_name?: string | null;
  current_set_number?: number | null;
  paused_seconds?: number;
}

export interface LiveHopInResponse {
  user_id: string;
  workout_title: string;
  saved_workout_id?: string | null;
  completed_workout_id?: string | null;
  workout_plan?: WorkoutPlan | null;
  can_hop_in: boolean;
  is_friend?: boolean;
  host_group_id?: string | null;
}

export interface WorkoutGroupParticipant {
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  joined_at?: string | null;
  current_exercise_name?: string | null;
  current_set_number?: number | null;
  completed_set_count?: number;
  total_set_count?: number;
  is_paused?: boolean;
  last_seen_at?: string | null;
  is_host?: boolean;
}

export interface WorkoutGroupMessage {
  id: string;
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  body: string;
  created_at: string;
}

export interface WorkoutGroupResponse {
  id: string;
  host_user_id: string;
  title: string;
  status: string;
  max_participants?: number;
  created_at?: string | null;
  workout_plan?: WorkoutPlan | null;
  saved_workout_id?: string | null;
  participants: WorkoutGroupParticipant[];
  messages: WorkoutGroupMessage[];
}

export interface WorkoutGroupCreateRequest {
  title: string;
  workout_plan?: WorkoutPlan | null;
  saved_workout_id?: string | null;
  friend_user_ids: string[];
}

export interface WorkoutGroupPresenceRequest {
  current_exercise_name?: string | null;
  current_set_number?: number | null;
  completed_set_count: number;
  total_set_count: number;
  is_paused: boolean;
}

export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
  /** The caller's row when they rank outside the returned top list. */
  current_user_entry?: LeaderboardEntry | null;
  /** Total users ranked on the streak leaderboard. */
  total_participants?: number;
  /** Total registered FitFo users. */
  total_users?: number;
}

export interface FriendEntry {
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  created_at?: string | null;
}

export interface FriendsListResponse {
  friends: FriendEntry[];
}

export interface FriendRequestEntry {
  from_user_id: string;
  to_user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  status: string;
  created_at?: string | null;
}

export interface FriendRequestsResponse {
  incoming: FriendRequestEntry[];
  outgoing: FriendRequestEntry[];
}

export interface FriendWorkoutSummary {
  id: string;
  title: string;
  completed_at?: string | null;
  exercise_count?: number;
  fitfo_score?: number | null;
}

export interface FriendSavedWorkoutSummary {
  id: string;
  title: string;
  saved_at?: string | null;
  exercise_count?: number;
  source_url?: string | null;
}

export interface FriendProfileResponse {
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  rank?: number | null;
  total_participants?: number;
  current_streak_days: number;
  longest_streak_days: number;
  total_workouts: number;
  is_friend?: boolean;
  friend_status?: FriendRelationshipStatus;
  /** All-time FitFo Score (plan adherence). Null when unavailable. */
  fitfo_score?: number | null;
  recent_workouts: FriendWorkoutSummary[];
  saved_workouts?: FriendSavedWorkoutSummary[];
  avg_session_fitfo_score?: number | null;
  fitfo_score_all_time?: number;
  /** completed_at timestamps for the contribution graph (recent first). */
  workout_dates: string[];
  live_hop_in?: LiveHopInResponse | null;
}

export type FriendChallengeType =
  | "workout_count_week"
  | "exercise_pr_percent"
  | "exercise_weight"
  | "workout_together";

export type FriendChallengeStatus =
  | "pending"
  | "active"
  | "completed"
  | "declined"
  | "expired"
  | "cancelled";

export interface FriendChallengeUserSummary {
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
}

export interface FriendChallengeProgress {
  workout_count: number;
  best_weight_lbs?: number | null;
  target_weight_lbs?: number | null;
  hit_target?: boolean;
}

export interface FriendChallengeRecord {
  id: string;
  challenger_user_id: string;
  challenged_user_id: string;
  challenge_type: FriendChallengeType;
  status: FriendChallengeStatus;
  exercise_name?: string | null;
  target_weight_lbs?: number | null;
  target_percent_increase?: number | null;
  challenger_baseline_weight_lbs?: number | null;
  challenged_baseline_weight_lbs?: number | null;
  challenger_progress: FriendChallengeProgress;
  challenged_progress: FriendChallengeProgress;
  winner_user_id?: string | null;
  message?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  completed_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  challenger?: FriendChallengeUserSummary | null;
  challenged?: FriendChallengeUserSummary | null;
  viewer_role?: "challenger" | "challenged" | "observer" | null;
}

export interface FriendChallengeListResponse {
  challenges: FriendChallengeRecord[];
  sent_count: number;
  sent_limit?: number | null;
  can_send_more: boolean;
}

export interface FriendChallengeCreateRequest {
  challenged_user_id: string;
  challenge_type: FriendChallengeType;
  exercise_name?: string | null;
  target_weight_lbs?: number | null;
  target_percent_increase?: number | null;
  message?: string | null;
}

export interface WorkoutTogetherInviteRequest {
  friend_user_ids: string[];
  workout_title?: string | null;
}

export interface ExerciseFormGuideData {
  id: string;
  name: string;
  poster_path: string | null;
  animation_path: string | null;
  poster_url: string | null;
  animation_url: string | null;
  benefits: string[];
  step_instructions: Array<{ step: number; text: string }>;
  common_mistakes: string[];
  about: string | null;
  media_match_quality: "exact" | "equipment_variant" | "similar_movement" | null;
  media_canonical_name: string | null;
  catalog_visible: boolean;
}

// --- Social challenges (participant-based) ---
export type ChallengeScope = "micro_friends" | "macro_public";
export type ChallengeLogicMode = "competitive_race" | "collaborative_coop";
export type ChallengeMetricType =
  | "workout_count"
  | "exercise_pr"
  | "total_volume"
  /** Total reps logged — the lifting analogue of a distance challenge. */
  | "total_reps";
export type ChallengeStatus = "pending" | "active" | "completed" | "archived";
export type ChallengeInviteStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "removed";
export type ChallengeVerificationStatus =
  | "pending_peer_vote"
  | "approved"
  | "rejected";
export type ChallengeVoteValue = "approve" | "reject";

export interface ChallengeUserSummary {
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
}

export interface ChallengeParticipant {
  user_id: string;
  role: string;
  invite_status: ChallengeInviteStatus;
  current_value: number;
  baseline_value?: number | null;
  hit_target: boolean;
  user?: ChallengeUserSummary | null;
}

export interface ChallengeVerificationVoteSummary {
  approve: number;
  reject: number;
  my_vote?: ChallengeVoteValue | null;
}

export interface ChallengeVerificationPost {
  id: string;
  user_id: string;
  media_url: string;
  media_type: string;
  caption?: string | null;
  claimed_value?: number | null;
  status: ChallengeVerificationStatus;
  votes: ChallengeVerificationVoteSummary;
  created_at?: string | null;
  user?: ChallengeUserSummary | null;
}

export interface ChallengeMessage {
  id: string;
  user_id: string;
  body: string;
  verification_post_id?: string | null;
  created_at?: string | null;
  user?: ChallengeUserSummary | null;
}

export interface ChallengeRecord {
  id: string;
  host_id: string;
  title: string;
  scope: ChallengeScope;
  logic_mode: ChallengeLogicMode;
  metric_type: ChallengeMetricType;
  target_exercises: string[];
  target_value?: number | null;
  start_at?: string | null;
  end_at?: string | null;
  verification_required: boolean;
  consequence_text?: string | null;
  group_progress: number;
  status: ChallengeStatus;
  winner_user_id?: string | null;
  completed_at?: string | null;
  created_at?: string | null;
  participants: ChallengeParticipant[];
  viewer_role?: string | null;
}

export interface ChallengeDetail extends ChallengeRecord {
  verification_posts: ChallengeVerificationPost[];
  messages: ChallengeMessage[];
}

export interface ChallengeListResponse {
  challenges: ChallengeRecord[];
  hosted_count: number;
  joined_count: number;
  create_limit?: number | null;
  join_limit?: number | null;
  can_create: boolean;
  can_join: boolean;
}

export interface ChallengeCreateRequest {
  title: string;
  logic_mode: ChallengeLogicMode;
  metric_type: ChallengeMetricType;
  target_exercises?: string[];
  target_value?: number | null;
  end_at?: string | null;
  verification_required?: boolean;
  consequence_text?: string | null;
  participant_user_ids?: string[];
}

// --- Open public challenges (Strava-style) ---
//
// Same engine as friend challenges, different social contract: no invite, no
// host relationship. Anyone can browse the shelf, join, and land on a live
// leaderboard with everyone else chasing the same number.

export interface PublicChallengeUser {
  user_id: string;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  /** General location pin, when that member shares one. */
  location_label?: string | null;
}

export interface PublicChallengeLeaderboardRow {
  rank: number;
  value: number;
  hit_target: boolean;
  is_me: boolean;
  user: PublicChallengeUser;
}

export interface PublicChallengeMessage {
  id: string;
  user_id: string;
  body: string;
  created_at?: string | null;
  user?: PublicChallengeUser | null;
}

/** Host / coach chip on a public challenge card. */
export interface PublicChallengeCreator {
  host_id?: string | null;
  display_name: string;
  handle?: string | null;
  avatar_url?: string | null;
  is_coach?: boolean;
}

/** Browse-card shape: enough to decide whether to join. */
export interface PublicChallengeSummary {
  id: string;
  title: string;
  description?: string | null;
  cover_emoji: string;
  logic_mode: ChallengeLogicMode;
  metric_type: ChallengeMetricType;
  target_exercises: string[];
  target_value?: number | null;
  start_at?: string | null;
  end_at?: string | null;
  status: ChallengeStatus;
  /** FitFo-run, as opposed to member-created. */
  is_official: boolean;
  is_featured: boolean;
  participant_count: number;
  group_progress: number;
  joined: boolean;
  my_value: number;
  /** Stable seed id for official creator challenges. */
  seed_key?: string | null;
  /** One challenge per creator on the browse shelf. */
  creator?: PublicChallengeCreator | null;
}

export interface PublicChallengeDetail extends PublicChallengeSummary {
  my_rank?: number | null;
  leaderboard: PublicChallengeLeaderboardRow[];
  /** The challenge's community — everyone chasing this goal, in one room. */
  messages: PublicChallengeMessage[];
}

export interface PublicChallengeListResponse {
  challenges: PublicChallengeSummary[];
}
