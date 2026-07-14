import { ApiError } from "./api";

const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";

export interface ExerciseMachineScanCandidate {
  exercise_id: string;
  name: string;
  confidence: number;
  method: string;
}

export interface ExerciseMachineScanResult {
  candidates: ExerciseMachineScanCandidate[];
  equipment_label: string | null;
  vision_confidence: number;
}

export interface ScanExerciseMachineParams {
  fileUri: string;
  mimeType?: string | null;
  signal?: AbortSignal;
}

function guessFileName(mimeType: string): string {
  const type = mimeType.toLowerCase();
  if (type.includes("png")) return "machine-scan.png";
  if (type.includes("webp")) return "machine-scan.webp";
  if (type.includes("heic") || type.includes("heif")) return "machine-scan.heic";
  return "machine-scan.jpg";
}

export async function scanExerciseMachine(
  accessToken: string,
  params: ScanExerciseMachineParams,
): Promise<ExerciseMachineScanResult> {
  const mimeType = params.mimeType?.trim() || "image/jpeg";
  const form = new FormData();
  form.append("photo", {
    uri: params.fileUri,
    name: guessFileName(mimeType),
    type: mimeType,
  } as unknown as Blob);

  const response = await fetch(`${API_BASE}/exercises/identify-from-photo`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
    signal: params.signal,
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = `Something went wrong (${response.status}). Please try again.`;
    if (response.status === 403) {
      message = "Machine scan requires Fitfo Pro.";
    } else if (response.status === 429) {
      message = "You're scanning too quickly. Please wait a moment.";
    } else if (bodyText) {
      try {
        const parsed = JSON.parse(bodyText) as { detail?: string };
        if (parsed.detail?.trim()) {
          message = parsed.detail.trim();
        }
      } catch {
        // keep default
      }
    }
    throw new ApiError(message, response.status);
  }

  return response.json() as Promise<ExerciseMachineScanResult>;
}

/** Auto-select when vision + catalog match are strong enough. */
export const AUTO_PICK_SCAN_CONFIDENCE = 0.82;
