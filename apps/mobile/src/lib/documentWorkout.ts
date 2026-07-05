import { ApiError } from "./api";
import {
  mapVoiceDraftResponse,
  type VoiceWorkoutResult,
  type VoiceWorkoutSource,
} from "./voiceWorkout";
import type { WorkoutPlan } from "../types";

const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";

export interface CreateDocumentWorkoutDraftParams {
  fileUri: string;
  mimeType?: string | null;
  name?: string | null;
  source: VoiceWorkoutSource;
  existingPlan?: WorkoutPlan | null;
}

function guessFileName(
  mimeType: string | null | undefined,
  name: string | null | undefined,
): string {
  const trimmed = name?.trim();
  if (trimmed) {
    return trimmed;
  }
  const type = (mimeType || "").toLowerCase();
  if (type.includes("pdf")) {
    return "workout-notes.pdf";
  }
  if (type.includes("png")) {
    return "workout-notes.png";
  }
  if (type.includes("webp")) {
    return "workout-notes.webp";
  }
  return "workout-notes.jpg";
}

export async function createDocumentWorkoutDraft(
  accessToken: string,
  params: CreateDocumentWorkoutDraftParams,
): Promise<VoiceWorkoutResult> {
  const { fileUri, mimeType, name, source, existingPlan } = params;
  const type = mimeType?.trim() || "image/jpeg";
  const fileName = guessFileName(type, name);

  const form = new FormData();
  form.append("document", {
    uri: fileUri,
    name: fileName,
    type,
  } as unknown as Blob);
  form.append("source", source);
  if (source === "manual_workout_page" && existingPlan) {
    form.append("existingWorkoutDraft", JSON.stringify(existingPlan));
  }

  const response = await fetch(`${API_BASE}/workouts/document-draft`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = `Something went wrong (${response.status}). Please try again.`;
    if (response.status === 429) {
      message = "You're importing workouts too quickly. Please wait a moment.";
    }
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

  const json = (await response.json()) as Parameters<typeof mapVoiceDraftResponse>[0];
  return mapVoiceDraftResponse(json);
}
