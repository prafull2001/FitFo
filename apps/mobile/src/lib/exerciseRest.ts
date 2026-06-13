import { matchCatalogExercise } from "./exerciseSubstitutions";

/** Compound lifts (squat, press, row, etc.) — full recovery between sets. */
export const COMPOUND_REST_SEC = 180;

/** Isolation / accessory work. */
export const ISOLATION_REST_SEC = 90;

/** Timed cardio intervals. */
export const CARDIO_REST_SEC = 60;

const CARDIO_KEYWORDS = [
  "cardio",
  "running",
  "treadmill",
  "bike",
  "cycling",
  "rowing",
  "rower",
  "elliptical",
  "stair",
  "skipping",
  "sprint",
  "jogging",
  "hiit",
  "interval",
  "conditioning",
];

const COMPOUND_NAME_PATTERNS: RegExp[] = [
  /\bsquat\b/,
  /\bdeadlift\b/,
  /\bbench\b/,
  /\bpress\b/,
  /\brow\b/,
  /\bpull[\s-]?up\b/,
  /\bchin[\s-]?up\b/,
  /\blunge\b/,
  /\bdip\b/,
  /\bhip thrust\b/,
  /\bthrust\b/,
  /\bclean\b/,
  /\bsnatch\b/,
  /\bthruster\b/,
];

const ISOLATION_NAME_PATTERNS: RegExp[] = [
  /\bcurl\b/,
  /\bfly\b/,
  /\bflye\b/,
  /\braise\b/,
  /\bextension\b/,
  /\bkickback\b/,
  /\bpushdown\b/,
  /\bcrunch\b/,
  /\bplank\b/,
  /\bpullover\b/,
  /\bshrug\b/,
];

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isCardioExerciseName(name: string): boolean {
  const norm = normalizeName(name);
  return CARDIO_KEYWORDS.some((kw) => norm.includes(kw));
}

function inferMovementFromName(name: string): "compound" | "isolation" | "cardio" {
  if (isCardioExerciseName(name)) {
    return "cardio";
  }

  const lower = normalizeName(name);
  if (COMPOUND_NAME_PATTERNS.some((pattern) => pattern.test(lower))) {
    return "compound";
  }
  if (ISOLATION_NAME_PATTERNS.some((pattern) => pattern.test(lower))) {
    return "isolation";
  }
  return "isolation";
}

export function restSecondsForMovement(
  movement: "compound" | "isolation" | "cardio",
): number {
  switch (movement) {
    case "compound":
      return COMPOUND_REST_SEC;
    case "cardio":
      return CARDIO_REST_SEC;
    default:
      return ISOLATION_REST_SEC;
  }
}

/**
 * Suggest rest between sets from exercise name (catalog match, then keywords).
 * Explicit `rest_sec` on a plan should always win over this helper.
 */
export function suggestRestSecondsForExercise(exerciseName: string): number {
  const trimmed = exerciseName.trim();
  if (!trimmed) {
    return ISOLATION_REST_SEC;
  }

  const catalogMatch = matchCatalogExercise(trimmed);
  if (catalogMatch) {
    if (catalogMatch.coarseGroup === "cardio") {
      return CARDIO_REST_SEC;
    }
    return restSecondsForMovement(catalogMatch.movement);
  }

  return restSecondsForMovement(inferMovementFromName(trimmed));
}
