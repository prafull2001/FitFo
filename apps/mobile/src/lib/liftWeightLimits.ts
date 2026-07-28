import { kgToLbs, type WeightUnit } from "./measurementUnits";
import { normalizeExerciseKeyForLiftHistory } from "./fitfo";

/** Allow logged weights up to 2% above the all-time world record for the lift. */
export const LIFT_WORLD_RECORD_BUFFER = 1.02;

/** All-time world records in kilograms (single-rep / competition max). */
const WORLD_RECORD_KG: ReadonlyArray<{
  match: (key: string) => boolean;
  kg: number;
}> = [
  { match: (k) => k.includes("front") && k.includes("squat"), kg: 525 },
  { match: (k) => k.includes("hack") && k.includes("squat"), kg: 490 },
  { match: (k) => k.includes("goblet") && k.includes("squat"), kg: 200 },
  {
    match: (k) =>
      k.includes("squat") &&
      !k.includes("split") &&
      !k.includes("bulgarian") &&
      !k.includes("jump") &&
      !k.includes("sissy"),
    kg: 595,
  },
  { match: (k) => k.includes("split") && k.includes("squat"), kg: 180 },
  { match: (k) => k.includes("bulgarian"), kg: 160 },
  { match: (k) => k.includes("incline") && k.includes("bench"), kg: 330 },
  { match: (k) => k.includes("bench"), kg: 355 },
  { match: (k) => k.includes("sumo") && k.includes("deadlift"), kg: 501 },
  { match: (k) => k.includes("romanian") || k.includes("rdl"), kg: 460 },
  { match: (k) => k.includes("deadlift"), kg: 501 },
  {
    match: (k) =>
      (k.includes("overhead") || k.includes("military") || k.includes("ohp")) &&
      k.includes("press"),
    kg: 212.5,
  },
  { match: (k) => k.includes("push press") || k.includes("log press"), kg: 228 },
  { match: (k) => k.includes("leg press"), kg: 1140 },
  { match: (k) => k.includes("hip thrust") || k.includes("glute bridge"), kg: 365 },
  { match: (k) => k.includes("curl") || k.includes("bicep"), kg: 225 },
  {
    match: (k) =>
      k.includes("tricep") ||
      k.includes("skull crusher") ||
      k.includes("pushdown") ||
      k.includes("kickback"),
    kg: 200,
  },
  { match: (k) => k.includes("lateral raise") || k.includes("front raise"), kg: 100 },
  // Calf before raise/chin rules — and never match the "chin" inside "machine".
  { match: (k) => k.includes("calf"), kg: 500 },
  {
    match: (k) =>
      k.includes("pull-up") ||
      k.includes("pullup") ||
      k.includes("chin-up") ||
      k.includes("chinup") ||
      k.includes("chin up") ||
      /(^|[^a-z])chin([^a-z]|$)/.test(k),
    kg: 104,
  },
  { match: (k) => k.includes("dip") && !k.includes("hip"), kg: 120 },
  { match: (k) => k.includes("row") || k.includes("pendlay"), kg: 250 },
  { match: (k) => k.includes("pulldown") || k.includes("pull down"), kg: 200 },
  { match: (k) => k.includes("leg extension") || k.includes("leg curl"), kg: 300 },
  { match: (k) => k.includes("shrug"), kg: 400 },
  { match: (k) => k.includes("lunge"), kg: 200 },
];

const DEFAULT_WORLD_RECORD_KG = {
  barbell: 501,
  dumbbell: 165,
  kettlebell: 48,
  machine: 1140,
  cable: 200,
  smith: 595,
  bodyweight: 120,
  isolation: 225,
  unknown: 501,
} as const;

function equipmentKind(key: string): keyof typeof DEFAULT_WORLD_RECORD_KG {
  if (key.includes("dumbbell") || /\bdb\b/.test(key)) {
    return "dumbbell";
  }
  if (key.includes("kettlebell") || /\bkb\b/.test(key)) {
    return "kettlebell";
  }
  if (key.includes("cable")) {
    return "cable";
  }
  if (key.includes("machine") || key.includes("smith")) {
    return key.includes("smith") ? "smith" : "machine";
  }
  if (
    key.includes("barbell") ||
    key.includes("squat") ||
    key.includes("bench") ||
    key.includes("deadlift") ||
    key.includes("press")
  ) {
    return "barbell";
  }
  if (
    key.includes("pull-up") ||
    key.includes("pullup") ||
    key.includes("chin") ||
    key.includes("dip") ||
    key.includes("push-up") ||
    key.includes("pushup")
  ) {
    return "bodyweight";
  }
  if (
    key.includes("curl") ||
    key.includes("raise") ||
    key.includes("extension") ||
    key.includes("fly") ||
    key.includes("kickback")
  ) {
    return "isolation";
  }
  return "unknown";
}

export function getWorldRecordWeightLbs(exerciseName: string): number {
  const key = normalizeExerciseKeyForLiftHistory(exerciseName);
  if (!key) {
    return kgToLbs(DEFAULT_WORLD_RECORD_KG.unknown);
  }

  for (const rule of WORLD_RECORD_KG) {
    if (rule.match(key)) {
      return kgToLbs(rule.kg);
    }
  }

  return kgToLbs(DEFAULT_WORLD_RECORD_KG[equipmentKind(key)]);
}

export function getMaxAllowedLiftWeightLbs(exerciseName: string): number {
  const worldRecordLbs = getWorldRecordWeightLbs(exerciseName);
  return Math.round(worldRecordLbs * LIFT_WORLD_RECORD_BUFFER * 100) / 100;
}

export function parseLiftWeightToLbs(
  raw: string | number | null | undefined,
  unit: WeightUnit = "lb",
): number | null {
  if (raw == null) {
    return null;
  }
  const parsed =
    typeof raw === "number"
      ? raw
      : Number.parseFloat(String(raw).trim().replace(/,/g, "."));
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  return unit === "kg" ? kgToLbs(parsed) : parsed;
}

export function formatMaxLiftWeight(
  maxLbs: number,
  unit: WeightUnit = "lb",
): string {
  if (unit === "kg") {
    const kg = maxLbs / 2.2046226218;
    const rounded = Math.round(kg * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} kg`;
  }
  const rounded = Math.round(maxLbs * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} lb`;
}

export function validateLiftWeightLbs(
  exerciseName: string,
  weightLbs: number,
): { ok: true } | { ok: false; maxLbs: number; message: string } {
  const maxLbs = getMaxAllowedLiftWeightLbs(exerciseName);
  if (weightLbs <= maxLbs) {
    return { ok: true };
  }
  return {
    ok: false,
    maxLbs,
    message: `Weight looks too high for ${exerciseName.trim() || "this lift"}. Max is ${formatMaxLiftWeight(maxLbs)} (world record + 2%).`,
  };
}

export function validateLoggedLiftWeight(
  exerciseName: string,
  rawWeight: string | number | null | undefined,
  unit: WeightUnit = "lb",
): { ok: true; weightLbs: number } | { ok: false; maxLbs: number; message: string } {
  const weightLbs = parseLiftWeightToLbs(rawWeight, unit);
  if (weightLbs == null) {
    return { ok: true, weightLbs: 0 };
  }
  const result = validateLiftWeightLbs(exerciseName, weightLbs);
  if (!result.ok) {
    return result;
  }
  return { ok: true, weightLbs };
}
