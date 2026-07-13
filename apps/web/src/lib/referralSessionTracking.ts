/**
 * Referral funnel telemetry: session id, device/geo hints, dwell time, form steps.
 */

const SESSION_KEY = "fitfo.referral_session_id";
const LAND_KEY = "fitfo.referral_land_at";

function randomId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `rs_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getReferralSessionId(): string {
  if (typeof window === "undefined") return "";
  try {
    const existing = window.sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const id = randomId();
    window.sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return randomId();
  }
}

export function detectDeviceType(): string {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent || "";
  if (/iPad|tablet|Android(?!.*Mobile)/i.test(ua)) return "tablet";
  if (/Mobi|Android|iPhone/i.test(ua)) return "mobile";
  return "desktop";
}

export function detectGeoHints(): {
  country_code?: string;
  region?: string;
  timezone?: string;
} {
  if (typeof window === "undefined") return {};
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const locale = navigator.language || "";
  const country = locale.includes("-") ? locale.split("-").pop()?.toUpperCase() : undefined;
  let region: string | undefined;
  if (timezone?.includes("/")) {
    region = timezone.split("/").pop()?.replace(/_/g, " ");
  }
  return {
    timezone: timezone || undefined,
    country_code: country,
    region,
  };
}

function postJson(path: string, body: Record<string, unknown>): void {
  void fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => undefined);
}

export function recordReferralEvent(input: {
  code: string;
  event_type: string;
  step?: string;
  duration_seconds?: number;
}): void {
  if (typeof window === "undefined") return;
  const code = input.code.trim().toUpperCase();
  if (!code) return;
  const geo = detectGeoHints();
  postJson("/api/coaching/gateway/referrals/events", {
    code,
    session_id: getReferralSessionId(),
    event_type: input.event_type,
    step: input.step,
    duration_seconds: input.duration_seconds,
    device_type: detectDeviceType(),
    country_code: geo.country_code,
    region: geo.region,
    timezone: geo.timezone,
  });
}

export function recordReferralClickRich(code: string, coachHandle?: string): void {
  if (typeof window === "undefined") return;
  const normalized = code.trim().toUpperCase();
  if (!normalized) return;
  const geo = detectGeoHints();
  try {
    window.sessionStorage.setItem(LAND_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
  postJson("/api/coaching/gateway/referrals/click", {
    code: normalized,
    coach_handle: coachHandle,
    referrer: document.referrer || undefined,
    session_id: getReferralSessionId(),
    device_type: detectDeviceType(),
    country_code: geo.country_code,
    region: geo.region,
    timezone: geo.timezone,
  });
}

export function startReferralDwellTracking(code: string): () => void {
  if (typeof window === "undefined") return () => undefined;
  const normalized = code.trim().toUpperCase();
  const startedAt = Date.now();

  const flush = () => {
    const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    recordReferralEvent({
      code: normalized,
      event_type: "dwell",
      step: "storefront_land",
      duration_seconds: seconds,
    });
  };

  const onHide = () => {
    if (document.visibilityState === "hidden") flush();
  };

  window.addEventListener("pagehide", flush);
  window.addEventListener("visibilitychange", onHide);
  return () => {
    window.removeEventListener("pagehide", flush);
    window.removeEventListener("visibilitychange", onHide);
  };
}

export function trackReferralFormStep(code: string | null | undefined, step: string): void {
  const normalized = (code || "").trim().toUpperCase();
  if (!normalized) return;
  recordReferralEvent({
    code: normalized,
    event_type: "form_step",
    step,
  });
}
