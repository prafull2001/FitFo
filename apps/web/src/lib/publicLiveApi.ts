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
};

export type PublicLiveSlugStatus = {
  status: "live" | "none" | string;
  session: PublicLiveSession | null;
  coach_name?: string | null;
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
  const res = await fetch(
    `${COACHING_API_BASE}/public/live/${encodeURIComponent(slug)}`,
    { cache: "no-store" },
  );
  if (!res.ok) {
    throw new Error(`Could not load live status (${res.status})`);
  }
  return res.json() as Promise<PublicLiveSlugStatus>;
}

export async function guestJoinPublicLive(
  sessionId: string,
  guestId: string,
): Promise<PublicLiveGuestJoin> {
  const res = await fetch(
    `${COACHING_API_BASE}/public/live-sessions/${encodeURIComponent(sessionId)}/guest-join`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ guest_id: guestId }),
    },
  );
  const payload = (await res.json().catch(() => ({}))) as {
    error?: string;
  } & Partial<PublicLiveGuestJoin>;
  if (!res.ok) {
    throw new Error(payload.error || `Could not join live (${res.status})`);
  }
  return payload as PublicLiveGuestJoin;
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
