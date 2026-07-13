import { ApiError } from "./api";
import type { WeightUnit } from "./measurementUnits";

export { formatScannedWeightForDisplay } from "./weightPhotoScanFormat";

const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";

export const MIN_WEIGHT_SCAN_CONFIDENCE = 0.55;

export interface WeightPhotoScanResult {
  weight: number;
  unit: WeightUnit;
  confidence: number;
  label: string | null;
}

export interface ScanWeightFromPhotoParams {
  fileUri: string;
  mimeType?: string | null;
}

function guessFileName(mimeType: string): string {
  const type = mimeType.toLowerCase();
  if (type.includes("png")) return "weight-scan.png";
  if (type.includes("webp")) return "weight-scan.webp";
  if (type.includes("heic") || type.includes("heif")) return "weight-scan.heic";
  return "weight-scan.jpg";
}

export async function scanWeightFromPhoto(
  accessToken: string,
  params: ScanWeightFromPhotoParams,
): Promise<WeightPhotoScanResult> {
  const mimeType = params.mimeType?.trim() || "image/jpeg";
  const form = new FormData();
  form.append("photo", {
    uri: params.fileUri,
    name: guessFileName(mimeType),
    type: mimeType,
  } as unknown as Blob);

  const response = await fetch(`${API_BASE}/exercises/read-weight-from-photo`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => "");
    let message = `Something went wrong (${response.status}). Please try again.`;
    if (response.status === 429) {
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

  const payload = (await response.json()) as {
    weight?: number | null;
    unit?: string | null;
    confidence?: number;
    label?: string | null;
  };

  const weight = payload.weight;
  const unit = payload.unit === "kg" ? "kg" : payload.unit === "lb" ? "lb" : null;
  const confidence = payload.confidence ?? 0;

  if (weight == null || !Number.isFinite(weight) || weight <= 0 || !unit) {
    throw new ApiError("Couldn't read a weight from that photo.", 502);
  }
  if (confidence < MIN_WEIGHT_SCAN_CONFIDENCE) {
    throw new ApiError(
      "Weight wasn't clear enough. Try the stack label or plates.",
      502,
    );
  }

  return {
    weight,
    unit,
    confidence,
    label: payload.label?.trim() || null,
  };
}
