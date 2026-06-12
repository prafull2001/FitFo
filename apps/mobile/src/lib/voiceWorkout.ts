import { ApiError } from "./api";
import type { ExperienceLevel, WorkoutPlan } from "../types";

const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";

export type VoiceWorkoutSource = "create_modal" | "manual_workout_page";

/**
 * What the VoiceWorkoutButton hands back to its host. The core is a native
 * `WorkoutPlan` (so it drops straight into the existing editor); the rest is
 * display-only metadata the backend computed.
 */
export interface VoiceWorkoutDraft {
  plan: WorkoutPlan;
  transcript: string;
  difficulty: ExperienceLevel | null;
  estimatedDurationMinutes: number | null;
  warnings: string[];
  missingInfo: string[];
}

/**
 * Result of a voice-draft request: either a usable draft, or a follow-up
 * question when the backend decided the request was too unclear to build safely.
 */
export type VoiceWorkoutResult =
  | { kind: "draft"; draft: VoiceWorkoutDraft }
  | { kind: "follow_up"; message: string; transcript: string; reason: string | null };

interface VoiceDraftApiResponse {
  success: boolean;
  transcript: string;
  draft?: {
    plan: WorkoutPlan;
    difficulty: string | null;
    estimatedDurationMinutes: number | null;
    warnings: string[] | null;
    missingInfo: string[] | null;
  } | null;
  reason?: string | null;
  message?: string | null;
}

const VALID_DIFFICULTY: ReadonlySet<string> = new Set([
  "beginner",
  "intermediate",
  "advanced",
]);

function coerceDifficulty(value: string | null | undefined): ExperienceLevel | null {
  return value && VALID_DIFFICULTY.has(value) ? (value as ExperienceLevel) : null;
}

/** Pure mapper from the backend payload to a UI-friendly result. Unit-tested. */
export function mapVoiceDraftResponse(json: VoiceDraftApiResponse): VoiceWorkoutResult {
  if (json.success && json.draft) {
    return {
      kind: "draft",
      draft: {
        plan: json.draft.plan,
        transcript: json.transcript ?? "",
        difficulty: coerceDifficulty(json.draft.difficulty),
        estimatedDurationMinutes: json.draft.estimatedDurationMinutes ?? null,
        warnings: json.draft.warnings ?? [],
        missingInfo: json.draft.missingInfo ?? [],
      },
    };
  }
  return {
    kind: "follow_up",
    message:
      json.message?.trim() ||
      "I didn't quite catch that. Try saying which muscles or exercises you want.",
    transcript: json.transcript ?? "",
    reason: json.reason ?? null,
  };
}

export interface CreateVoiceWorkoutDraftParams {
  audioUri: string;
  source: VoiceWorkoutSource;
  /** Current plan to merge into (manual workout page only). */
  existingPlan?: WorkoutPlan | null;
  /** Mime type of the recording; defaults to m4a (expo-audio HIGH_QUALITY). */
  mimeType?: string;
}

/**
 * Upload a recorded clip and get back a workout draft (or a follow-up question).
 * Multipart upload mirrors `importWorkoutsFromCsv`: no Content-Type header so
 * the platform sets the multipart boundary.
 */
export async function createVoiceWorkoutDraft(
  accessToken: string,
  params: CreateVoiceWorkoutDraftParams,
): Promise<VoiceWorkoutResult> {
  const { audioUri, source, existingPlan, mimeType } = params;
  const type = mimeType?.trim() || "audio/m4a";
  const ext = type.includes("wav") ? "wav" : type.includes("mpeg") ? "mp3" : "m4a";

  const form = new FormData();
  form.append("audio", {
    uri: audioUri,
    name: `voice-workout.${ext}`,
    type,
  } as unknown as Blob);
  form.append("source", source);
  if (source === "manual_workout_page" && existingPlan) {
    form.append("existingWorkoutDraft", JSON.stringify(existingPlan));
  }

  const response = await fetch(`${API_BASE}/workouts/voice-draft`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = `Something went wrong (${response.status}). Please try again.`;
    if (response.status === 429) {
      message = "You're creating voice workouts too quickly. Please wait a moment.";
    }
    try {
      const parsed = JSON.parse(bodyText) as { detail?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        message = parsed.detail.trim();
      }
    } catch {
      // keep the default message
    }
    throw new ApiError(response.status, message);
  }

  const json = (await response.json()) as VoiceDraftApiResponse;
  return mapVoiceDraftResponse(json);
}
