/**
 * FitFo Pro AI coach picker — choose which platform coach powers chat.
 * Selection locks for 30 days before switching.
 */

import { formatApiDetail } from "./formatApiDetail";

const API_BASE = process.env.EXPO_PUBLIC_API_URL || "http://localhost:8000";

export interface AiCoachOption {
  coach_id: string;
  creator_id: string;
  coach_name: string;
  handle: string;
  display_name?: string | null;
  avatar_url?: string | null;
  tagline?: string | null;
  approved_chunks: number;
}

export interface AiCoachSelection {
  profile_id: string;
  coach_id: string;
  creator_id: string;
  coach_name?: string | null;
  handle?: string | null;
  avatar_url?: string | null;
  tagline?: string | null;
  selected_at?: string | null;
  locked_until?: string | null;
  can_switch: boolean;
}

export interface AiCoachOptionsResponse {
  items: AiCoachOption[];
  lock_days: number;
}

export class AiCoachApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "AiCoachApiError";
    this.status = status;
  }
}

async function parseError(res: Response): Promise<string> {
  const raw = await res.text().catch(() => "");
  let message = `HTTP ${res.status}`;
  try {
    const parsed = JSON.parse(raw) as { detail?: unknown };
    message = formatApiDetail(parsed.detail, message);
  } catch {
    if (raw) message = raw;
  }
  return message;
}

function authHeaders(accessToken?: string | null): Record<string, string> {
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
}

export async function fetchAiCoachOptions(
  accessToken?: string | null,
): Promise<AiCoachOptionsResponse> {
  const res = await fetch(`${API_BASE}/chat/ai-coach/options`, {
    headers: authHeaders(accessToken),
  });
  if (!res.ok) {
    throw new AiCoachApiError(res.status, await parseError(res));
  }
  return (await res.json()) as AiCoachOptionsResponse;
}

export async function fetchAiCoachSelection(
  accessToken?: string | null,
): Promise<AiCoachSelection | null> {
  const res = await fetch(`${API_BASE}/chat/ai-coach/selection`, {
    headers: authHeaders(accessToken),
  });
  if (!res.ok) {
    throw new AiCoachApiError(res.status, await parseError(res));
  }
  const data = await res.json();
  if (data == null) return null;
  return data as AiCoachSelection;
}

export async function setAiCoachSelection(
  creatorId: string,
  accessToken?: string | null,
): Promise<AiCoachSelection> {
  const res = await fetch(`${API_BASE}/chat/ai-coach/selection`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(accessToken),
    },
    body: JSON.stringify({ creator_id: creatorId }),
  });
  if (!res.ok) {
    throw new AiCoachApiError(res.status, await parseError(res));
  }
  return (await res.json()) as AiCoachSelection;
}

export function formatAiCoachLockDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
