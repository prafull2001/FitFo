import { ApiError } from "./api";
import {
  mapVoiceDraftResponse,
  type VoiceWorkoutResult,
  type VoiceWorkoutSource,
} from "./voiceWorkout";
import type { WorkoutPlan } from "../types";

const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";

/** Server enforces the same cap — keep in sync with apps/api document_workouts.MAX_FILES. */
export const MAX_DOCUMENT_WORKOUT_FILES = 5;

export interface DocumentWorkoutFile {
  fileUri: string;
  mimeType?: string | null;
  name?: string | null;
}

export interface CreateDocumentWorkoutDraftParams {
  files: DocumentWorkoutFile[];
  source: VoiceWorkoutSource;
  existingPlan?: WorkoutPlan | null;
}

function guessFileName(
  mimeType: string | null | undefined,
  name: string | null | undefined,
  index: number,
): string {
  const trimmed = name?.trim();
  if (trimmed) {
    return trimmed;
  }
  const suffix = index > 0 ? `-${index + 1}` : "";
  const type = (mimeType || "").toLowerCase();
  if (type.includes("pdf")) {
    return `workout-notes${suffix}.pdf`;
  }
  if (type.includes("png")) {
    return `workout-notes${suffix}.png`;
  }
  if (type.includes("webp")) {
    return `workout-notes${suffix}.webp`;
  }
  return `workout-notes${suffix}.jpg`;
}

export async function createDocumentWorkoutDraft(
  accessToken: string,
  params: CreateDocumentWorkoutDraftParams,
): Promise<VoiceWorkoutResult> {
  const { files, source, existingPlan } = params;
  const limited = files.slice(0, MAX_DOCUMENT_WORKOUT_FILES);

  const form = new FormData();
  limited.forEach((file, index) => {
    const type = file.mimeType?.trim() || "image/jpeg";
    form.append("document", {
      uri: file.fileUri,
      name: guessFileName(type, file.name, index),
      type,
    } as unknown as Blob);
  });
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
