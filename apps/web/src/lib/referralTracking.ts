/**
 * Persist ?ref= codes from coaching storefront URLs so checkout can attribute
 * conversions even if the buyer navigates away before paying.
 */

const STORAGE_KEY = "fitfo.coaching_referral_code";

export function normalizeReferralCode(raw: string | null | undefined): string | null {
  const trimmed = (raw || "").trim().toUpperCase();
  if (!trimmed || !/^[A-Z0-9]{4,24}$/.test(trimmed)) return null;
  return trimmed;
}

export function saveReferralCode(code: string | null | undefined): void {
  const normalized = normalizeReferralCode(code);
  if (typeof window === "undefined") return;
  try {
    if (normalized) {
      window.localStorage.setItem(STORAGE_KEY, normalized);
    } else {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    /* ignore */
  }
}

export function readReferralCode(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return normalizeReferralCode(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function captureReferralFromSearch(search: string): string | null {
  const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const code = normalizeReferralCode(params.get("ref"));
  if (code) {
    saveReferralCode(code);
    recordReferralClick(code);
  }
  return code;
}

/** Fire-and-forget click attribution when a buyer lands with ?ref=. */
export function recordReferralClick(code: string): void {
  if (typeof window === "undefined") return;
  const segments = window.location.pathname.split("/").filter(Boolean);
  const coachHandle = segments[0] || undefined;
  void fetch("/api/coaching/gateway/referrals/click", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      code,
      coach_handle: coachHandle,
      referrer: document.referrer || undefined,
    }),
  }).catch(() => undefined);
}
