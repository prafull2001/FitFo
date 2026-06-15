import type { MuscleGroup, WorkoutPlan } from "../types";

export const MUSCLE_GROUPS: readonly MuscleGroup[] = [
  "chest",
  "back",
  "shoulders",
  "arms",
  "legs",
] as const;

export const MUSCLE_GROUP_LABELS: Record<MuscleGroup, string> = {
  chest: "Chest",
  back: "Back",
  shoulders: "Shoulders",
  arms: "Arms",
  legs: "Legs",
};

const ALLOWED = new Set<MuscleGroup>(MUSCLE_GROUPS);

// Keyword patterns for client-side inference. Order matters only for readability;
// the matcher is additive (a workout can light up multiple groups). Keep this
// list conservative — false positives pollute the filter more than false
// negatives, because everything still shows up under "All".
const KEYWORD_TABLE: Array<{ group: MuscleGroup; patterns: RegExp[] }> = [
  {
    group: "chest",
    patterns: [
      /\bbench\s*press\b/,
      /\bchest\s*press\b/,
      /\bpec(?:toral)?\s*(?:fly|flye|deck)?\b/,
      /\b(?:cable|dumbbell|db|incline|decline|flat)?\s*fly(?:e|es)?\b/,
      /\bpush[-\s]?up\b/,
      /\bpushup\b/,
      /\bdip(?:s)?\b/,
      /\bchest\b/,
    ],
  },
  {
    group: "back",
    patterns: [
      /\brow(?:s|ing)?\b/,
      /\bpull[-\s]?up\b/,
      /\bpullup\b/,
      /\bchin[-\s]?up\b/,
      /\blat\s*(?:pull[-\s]?down|pulldown)?\b/,
      /\bdeadlift\b/,
      /\brdl\b/,
      /\bromanian\s*deadlift\b/,
      /\bshrug\b/,
      /\bpullover\b/,
      /\bback\s*extension\b/,
      /\bsuperman\b/,
    ],
  },
  {
    group: "shoulders",
    patterns: [
      /\boverhead\s*press\b/,
      /\b(?:military|shoulder|ohp|strict|push)\s*press\b/,
      /\blateral\s*raise\b/,
      /\bside\s*raise\b/,
      /\bfront\s*raise\b/,
      /\brear\s*delt\b/,
      /\bupright\s*row\b/,
      /\barnold\s*press\b/,
      /\bdelt(?:oid)?\b/,
      /\bshoulder\b/,
    ],
  },
  {
    group: "arms",
    patterns: [
      /\bbicep(?:s)?\s*curl(?:s)?\b/,
      /\bhammer\s*curl(?:s)?\b/,
      /\bpreacher\s*curl(?:s)?\b/,
      /\bconcentration\s*curl(?:s)?\b/,
      /\bincline\s*curl(?:s)?\b/,
      /\bspider\s*curl(?:s)?\b/,
      /\breverse\s*curl(?:s)?\b/,
      /\b(?:barbell|bb|dumbbell|db|cable|ez[-\s]?bar)\s*curl(?:s)?\b/,
      /\bbicep(?:s)?\b/,
      /\btricep(?:s)?\b/,
      /\bskull\s*crusher\b/,
      /\bkickback(?:s)?\b/,
      /\btricep\s*extension\b/,
      /\bpushdown\b/,
      /\bpush[-\s]?down\b/,
      /\bclose[-\s]?grip\s*(?:bench|press)\b/,
      /\bdip(?:s)?\b/,
    ],
  },
  {
    group: "legs",
    patterns: [
      /\bsquat(?:s)?\b/,
      /\blunge(?:s)?\b/,
      /\bleg\s*press\b/,
      /\bleg\s*extensions?\b/,
      /\bleg\s*curl(?:s)?\b/,
      /\bham(?:string)?\s*curl(?:s)?\b/,
      /\bnordic\s*curl(?:s)?\b/,
      /\bhip\s*(?:adduction|abduction)\b/,
      /\badductor(?:s)?\b/,
      /\babductor(?:s)?\b/,
      /\bhip\s*thrust\b/,
      /\bglute\s*bridge\b/,
      /\bcalf\s*raises?\b/,
      /\bstep[-\s]?up\b/,
      /\bbulgarian\s*split\s*squat\b/,
      /\bsplit\s*squat\b/,
      /\bgoblet\s*squat\b/,
      /\bwall\s*sit\b/,
      /\bdeadlift\b/,
      /\bquad(?:ricep)?s?\b/,
      /\bglute(?:s)?\b/,
      /\bhamstring(?:s)?\b/,
    ],
  },
];

function collectPlanText(plan: WorkoutPlan): string {
  const parts: string[] = [];
  if (plan.title) {
    parts.push(plan.title);
  }
  for (const block of plan.blocks || []) {
    if (block?.name) {
      parts.push(block.name);
    }
    for (const exercise of block?.exercises || []) {
      if (exercise?.name) {
        parts.push(exercise.name);
      }
      if (exercise?.notes) {
        parts.push(exercise.notes);
      }
    }
  }
  return parts.join(" | ").toLowerCase();
}

export function inferMuscleGroups(plan: WorkoutPlan): MuscleGroup[] {
  const text = collectPlanText(plan);
  if (!text) {
    return [];
  }
  const matched = new Set<MuscleGroup>();
  for (const { group, patterns } of KEYWORD_TABLE) {
    for (const pattern of patterns) {
      if (pattern.test(text)) {
        matched.add(group);
        break;
      }
    }
  }
  return MUSCLE_GROUPS.filter((group) => matched.has(group));
}

export function getInferredMuscleGroupsForPlan(
  plan: WorkoutPlan | null | undefined,
): MuscleGroup[] {
  if (!plan) {
    return [];
  }
  return inferMuscleGroups(plan);
}

function normalizeStoredMuscleGroups(
  plan: WorkoutPlan,
): MuscleGroup[] {
  return (plan.muscle_groups || []).filter((value): value is MuscleGroup =>
    ALLOWED.has(value as MuscleGroup),
  );
}

// Display groups = exercise inference plus any manual additions saved on the plan.
export function getMuscleGroupsForPlan(
  plan: WorkoutPlan | null | undefined,
): MuscleGroup[] {
  if (!plan) {
    return [];
  }
  const inferred = inferMuscleGroups(plan);
  const stored = normalizeStoredMuscleGroups(plan);
  const combined = new Set<MuscleGroup>([...inferred, ...stored]);
  return MUSCLE_GROUPS.filter((group) => combined.has(group));
}

export function getManualMuscleGroupsForPlan(
  plan: WorkoutPlan | null | undefined,
): MuscleGroup[] {
  if (!plan) {
    return [];
  }
  const inferred = inferMuscleGroups(plan);
  return normalizeStoredMuscleGroups(plan).filter(
    (group) => !inferred.includes(group),
  );
}

export function getAddableMuscleGroups(
  displayed: readonly MuscleGroup[],
): MuscleGroup[] {
  const shown = new Set(displayed);
  return MUSCLE_GROUPS.filter((group) => !shown.has(group));
}
