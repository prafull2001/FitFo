/**
 * Typed client for the /admin/library/* endpoints (creator workout library).
 *
 * Every request goes through the FastAPI backend at NEXT_PUBLIC_API_URL. The
 * admin endpoints are gated server-side by CORPUS_ADMIN_ENABLED=1; if that's
 * not set, every call returns 503 with `detail`.
 */

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export const MUSCLE_GROUPS = [
  "chest",
  "back",
  "shoulders",
  "arms",
  "legs",
] as const;

export const GOALS = [
  "hypertrophy",
  "strength",
  "fat_loss",
  "endurance",
  "mobility",
  "mindset",
  "recovery",
] as const;

export const COACH_TYPES = [
  "hypertrophy",
  "strength",
  "athletic",
  "hybrid",
  "bodybuilding",
  "powerlifting",
  "calisthenics",
  "fat_loss",
  "mobility",
  "general_fitness",
  "mindset",
  "recovery",
] as const;

export const TRAINING_STYLES = [
  "push_pull_legs",
  "upper_lower",
  "full_body",
  "bro_split",
  "powerbuilding",
  "functional",
  "hiit",
  "sport_specific",
  "bodyweight",
  "machine_focused",
] as const;

export const CREATOR_FOCUS_AREAS = [
  ...MUSCLE_GROUPS,
  "full_body",
  "conditioning",
  "core",
  "glutes",
] as const;

export type ProcessingStatus =
  | "queued"
  | "fetching"
  | "transcribing"
  | "parsing"
  | "ready"
  | "failed";

export type ApprovalStatus = "pending" | "needs_review" | "approved" | "rejected";

export const IN_FLIGHT_STATUSES: ProcessingStatus[] = [
  "queued",
  "fetching",
  "transcribing",
  "parsing",
];

export interface WorkoutExercise {
  name: string;
  sets?: number | null;
  reps?: number | null;
  duration_sec?: number | null;
  rest_sec?: number | null;
  notes?: string | null;
}

export interface WorkoutBlock {
  name?: string | null;
  exercises?: WorkoutExercise[];
}

export interface WorkoutPlan {
  title?: string | null;
  workout_type?: string | null;
  muscle_groups?: string[];
  equipment?: string[];
  blocks?: WorkoutBlock[];
  [key: string]: unknown;
}

export interface LibraryWorkout {
  id: string;
  creator_id: string | null;
  source_url: string;
  platform: string;
  platform_video_id: string | null;
  title: string | null;
  plan: WorkoutPlan | null;
  transcript: string | null;
  caption: string | null;
  thumbnail_path: string | null;
  thumbnail_url: string | null;
  thumbnail_display_url: string | null;
  workout_type: string | null;
  muscle_groups: string[];
  goals: string[];
  equipment: string[];
  processing_status: ProcessingStatus;
  approval_status: ApprovalStatus;
  error: string | null;
  reviewer_notes: string | null;
  created_at: string;
  updated_at: string;
  creators?: { handle: string; display_name: string | null } | null;
}

export interface CreatorCounts {
  total: number;
  approved: number;
  pending: number;
  ready: number;
}

export interface CreatorCorpusCounts {
  sources: number;
  chunks: number;
  approved_chunks: number;
}

export interface CreatorSocialLinks {
  instagram?: string | null;
  tiktok?: string | null;
  youtube?: string | null;
  website?: string | null;
}

export interface Creator {
  id: string;
  platform: string;
  handle: string;
  display_name: string | null;
  avatar_url: string | null;
  notes: string | null;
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
  social_links?: CreatorSocialLinks;
  featured?: boolean;
  sort_order?: number;
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  counts: CreatorCounts;
  corpus_counts?: CreatorCorpusCounts;
}

export type CreatorProfileUpdate = {
  platform?: string;
  handle?: string;
  display_name?: string | null;
  avatar_url?: string | null;
  notes?: string | null;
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
  social_links?: CreatorSocialLinks;
  featured?: boolean;
  sort_order?: number;
  metadata?: Record<string, unknown>;
};

export class LibraryApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "LibraryApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(body);
      message = parsed.detail || message;
    } catch {
      if (body) message = body;
    }
    throw new LibraryApiError(res.status, message);
  }
  return res.json() as Promise<T>;
}

async function requestMultipart<T>(path: string, form: FormData): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(body);
      message = parsed.detail || message;
    } catch {
      if (body) message = body;
    }
    throw new LibraryApiError(res.status, message);
  }
  return res.json() as Promise<T>;
}

// ─── creators ─────────────────────────────────────────────────────────────

export async function listCreators(): Promise<{ items: Creator[] }> {
  return request(`/admin/library/creators`);
}

export async function createCreator(args: {
  platform: string;
  handle: string;
  display_name?: string | null;
  avatar_url?: string | null;
} & Partial<
  Omit<CreatorProfileUpdate, "platform" | "handle" | "display_name" | "avatar_url">
>): Promise<Creator> {
  return request<Creator>(`/admin/library/creators`, {
    method: "POST",
    body: JSON.stringify(args),
  });
}

export async function updateCreator(
  creatorId: string,
  args: CreatorProfileUpdate,
): Promise<Omit<Creator, "counts">> {
  return request<Omit<Creator, "counts">>(
    `/admin/library/creators/${creatorId}`,
    {
      method: "PATCH",
      body: JSON.stringify(args),
    },
  );
}

export async function fetchCreatorSocialProfile(
  creatorId: string,
): Promise<{ found: boolean; updated_fields?: string[]; error?: string }> {
  return request(`/admin/library/creators/${creatorId}/fetch-profile`, {
    method: "POST",
  });
}

export type FitfoEnrichCreatorType = "auto" | "type_a" | "type_b" | "hybrid";

export interface FitfoEnrichStarted {
  status: "running";
  creator_id: string;
}

/**
 * Kicks off FitFo enrichment in the background and returns immediately
 * ({ status: "running" }). The work (scrape + transcribe + classify) is too slow
 * to run inline, so the caller should refresh the creator shortly after to pick
 * up the written `metadata.fitfo`.
 *
 * Pass `creatorType` to force Type 1 (`type_a`) or Type 2 (`type_b`) instead of
 * auto-classifying from content.
 */
export async function enrichCreatorFitfo(
  creatorId: string,
  options?: { creatorType?: FitfoEnrichCreatorType },
): Promise<FitfoEnrichStarted> {
  const creatorType = options?.creatorType;
  const body =
    creatorType && creatorType !== "auto"
      ? JSON.stringify({ creator_type: creatorType })
      : undefined;
  return request(`/admin/library/creators/${creatorId}/enrich-fitfo`, {
    method: "POST",
    body,
    headers: body ? { "Content-Type": "application/json" } : undefined,
  });
}

export async function deleteCreator(creatorId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/library/creators/${creatorId}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let message = `HTTP ${res.status}`;
    try {
      message = JSON.parse(body).detail || message;
    } catch {
      if (body) message = body;
    }
    throw new LibraryApiError(res.status, message);
  }
}

export async function uploadCreatorAvatar(
  creatorId: string,
  file: File,
): Promise<Omit<Creator, "counts">> {
  const form = new FormData();
  form.append("file", file);
  return requestMultipart<Omit<Creator, "counts">>(
    `/admin/library/creators/${creatorId}/avatar`,
    form,
  );
}

// ─── workouts ─────────────────────────────────────────────────────────────

export interface IngestResponse {
  queued: number;
  enqueued: number;
  items: LibraryWorkout[];
}

export async function ingestWorkouts(args: {
  urls: string[];
  creator_id?: string | null;
}): Promise<IngestResponse> {
  return request<IngestResponse>(`/admin/library/workouts/ingest`, {
    method: "POST",
    body: JSON.stringify(args),
  });
}

export async function listWorkouts(args: {
  processing_status?: string[];
  approval_status?: string[];
  creator_id?: string | null;
  limit?: number;
  offset?: number;
}): Promise<{
  items: LibraryWorkout[];
  counts: Record<string, number>;
  limit: number;
  offset: number;
}> {
  const params = new URLSearchParams();
  if (args.processing_status?.length)
    params.set("processing_status", args.processing_status.join(","));
  if (args.approval_status?.length)
    params.set("approval_status", args.approval_status.join(","));
  if (args.creator_id) params.set("creator_id", args.creator_id);
  params.set("limit", String(args.limit ?? 100));
  params.set("offset", String(args.offset ?? 0));
  return request(`/admin/library/workouts?${params.toString()}`);
}

export interface WorkoutReviewBody {
  action: "approve" | "reject" | "needs_review";
  title?: string | null;
  plan?: WorkoutPlan | null;
  muscle_groups?: string[];
  goals?: string[];
  equipment?: string[];
  thumbnail_url?: string | null;
  creator_id?: string | null;
  reviewer_notes?: string | null;
}

export async function reviewWorkout(
  workoutId: string,
  body: WorkoutReviewBody,
): Promise<LibraryWorkout> {
  return request<LibraryWorkout>(`/admin/library/workouts/${workoutId}/review`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function bulkReviewWorkouts(body: {
  action: "approve" | "reject" | "needs_review";
  ids: string[];
  reviewer_notes?: string | null;
}): Promise<{ updated: number }> {
  return request<{ updated: number }>(`/admin/library/workouts/bulk-review`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function retryWorkout(workoutId: string): Promise<LibraryWorkout> {
  return request<LibraryWorkout>(`/admin/library/workouts/${workoutId}/retry`, {
    method: "POST",
  });
}

export async function processPending(
  includeFailed = false,
): Promise<{ scheduled: number; mode: string }> {
  const params = new URLSearchParams();
  if (includeFailed) params.set("include_failed", "true");
  return request<{ scheduled: number; mode: string }>(
    `/admin/library/workouts/process-pending?${params.toString()}`,
    { method: "POST" },
  );
}
