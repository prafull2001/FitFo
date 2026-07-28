/**
 * Prefill daily check-in vitals from wearable / health-platform data.
 *
 * Apple Health is the live source today. Google Health Connect is reserved so
 * Android can plug in without changing call sites.
 *
 * Pure helpers stay free of react-native imports so vitest can exercise them.
 */

export type DailyCheckInHealthSource = "apple_health" | "google_health";

export interface DailyCheckInHealthPrefill {
  source: DailyCheckInHealthSource;
  steps: number | null;
  weightLbs: number | null;
  sleepHours: number | null;
}

export interface DailyCheckInVitalsDraft {
  weight: string;
  steps: string;
  sleepHours: string;
}

/** True when at least one vital can fill an empty form field. */
export function healthPrefillHasValues(
  prefill: DailyCheckInHealthPrefill | null | undefined,
): boolean {
  if (!prefill) return false;
  return (
    (prefill.steps != null && prefill.steps > 0) ||
    (prefill.weightLbs != null && prefill.weightLbs > 0) ||
    (prefill.sleepHours != null && prefill.sleepHours > 0)
  );
}

/**
 * Fill only blank vitals from health data — never overwrite a saved check-in
 * or something the athlete already typed.
 */
export function applyHealthPrefillToVitals(
  draft: DailyCheckInVitalsDraft,
  prefill: DailyCheckInHealthPrefill | null | undefined,
): DailyCheckInVitalsDraft {
  if (!prefill) return draft;
  const next = { ...draft };
  if (!next.weight.trim() && prefill.weightLbs != null && prefill.weightLbs > 0) {
    next.weight = String(prefill.weightLbs);
  }
  if (!next.steps.trim() && prefill.steps != null && prefill.steps > 0) {
    next.steps = String(Math.round(prefill.steps));
  }
  if (
    !next.sleepHours.trim() &&
    prefill.sleepHours != null &&
    prefill.sleepHours > 0
  ) {
    next.sleepHours = String(prefill.sleepHours);
  }
  return next;
}

export function healthPrefillSourceLabel(
  source: DailyCheckInHealthSource | null | undefined,
): string | null {
  if (source === "apple_health") return "Apple Health";
  if (source === "google_health") return "Health Connect";
  return null;
}

/**
 * Load today's Apple Health vitals when the athlete has already connected.
 * Does not prompt to connect — Settings / AppleHealthCard owns that.
 */
export async function fetchDailyCheckInHealthPrefill(): Promise<DailyCheckInHealthPrefill | null> {
  // Dynamic import keeps this module testable without loading react-native.
  const {
    ensureAppleHealthCheckInPermissions,
    fetchTodayHealthSummary,
    getAppleHealthStatus,
  } = await import("./appleHealthService");

  const status = await getAppleHealthStatus();
  if (status !== "connected") {
    return null;
  }
  await ensureAppleHealthCheckInPermissions();
  const summary = await fetchTodayHealthSummary();
  if (!summary) {
    return null;
  }
  const prefill: DailyCheckInHealthPrefill = {
    source: "apple_health",
    steps: summary.steps > 0 ? summary.steps : null,
    weightLbs: summary.weightLbs != null && summary.weightLbs > 0 ? summary.weightLbs : null,
    sleepHours:
      summary.sleepHours != null && summary.sleepHours > 0 ? summary.sleepHours : null,
  };
  return healthPrefillHasValues(prefill) ? prefill : null;
}
