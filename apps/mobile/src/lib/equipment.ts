import { matchCatalogExercise } from "./exerciseSubstitutions";
import type { WorkoutPlan } from "../types";

/** Canonical tokens — keep in sync with apps/api/app/data/exercise_catalog.py */
export type EquipmentToken =
  | "barbell"
  | "dumbbell"
  | "kettlebell"
  | "cable"
  | "machine"
  | "smith machine"
  | "ez bar"
  | "bench"
  | "pull-up bar"
  | "dip station"
  | "resistance band"
  | "bodyweight";

export const KNOWN_EQUIPMENT: readonly EquipmentToken[] = [
  "barbell",
  "dumbbell",
  "kettlebell",
  "cable",
  "machine",
  "smith machine",
  "ez bar",
  "bench",
  "pull-up bar",
  "dip station",
  "resistance band",
  "bodyweight",
] as const;

export const EQUIPMENT_LABELS: Record<EquipmentToken, string> = {
  barbell: "Barbell",
  dumbbell: "Dumbbells",
  kettlebell: "Kettlebell",
  cable: "Cables",
  machine: "Machines",
  "smith machine": "Smith machine",
  "ez bar": "EZ bar",
  bench: "Bench",
  "pull-up bar": "Pull-up bar",
  "dip station": "Dip station",
  "resistance band": "Bands",
  bodyweight: "Bodyweight",
};

export type EquipmentPresetId =
  | "full_gym"
  | "machines_gym"
  | "home_dumbbells"
  | "bodyweight";

export const EQUIPMENT_CATEGORIES: ReadonlyArray<{
  label: string;
  equipment: readonly EquipmentToken[];
}> = [
  {
    label: "Free weights",
    equipment: ["barbell", "dumbbell", "kettlebell", "ez bar"],
  },
  {
    label: "Machines & cables",
    equipment: ["machine", "cable", "smith machine"],
  },
  {
    label: "Benches & bars",
    equipment: ["bench", "pull-up bar", "dip station"],
  },
  {
    label: "Bodyweight",
    equipment: ["bodyweight"],
  },
  {
    label: "Bands",
    equipment: ["resistance band"],
  },
];

export const EQUIPMENT_PRESETS: ReadonlyArray<{
  description: string;
  equipment: EquipmentToken[];
  id: EquipmentPresetId;
  label: string;
}> = [
  {
    id: "full_gym",
    label: "Full gym",
    description: "Barbells, machines, cables, and more",
    equipment: [...KNOWN_EQUIPMENT],
  },
  {
    id: "machines_gym",
    label: "Machines & cables",
    description: "Chest press, leg press, pulldowns, and selectorized equipment",
    equipment: ["machine", "cable"],
  },
  {
    id: "home_dumbbells",
    label: "Dumbbells at home",
    description: "Dumbbells, bench, bands, and bodyweight",
    equipment: ["dumbbell", "bench", "resistance band", "bodyweight"],
  },
  {
    id: "bodyweight",
    label: "Bodyweight only",
    description: "Calisthenics, pull-up bar, dip station",
    equipment: ["bodyweight", "pull-up bar", "dip station"],
  },
];

export const DEFAULT_AVAILABLE_EQUIPMENT: EquipmentToken[] = [...KNOWN_EQUIPMENT];

const EQUIPMENT_ALIASES: Record<string, EquipmentToken> = {
  band: "resistance band",
  bands: "resistance band",
  bb: "barbell",
  barbells: "barbell",
  benches: "bench",
  cables: "cable",
  calisthenics: "bodyweight",
  db: "dumbbell",
  dbs: "dumbbell",
  dumbbells: "dumbbell",
  "dip bars": "dip station",
  "free weights": "dumbbell",
  kb: "kettlebell",
  kettlebells: "kettlebell",
  machines: "machine",
  "no equipment": "bodyweight",
  none: "bodyweight",
  smith: "smith machine",
  "body weight": "bodyweight",
  "cardio equipment": "machine",
};

export function normalizeEquipmentToken(value: string): EquipmentToken | null {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) {
    return null;
  }
  const alias = EQUIPMENT_ALIASES[cleaned];
  if (alias) {
    return alias;
  }
  return (KNOWN_EQUIPMENT as readonly string[]).includes(cleaned)
    ? (cleaned as EquipmentToken)
    : null;
}

export function normalizeEquipmentList(values: readonly string[] | null | undefined): EquipmentToken[] {
  const seen = new Set<EquipmentToken>();
  for (const value of values ?? []) {
    const token = normalizeEquipmentToken(value);
    if (token) {
      seen.add(token);
    }
  }
  return [...seen];
}

export function formatEquipmentSummary(equipment: readonly string[]): string {
  const normalized = normalizeEquipmentList(equipment);
  if (normalized.length === 0) {
    return "Not set";
  }
  if (normalized.length >= KNOWN_EQUIPMENT.length) {
    return "Full gym";
  }
  const preset = EQUIPMENT_PRESETS.find(
    (option) =>
      option.equipment.length === normalized.length &&
      option.equipment.every((token) => normalized.includes(token)),
  );
  if (preset) {
    return preset.label;
  }
  return normalized.map((token) => EQUIPMENT_LABELS[token]).join(", ");
}

export function exerciseFitsAvailableEquipment(
  required: readonly string[],
  available: readonly string[],
): boolean {
  const availableSet = new Set(normalizeEquipmentList(available));
  const requiredTokens = normalizeEquipmentList(required);
  if (requiredTokens.length === 0) {
    return true;
  }
  return requiredTokens.every(
    (token) => token === "bodyweight" || availableSet.has(token),
  );
}

function planTagMatchesAvailable(tag: string, available: Set<EquipmentToken>): boolean {
  const token = normalizeEquipmentToken(tag);
  if (!token) {
    return true;
  }
  if (available.has(token)) {
    return true;
  }
  if (token === "machine" && available.has("machine")) {
    return true;
  }
  if (token === "dumbbell" && (available.has("dumbbell") || available.has("barbell"))) {
    return true;
  }
  return false;
}

export function workoutPlanMatchesEquipment(
  plan: Pick<WorkoutPlan, "blocks" | "equipment"> | null | undefined,
  available: readonly string[],
): boolean {
  if (!plan) {
    return true;
  }
  const availableSet = new Set(normalizeEquipmentList(available));
  if (availableSet.size === 0) {
    return true;
  }

  const planTags = normalizeEquipmentList(plan.equipment);
  if (planTags.length > 0) {
    return planTags.every((tag) => planTagMatchesAvailable(tag, availableSet));
  }

  const exercises =
    plan.blocks?.flatMap((block) => block.exercises.map((exercise) => exercise.name)) ??
    [];
  return exercises.every((name) => {
    const entry = matchCatalogExercise(name);
    if (!entry) {
      return true;
    }
    return exerciseFitsAvailableEquipment(entry.equipment, available);
  });
}

export function resolveActivePreset(
  equipment: readonly string[],
): EquipmentPresetId | null {
  const normalized = normalizeEquipmentList(equipment);
  return (
    EQUIPMENT_PRESETS.find(
      (preset) =>
        preset.equipment.length === normalized.length &&
        preset.equipment.every((token) => normalized.includes(token)),
    )?.id ?? null
  );
}
