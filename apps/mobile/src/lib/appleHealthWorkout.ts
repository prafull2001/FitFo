/**
 * Pure helpers for Apple Health sync: calorie estimation, date windows, and
 * the plain summary shapes the rest of the app consumes. No react-native or
 * HealthKit imports so vitest can exercise the math and date handling.
 */

/** Read-side rollup of today's Apple Health activity. */
export interface AppleHealthDailySummary {
  steps: number;
  activeCaloriesKcal: number;
  distanceMeters: number;
  /** Average bpm across today's samples; null when there is no data yet. */
  averageHeartRateBpm: number | null;
  /** Most recent body mass sample, converted to lb when present. */
  weightLbs: number | null;
  /** Asleep hours from last night's sleep analysis samples. */
  sleepHours: number | null;
}

/** HealthKit sleep analysis values that count as time asleep (not in-bed/awake). */
export const APPLE_HEALTH_ASLEEP_VALUES = new Set([1, 3, 4, 5]);

const KG_PER_LB = 1 / 2.2046226218;

/** Convert a HealthKit body-mass quantity (kg) to pounds for FitFo check-ins. */
export function kgToLbs(kg: number): number {
  return kg / KG_PER_LB;
}

/**
 * Sum asleep intervals from HealthKit sleep analysis samples.
 * Ignores in-bed / awake segments so the check-in gets actual sleep hours.
 */
export function sleepHoursFromAnalysisSamples(
  samples: ReadonlyArray<{ value: number; startDate: Date | string; endDate: Date | string }>,
): number | null {
  let asleepMs = 0;
  for (const sample of samples) {
    if (!APPLE_HEALTH_ASLEEP_VALUES.has(sample.value)) {
      continue;
    }
    const start = new Date(sample.startDate).getTime();
    const end = new Date(sample.endDate).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      continue;
    }
    asleepMs += end - start;
  }
  if (asleepMs <= 0) {
    return null;
  }
  // One decimal place matches the check-in placeholder ("7.5").
  return Math.round((asleepMs / 3_600_000) * 10) / 10;
}

/** A workout read back from Apple Health (any app, not just Fitfo). */
export interface AppleHealthWorkoutSummary {
  id: string;
  activityName: string;
  startIso: string;
  endIso: string;
  durationMinutes: number;
  activeCaloriesKcal: number | null;
  distanceMeters: number | null;
  /** App that recorded the workout ("Fitfo", "Apple Watch", …). */
  sourceName: string | null;
}

/** What Fitfo hands the service when a strength session finishes. */
export interface CompletedWorkoutHealthInput {
  title: string | null;
  startedAtMs: number;
  endedAtMs: number;
  /** Seconds actually training (pauses excluded); drives the calorie estimate. */
  activeDurationSeconds: number;
  /** Athlete bodyweight from their fitness profile, when known. */
  bodyWeightLbs?: number | null;
  /** Precomputed active calories; overrides the MET estimate when set. */
  activeCaloriesKcal?: number | null;
}

/** Moderate free-weight training (Compendium of Physical Activities 02054). */
const STRENGTH_TRAINING_MET = 5.0;
/** Used when the athlete has no plausible bodyweight on file. */
const FALLBACK_BODY_WEIGHT_LBS = 170;
const LBS_PER_KG = 2.2046226218;
/** Caps estimates when the timer was left running (e.g. overnight). */
const MAX_ESTIMATED_DURATION_SEC = 6 * 60 * 60;

/**
 * MET-based active-calorie estimate for a strength session:
 * kcal = MET x bodyweight(kg) x hours. Returns null when the duration is
 * unusable so callers can omit energy instead of writing a bogus 0.
 */
export function estimateStrengthWorkoutCaloriesKcal(
  activeDurationSeconds: number,
  bodyWeightLbs?: number | null,
): number | null {
  if (!Number.isFinite(activeDurationSeconds) || activeDurationSeconds <= 0) {
    return null;
  }
  const plausibleWeightLbs =
    bodyWeightLbs != null && bodyWeightLbs >= 60 && bodyWeightLbs <= 700
      ? bodyWeightLbs
      : FALLBACK_BODY_WEIGHT_LBS;
  const weightKg = plausibleWeightLbs / LBS_PER_KG;
  const hours =
    Math.min(activeDurationSeconds, MAX_ESTIMATED_DURATION_SEC) / 3600;
  return Math.max(1, Math.round(STRENGTH_TRAINING_MET * weightKg * hours));
}

/** Start of the local calendar day containing `reference` (device timezone). */
export function startOfLocalDay(reference: Date = new Date()): Date {
  const start = new Date(reference);
  start.setHours(0, 0, 0, 0);
  return start;
}

/** `days` before `reference`, preserving the local time of day. */
export function daysAgo(days: number, reference: Date = new Date()): Date {
  const past = new Date(reference);
  past.setDate(past.getDate() - days);
  return past;
}

/**
 * HealthKit rejects workouts whose end is not after their start, so clamp the
 * end to at least one second past the start (guards clock changes mid-session).
 */
export function clampWorkoutEndMs(startedAtMs: number, endedAtMs: number): number {
  return Math.max(endedAtMs, startedAtMs + 1000);
}

/**
 * Labels for the HKWorkoutActivityType raw values Fitfo users are likely to
 * see. Raw values are Apple constants, stable across OS releases.
 */
const WORKOUT_ACTIVITY_NAMES: Record<number, string> = {
  11: "Cross Training",
  13: "Cycling",
  16: "Elliptical",
  20: "Functional Strength Training",
  24: "Hiking",
  35: "Rowing",
  37: "Running",
  44: "Stair Climbing",
  46: "Swimming",
  52: "Walking",
  57: "Yoga",
  59: "Core Training",
  63: "HIIT",
  66: "Pilates",
  73: "Mixed Cardio",
  50: "Strength Training",
  3000: "Workout",
};

export function describeWorkoutActivityType(rawValue: number): string {
  return WORKOUT_ACTIVITY_NAMES[rawValue] ?? "Workout";
}
