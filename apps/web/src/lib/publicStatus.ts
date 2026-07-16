import type { ServiceStatus } from "@/content/systemStatus";

export interface ErrorHourBucket {
  hour_start: string;
  count: number;
}

export interface PublicStatusPayload {
  overall_status: ServiceStatus;
  status_url: string;
  live_checks: Record<string, ServiceStatus>;
  error_buckets: ErrorHourBucket[];
  error_totals: {
    last_hour: number;
    last_24h: number;
    last_7d: number;
  };
  health_score?: {
    score: number;
    window_hours: number;
    signals: {
      api_requests: number | null;
      api_server_errors: number | null;
      successful_logins: number | null;
      workouts_logged: number | null;
      nutrition_logged: number | null;
      app_errors: number;
    };
  };
  checked_at: string;
}

const API_BASE =
  process.env.API_INTERNAL_URL?.trim() ||
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  "http://localhost:8000";

export async function fetchPublicStatus(): Promise<PublicStatusPayload | null> {
  try {
    const res = await fetch(`${API_BASE}/status/public`, {
      next: { revalidate: 60 },
    });
    if (!res.ok) return null;
    return (await res.json()) as PublicStatusPayload;
  } catch {
    return null;
  }
}
