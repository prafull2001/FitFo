const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const COACHING_API_BASE = `${API_BASE}/coaching`;

export type PublicLiveSession = {
  id: string;
  coach_id: string;
  title: string | null;
  description?: string | null;
  status: string;
  provider?: string | null;
  provider_channel_id?: string | null;
  started_at?: string | null;
  is_public?: boolean | null;
  coach_handle?: string | null;
  coach_name?: string | null;
  community_path?: string | null;
};

export type PublicLiveSlugStatus = {
  status: "live" | "none" | string;
  session: PublicLiveSession | null;
  coach_name?: string | null;
  /** Paid community storefront path (checkout) — not an instant free join. */
  community_path?: string | null;
};

export type PublicLiveGuestJoin = {
  session_id: string;
  provider: string;
  app_id: string;
  channel: string;
  token: string;
  uid: number;
  role: "host" | "audience" | string;
  status: string;
  title?: string | null;
  token_expires_at?: string | null;
};

export const PUBLIC_LIVE_SLUGS = ["jacob", "nuno", "jacob-and-nuno"] as const;
export type PublicLiveSlug = (typeof PUBLIC_LIVE_SLUGS)[number];

export function isPublicLiveSlug(value: string): value is PublicLiveSlug {
  return (PUBLIC_LIVE_SLUGS as readonly string[]).includes(value);
}

export const PUBLIC_LIVE_PAGE_COPY: Record<
  PublicLiveSlug,
  { title: string; subtitle: string; photos: string[]; ogTitle: string }
> = {
  jacob: {
    title: "Jacob Oestreicher",
    subtitle: "Free live coaching on FitFo",
    photos: ["/assets/team/jacob1.jpeg"],
    ogTitle: "Join Jacob live on FitFo",
  },
  nuno: {
    title: "Nuno",
    subtitle: "Free live coaching on FitFo",
    photos: ["/assets/team/nuno1.jpeg"],
    ogTitle: "Join Nuno live on FitFo",
  },
  "jacob-and-nuno": {
    title: "Jacob & Nuno",
    subtitle: "Free live coaching on FitFo",
    photos: ["/assets/team/jacob1.jpeg", "/assets/team/nuno1.jpeg"],
    ogTitle: "Join Jacob & Nuno live on FitFo",
  },
};

export async function fetchPublicLiveBySlug(
  slug: string,
): Promise<PublicLiveSlugStatus> {
  const urls =
    typeof window !== "undefined"
      ? [`/api/coaching/public/live/${encodeURIComponent(slug)}`]
      : [
          `${COACHING_API_BASE}/public/live/${encodeURIComponent(slug)}`,
        ];

  let lastError: Error | null = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        lastError = new Error(`Could not load live status (${res.status})`);
        continue;
      }
      return (await res.json()) as PublicLiveSlugStatus;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error("Could not load live status");
    }
  }
  throw lastError ?? new Error("Could not load live status");
}

export async function guestJoinPublicLive(
  sessionId: string,
  guestId: string,
): Promise<PublicLiveGuestJoin> {
  const urls =
    typeof window !== "undefined"
      ? [
          `/api/coaching/public/live-sessions/${encodeURIComponent(sessionId)}/guest-join`,
        ]
      : [
          `${COACHING_API_BASE}/public/live-sessions/${encodeURIComponent(sessionId)}/guest-join`,
        ];

  let lastError: Error | null = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guest_id: guestId }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
      } & Partial<PublicLiveGuestJoin>;
      if (!res.ok) {
        lastError = new Error(payload.error || `Could not join live (${res.status})`);
        continue;
      }
      return payload as PublicLiveGuestJoin;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error("Could not join live");
    }
  }
  throw lastError ?? new Error("Could not join live");
}

/** Best-effort leave stamp — never throws (used from cleanup / pagehide). */
export function guestLeavePublicLive(sessionId: string, guestId: string): void {
  if (!sessionId || !guestId) return;
  const body = JSON.stringify({ guest_id: guestId });
  const sameOrigin = `/api/coaching/public/live-sessions/${encodeURIComponent(sessionId)}/guest-leave`;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon(sameOrigin, blob)) return;
    }
  } catch {
    /* fall through */
  }
  void fetch(sameOrigin, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => undefined);
}

export function getOrCreateGuestId(): string {
  if (typeof window === "undefined") return "";
  const key = "fitfo.public_live_guest_id";
  try {
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const created = crypto.randomUUID();
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

/** ISO 8601 — first public launch call (story /live page countdown). */
export function getFirstPublicCallAt(): Date | null {
  const raw =
    process.env.NEXT_PUBLIC_JACOB_NUNO_FIRST_CALL_AT?.trim() ||
    "2026-07-02T20:00:00-04:00";
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatFirstCallSchedule(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

export type CountdownParts = {
  totalMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
};

export function getCountdownParts(target: Date, now = new Date()): CountdownParts {
  const totalMs = Math.max(0, target.getTime() - now.getTime());
  const totalSec = Math.floor(totalMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { totalMs, days, hours, minutes, seconds };
}
