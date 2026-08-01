/**
 * Recovery Map fatigue model.
 *
 * Fatigue is earned by logged set data, not by exercise presence. Empty sets
 * contribute nothing. Each meaningful set creates raw fatigue from volume,
 * RIR, rest, hard-set bonuses, and weighted muscle attribution. Raw fatigue
 * decays continuously over time, then maps to a 0-100 fatigue score.
 */

import type {
  ActiveExercisePreview,
  ActiveSetPreview,
  CompletedWorkoutRecord,
  MuscleGroup,
  WorkoutPlan,
} from "../types";

export type RecoveryMuscle =
  | "chest"
  | "back"
  | "shoulders"
  | "biceps"
  | "triceps"
  | "forearms"
  | "abs"
  | "quads"
  | "adductors"
  | "hamstrings"
  | "glutes"
  | "calves";

export const RECOVERY_MUSCLES: readonly RecoveryMuscle[] = [
  "chest",
  "back",
  "shoulders",
  "biceps",
  "triceps",
  "forearms",
  "abs",
  "quads",
  "adductors",
  "hamstrings",
  "glutes",
  "calves",
] as const;

export const RECOVERY_MUSCLE_LABELS: Record<RecoveryMuscle, string> = {
  chest: "Chest",
  back: "Back",
  shoulders: "Shoulders",
  biceps: "Biceps",
  triceps: "Triceps",
  forearms: "Forearms",
  abs: "Abs",
  quads: "Quads",
  adductors: "Adductors",
  hamstrings: "Hamstrings",
  glutes: "Glutes",
  calves: "Calves",
};

export const RECOVERY_MUSCLE_TO_BODY_SLUGS: Record<RecoveryMuscle, string[]> = {
  chest: ["chest"],
  back: ["upper-back", "lower-back", "trapezius"],
  shoulders: ["deltoids"],
  biceps: ["biceps"],
  triceps: ["triceps"],
  forearms: ["forearm"],
  abs: ["abs", "obliques"],
  quads: ["quadriceps"],
  adductors: ["adductors"],
  hamstrings: ["hamstring"],
  glutes: ["gluteal", "abductors"],
  calves: ["calves"],
};

export type RecoveryStage =
  | "ready"
  | "trainable"
  | "recovering"
  | "highlyFatigued";

export type RecoverySorenessLevel = 1 | 2 | 3 | 4 | 5;

export const RECOVERY_SORENESS_LEVELS: readonly RecoverySorenessLevel[] = [
  1,
  2,
  3,
  4,
  5,
] as const;

export function recoveryStageForSoreness(
  soreness: RecoverySorenessLevel,
): RecoveryStage {
  if (soreness === 1) return "ready";
  if (soreness === 2) return "trainable";
  if (soreness < 5) return "recovering";
  return "highlyFatigued";
}

export function sorenessLevelForRecoveryStage(
  stage: RecoveryStage,
): RecoverySorenessLevel {
  switch (stage) {
    case "ready":
      return 1;
    case "trainable":
      return 2;
    case "recovering":
      return 3;
    case "highlyFatigued":
      return 5;
  }
}

export function representativeFatigueForSoreness(
  soreness: RecoverySorenessLevel,
): number {
  return [0, 37, 55, 75, 90][soreness - 1] ?? 0;
}

export interface RecoveryStageMeta {
  label: string;
  color: string;
  body: string;
}

export const RECOVERY_STAGE_META: Record<RecoveryStage, RecoveryStageMeta> = {
  ready: {
    label: "Ready To Train",
    color: "#22C55E",
    body: "Ready to train.",
  },
  trainable: {
    label: "Trainable",
    color: "#22C55E",
    body: "Trainable, but not fully recovered.",
  },
  recovering: {
    label: "Recovering",
    color: "#F97316",
    body: "Recovery demand is still meaningful.",
  },
  highlyFatigued: {
    label: "Highly Fatigued",
    color: "#DC2626",
    body: "Give this muscle more recovery.",
  },
};

/** Most-recovered → least-recovered. Used to render manual status pickers. */
export const RECOVERY_STAGE_ORDER: readonly RecoveryStage[] = [
  "ready",
  "trainable",
  "recovering",
  "highlyFatigued",
] as const;

/** 1 = fresh, 5 = extremely sore. Maps onto recovery stages for overrides. */
export const SORENESS_LEVELS = [1, 2, 3, 4, 5] as const;
export type SorenessLevel = (typeof SORENESS_LEVELS)[number];

export interface SorenessLevelMeta {
  label: string;
  shortLabel: string;
  stage: RecoveryStage;
  color: string;
}

export const SORENESS_LEVEL_META: Record<SorenessLevel, SorenessLevelMeta> = {
  1: {
    label: "Not sore",
    shortLabel: "Fresh",
    stage: "ready",
    color: RECOVERY_STAGE_META.ready.color,
  },
  2: {
    label: "Slightly sore",
    shortLabel: "Mild",
    stage: "trainable",
    color: RECOVERY_STAGE_META.trainable.color,
  },
  3: {
    label: "Sore",
    shortLabel: "Sore",
    stage: "recovering",
    color: RECOVERY_STAGE_META.recovering.color,
  },
  4: {
    label: "Very sore",
    shortLabel: "Very sore",
    stage: "highlyFatigued",
    color: RECOVERY_STAGE_META.highlyFatigued.color,
  },
  5: {
    label: "Extremely sore",
    shortLabel: "Extreme",
    stage: "highlyFatigued",
    color: RECOVERY_STAGE_META.highlyFatigued.color,
  },
};

export function stageToSorenessLevel(stage: RecoveryStage): SorenessLevel {
  switch (stage) {
    case "ready":
      return 1;
    case "trainable":
      return 2;
    case "recovering":
      return 3;
    case "highlyFatigued":
      return 4;
  }
}

export function sorenessLevelToStage(level: SorenessLevel): RecoveryStage {
  return SORENESS_LEVEL_META[level].stage;
}

/**
 * Representative fatigue score (0-100) for a manually selected soreness level.
 * Levels 4 and 5 both land in highlyFatigued, with 5 pushed higher in-band.
 */
export function representativeFatigueForSoreness(level: SorenessLevel): number {
  switch (level) {
    case 1:
      return 0;
    case 2:
      return 37;
    case 3:
      return 65;
    case 4:
      return 85;
    case 5:
      return 95;
  }
}

/**
 * Representative fatigue score (0-100) for a manually selected stage, set to
 * the middle of each stage's `classifyStageFromFatigue` band so the body map
 * color and progress bar read correctly for a user-set status.
 */
export function representativeFatigueForStage(stage: RecoveryStage): number {
  return representativeFatigueForSoreness(stageToSorenessLevel(stage));
}

export type RecoveryConfidence = "high" | "medium" | "low" | "unknown";

export const RECOVERY_CONFIDENCE_META: Record<
  RecoveryConfidence,
  { label: string; color: string; body: string }
> = {
  high: {
    label: "High",
    color: "#22C55E",
    body: "Weight, reps, and RIR were logged.",
  },
  medium: {
    label: "Medium",
    color: "#FACC15",
    body: "Weight and reps were logged. RIR was estimated.",
  },
  low: {
    label: "Low",
    color: "#F97316",
    body: "Partial workout data was logged.",
  },
  unknown: {
    label: "Estimated",
    color: "#94A3B8",
    body: "Add weight, reps, and RIR for more accurate recovery predictions.",
  },
};

const HOUR_MS = 60 * 60 * 1000;
const FATIGUE_HALF_LIFE_HOURS = 24;
const RAW_FATIGUE_SCORE_SCALE = 900;
const DEFAULT_ESTIMATED_RIR = 2.5;

export interface MuscleRecoveryState {
  muscle: RecoveryMuscle;
  stage: RecoveryStage;
  /** 0-100. 100 means fully recovered. */
  percent: number;
  /** 0-100. 100 means maximally fatigued. */
  fatigueScore: number;
  confidence: RecoveryConfidence;
  contributingSets: number;
  msSinceLastHit: number | null;
  lastHitAt: string | null;
  overrideAt?: string | null;
}

export type RecoveryMap = Record<RecoveryMuscle, MuscleRecoveryState>;

type MuscleWeights = Partial<Record<RecoveryMuscle, number>>;

export type RecoveryMuscleHitRole = "direct" | "secondary";

export interface RecoveryMuscleHit {
  muscle: RecoveryMuscle;
  role: RecoveryMuscleHitRole;
  weight: number;
}

const EXERCISE_MUSCLE_MAPPINGS: Array<{
  weights: MuscleWeights;
  patterns: RegExp[];
}> = [
  {
    weights: { chest: 1, triceps: 0.5, shoulders: 0.35 },
    patterns: [/\bbench\s*press\b/, /\bdb\s*bench\b/, /\bchest\s*press\b/],
  },
  {
    weights: { chest: 0.85, shoulders: 0.55, triceps: 0.45 },
    patterns: [/\bincline\s*press\b/, /\bdecline\s*press\b/],
  },
  {
    weights: { chest: 0.8, triceps: 0.5, shoulders: 0.35 },
    patterns: [/\bpush[-\s]?up\b/, /\bpushup\b/],
  },
  {
    weights: { chest: 1 },
    patterns: [
      /\bpec(?:toral)?\s*(?:fly|flye|deck)?\b/,
      /\b(?:cable|dumbbell|db|incline|decline|flat)?\s*fly(?:e|es)?\b/,
      /\bchest\b/,
    ],
  },
  {
    weights: { chest: 0.75, triceps: 0.55, shoulders: 0.25 },
    patterns: [/\bdip(?:s)?\b/],
  },
  {
    weights: { triceps: 1 },
    patterns: [
      /\bskull\s*crusher\b/,
      /\btricep\s*extension\b/,
      /\bpushdown\b/,
      /\bpush[-\s]?down\b/,
      /\bkickback(?:s)?\b/,
      /\bclose[-\s]?grip\s*(?:bench|press)\b/,
      /\btricep(?:s)?\b/,
    ],
  },
  {
    weights: { shoulders: 1, triceps: 0.55 },
    patterns: [
      /\boverhead\s*press\b/,
      /\b(?:military|shoulder|ohp|strict|push)\s*press\b/,
      /\barnold\s*press\b/,
    ],
  },
  {
    weights: { shoulders: 1 },
    patterns: [
      /\blateral\s*raises?\b/,
      /\bside\s*raises?\b/,
      /\bfront\s*raises?\b/,
      /\bdelt(?:oid)?\b/,
      /\bshoulder\b/,
    ],
  },
  {
    weights: { shoulders: 0.75, back: 0.35 },
    patterns: [/\brear\s*delt\b/, /\bface\s*pull\b/, /\bupright\s*row\b/],
  },
  {
    weights: { back: 1, biceps: 0.45, forearms: 0.25 },
    patterns: [/\brow(?:s|ing)?\b/],
  },
  {
    weights: { back: 1, biceps: 0.5, forearms: 0.2 },
    patterns: [
      /\bpull[-\s]?up\b/,
      /\bpullup\b/,
      /\bchin[-\s]?up\b/,
      /\blat\s*(?:pull[-\s]?down|pulldown)?\b/,
    ],
  },
  {
    weights: { back: 0.75, hamstrings: 0.75, glutes: 0.75, forearms: 0.25 },
    patterns: [/\bdeadlift\b/],
  },
  {
    weights: { hamstrings: 0.9, glutes: 0.7, back: 0.4 },
    patterns: [/\brdl\b/, /\bromanian\s*deadlift\b/],
  },
  {
    weights: { back: 1 },
    patterns: [/\bshrug\b/, /\bpullover\b/, /\bback\s*extension\b/, /\bsuperman\b/],
  },
  {
    weights: { biceps: 0.85, forearms: 0.65 },
    patterns: [/\bhammer\s*curl(?:s)?\b/, /\breverse\s*curl(?:s)?\b/],
  },
  {
    weights: { biceps: 1, forearms: 0.35 },
    patterns: [
      /\bpreacher\s*curl(?:s)?\b/,
      /\bconcentration\s*curl(?:s)?\b/,
      /\bincline\s*curl(?:s)?\b/,
      /\bspider\s*curl(?:s)?\b/,
      /\b(?:barbell|bb|dumbbell|db|cable|ez[-\s]?bar)\s*curl(?:s)?\b/,
      /\bbicep(?:s)?\s*curl(?:s)?\b/,
      /\bbicep(?:s)?\b/,
    ],
  },
  {
    weights: { forearms: 1 },
    patterns: [/\bwrist\s*curl(?:s)?\b/, /\bfarmer'?s?\s*(?:walk|carry)\b/, /\bforearm\b/],
  },
  {
    weights: { quads: 0.85, glutes: 0.65, hamstrings: 0.25 },
    patterns: [/\bsquat(?:s)?\b/, /\bgoblet\s*squat\b/, /\bwall\s*sit\b/],
  },
  {
    weights: { quads: 0.85, glutes: 0.45, hamstrings: 0.15 },
    patterns: [/\bleg\s*press\b/],
  },
  {
    weights: { quads: 0.75, glutes: 0.7, hamstrings: 0.3 },
    patterns: [/\blunge(?:s)?\b/, /\bsplit\s*squat\b/, /\bbulgarian\s*split\s*squat\b/, /\bstep[-\s]?up\b/],
  },
  {
    weights: { quads: 1 },
    patterns: [/\bleg\s*extensions?\b/, /\bquad(?:ricep)?s?\b/],
  },
  {
    weights: { adductors: 1 },
    patterns: [/\badduction\b/, /\badductor(?:s)?\b/],
  },
  {
    weights: { glutes: 0.85 },
    patterns: [/\babduction\b/, /\babductor(?:s)?\b/],
  },
  {
    weights: { hamstrings: 1 },
    patterns: [/\bleg\s*curl(?:s)?\b/, /\bham(?:string)?\s*curl(?:s)?\b/, /\bnordic\s*curl(?:s)?\b/, /\bhamstring(?:s)?\b/],
  },
  {
    weights: { glutes: 1, hamstrings: 0.25 },
    patterns: [/\bhip\s*thrust\b/, /\bglute\s*bridge\b/, /\bglute(?:s)?\b/],
  },
  {
    weights: { calves: 1 },
    patterns: [/\bcalf\s*raises?\b/, /\bcalves?\b/, /\btoe\s*raises?\b/],
  },
  {
    weights: { abs: 1 },
    patterns: [
      /\bcrunch(?:es)?\b/,
      /\bsit[-\s]?up\b/,
      /\bplank\b/,
      /\bleg\s*raise\b/,
      /\bhanging\s*knee\s*raise\b/,
      /\bab\s*wheel\b/,
      /\brollout\b/,
      /\boblique\b/,
      /\brussian\s*twist\b/,
      /\bmountain\s*climber\b/,
      /\bab(?:s|dominal)?\b/,
    ],
  },
];

const COARSE_TO_RECOVERY: Record<MuscleGroup, RecoveryMuscle[]> = {
  chest: ["chest"],
  back: ["back"],
  shoulders: ["shoulders"],
  arms: ["biceps", "triceps", "forearms"],
  legs: ["quads", "adductors", "abductors", "hamstrings", "glutes", "calves"],
};

function parsePositiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value !== "string") {
    return null;
  }
  const parsed = Number.parseFloat(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseRir(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function inferExerciseMuscleWeights(name: string | null | undefined): MuscleWeights {
  if (!name) {
    return {};
  }
  const text = name.toLowerCase();
  const weights: MuscleWeights = {};
  for (const mapping of EXERCISE_MUSCLE_MAPPINGS) {
    if (mapping.patterns.some((pattern) => pattern.test(text))) {
      for (const muscle of RECOVERY_MUSCLES) {
        const weight = mapping.weights[muscle];
        if (weight != null) {
          weights[muscle] = Math.max(weights[muscle] ?? 0, weight);
        }
      }
    }
  }
  return weights;
}

function mergeMuscleWeights(
  target: MuscleWeights,
  source: MuscleWeights,
  fallbackWeight = 1,
) {
  for (const muscle of RECOVERY_MUSCLES) {
    const weight = source[muscle];
    if (weight != null && weight > 0) {
      target[muscle] = Math.max(target[muscle] ?? 0, weight || fallbackWeight);
    }
  }
}

function coarseMuscleWeights(workoutPlan: WorkoutPlan | null | undefined): MuscleWeights {
  const weights: MuscleWeights = {};
  for (const group of workoutPlan?.muscle_groups || []) {
    for (const muscle of COARSE_TO_RECOVERY[group] || []) {
      weights[muscle] = Math.max(weights[muscle] ?? 0, 0.35);
    }
  }
  return weights;
}

export function inferRecoveryMusclesFromExerciseName(
  name: string | null | undefined,
): RecoveryMuscle[] {
  const weights = inferExerciseMuscleWeights(name);
  return RECOVERY_MUSCLES.filter((muscle) => (weights[muscle] ?? 0) > 0);
}

export function inferRecoveryMuscleHitsFromWorkout(
  workoutPlan: WorkoutPlan | null | undefined,
): RecoveryMuscleHit[] {
  const weights: MuscleWeights = {};
  for (const block of workoutPlan?.blocks || []) {
    for (const exercise of block?.exercises || []) {
      mergeMuscleWeights(weights, inferExerciseMuscleWeights(exercise?.name));
    }
  }
  if (Object.keys(weights).length === 0) {
    mergeMuscleWeights(weights, coarseMuscleWeights(workoutPlan), 0.35);
  }
  return RECOVERY_MUSCLES.flatMap((muscle) => {
    const weight = weights[muscle] ?? 0;
    if (weight <= 0) {
      return [];
    }
    const role: RecoveryMuscleHitRole =
      weight >= 0.7 ? "direct" : "secondary";
    return [
      {
        muscle,
        role,
        weight,
      },
    ];
  }).sort((a, b) => {
    if (a.role !== b.role) {
      return a.role === "direct" ? -1 : 1;
    }
    return RECOVERY_MUSCLES.indexOf(a.muscle) - RECOVERY_MUSCLES.indexOf(b.muscle);
  });
}

export function inferRecoveryMusclesFromWorkout(
  exercises: ActiveExercisePreview[] | null | undefined,
  workoutPlan: WorkoutPlan | null | undefined,
): RecoveryMuscle[] {
  const hits = new Set<RecoveryMuscle>();
  for (const exercise of exercises || []) {
    for (const muscle of inferRecoveryMusclesFromExerciseName(exercise?.name)) {
      hits.add(muscle);
    }
  }
  if (hits.size > 0) {
    return RECOVERY_MUSCLES.filter((muscle) => hits.has(muscle));
  }
  for (const block of workoutPlan?.blocks || []) {
    for (const exercise of block?.exercises || []) {
      for (const muscle of inferRecoveryMusclesFromExerciseName(exercise?.name)) {
        hits.add(muscle);
      }
    }
  }
  if (hits.size > 0) {
    return RECOVERY_MUSCLES.filter((muscle) => hits.has(muscle));
  }
  const coarse = coarseMuscleWeights(workoutPlan);
  return RECOVERY_MUSCLES.filter((muscle) => (coarse[muscle] ?? 0) > 0);
}

function rirModifier(rir: number): number {
  if (rir >= 4) return 0.6;
  if (rir >= 3) return 0.8;
  if (rir >= 2) return 1;
  if (rir >= 1) return 1.25;
  return 1.5;
}

function restModifier(restSeconds: number | null | undefined): number {
  const rest = restSeconds ?? 90;
  if (rest > 180) return 1;
  if (rest >= 120) return 1.05;
  if (rest >= 60) return 1.1;
  if (rest >= 30) return 1.2;
  return 1.3;
}

function classifyStageFromFatigue(fatigueScore: number): RecoveryStage {
  if (fatigueScore >= 80) return "highlyFatigued";
  if (fatigueScore >= 50) return "recovering";
  if (fatigueScore >= 25) return "trainable";
  return "ready";
}

function rawFatigueToScore(rawFatigue: number): number {
  if (rawFatigue <= 0) {
    return 0;
  }
  return Math.max(
    0,
    Math.min(100, 100 * (1 - Math.exp(-rawFatigue / RAW_FATIGUE_SCORE_SCALE))),
  );
}

function decayFactor(elapsedMs: number): number {
  const hours = Math.max(0, elapsedMs / HOUR_MS);
  return Math.pow(0.5, hours / FATIGUE_HALF_LIFE_HOURS);
}

function formatIsoFromMs(ms: number | null): string | null {
  if (ms == null || !Number.isFinite(ms)) {
    return null;
  }
  return new Date(ms).toISOString();
}

function isMeaningfulSet(set: ActiveSetPreview): boolean {
  if (parsePositiveNumber(set.loggedReps) != null || parsePositiveNumber(set.loggedWeight) != null) {
    return true;
  }
  return Boolean(set.completed && !set.skipped);
}

function getEffectiveRir(
  set: ActiveSetPreview,
  exerciseAverageRir: number | null,
): { value: number; entered: boolean } {
  const entered = parseRir(set.rir);
  if (entered != null) {
    return { value: entered, entered: true };
  }
  if (exerciseAverageRir != null) {
    return { value: exerciseAverageRir, entered: false };
  }
  return { value: DEFAULT_ESTIMATED_RIR, entered: false };
}

function getExerciseAverageEnteredRir(exercise: ActiveExercisePreview): number | null {
  const values = exercise.sets.map((set) => parseRir(set.rir)).filter((value): value is number => value != null);
  if (values.length === 0) {
    return null;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function effectiveSetReps(set: ActiveSetPreview): number | null {
  const logged = parsePositiveNumber(set.loggedReps);
  if (logged != null) {
    return logged;
  }
  if (set.completed && !set.skipped) {
    return parsePositiveNumber(set.targetReps);
  }
  return null;
}

function computeSetVolume(set: ActiveSetPreview): number {
  const reps = effectiveSetReps(set);
  const rawWeight = parsePositiveNumber(set.loggedWeight);
  const weight =
    rawWeight != null && set.weightUnit === "kg" ? rawWeight * 2.20462 : rawWeight;

  if (weight != null && reps != null) {
    return weight * reps;
  }
  if (reps != null) {
    return reps;
  }
  if (weight != null) {
    return weight;
  }
  return 0;
}

function computeSetRawFatigue(
  set: ActiveSetPreview,
  effectiveRir: number,
  restSeconds: number | null | undefined,
): number {
  const volumeScore = computeSetVolume(set);
  if (volumeScore <= 0) {
    return 0;
  }
  let fatigue = volumeScore * rirModifier(effectiveRir) * restModifier(restSeconds);
  if (effectiveRir <= 3) {
    fatigue += 10;
  }
  if (effectiveRir <= 0) {
    fatigue += 15;
  }
  return fatigue;
}

function setConfidence(set: ActiveSetPreview, rirEntered: boolean): RecoveryConfidence {
  const hasWeight = parsePositiveNumber(set.loggedWeight) != null;
  const hasReps = effectiveSetReps(set) != null;
  if (hasWeight && hasReps && rirEntered) {
    return "high";
  }
  if (hasWeight && hasReps) {
    return "medium";
  }
  if (hasWeight || hasReps) {
    return "low";
  }
  return "unknown";
}

interface MuscleAccumulator {
  rawFatigue: number;
  lastHitMs: number | null;
  highSets: number;
  mediumSets: number;
  lowSets: number;
}

function blankAccumulator(): MuscleAccumulator {
  return {
    rawFatigue: 0,
    lastHitMs: null,
    highSets: 0,
    mediumSets: 0,
    lowSets: 0,
  };
}

function resolveConfidence(acc: MuscleAccumulator): RecoveryConfidence {
  const total = acc.highSets + acc.mediumSets + acc.lowSets;
  if (total === 0) {
    return "unknown";
  }
  if (acc.lowSets > 0) {
    return "low";
  }
  if (acc.mediumSets > 0) {
    return "medium";
  }
  return "high";
}

function readyState(muscle: RecoveryMuscle): MuscleRecoveryState {
  return {
    muscle,
    stage: "ready",
    percent: 100,
    fatigueScore: 0,
    confidence: "unknown",
    contributingSets: 0,
    msSinceLastHit: null,
    lastHitAt: null,
    overrideAt: null,
  };
}

export function computeRecoveryMap(
  completedWorkouts: ReadonlyArray<CompletedWorkoutRecord>,
  nowMs: number = Date.now(),
): RecoveryMap {
  const accumulators = new Map<RecoveryMuscle, MuscleAccumulator>();
  for (const muscle of RECOVERY_MUSCLES) {
    accumulators.set(muscle, blankAccumulator());
  }

  for (const workout of completedWorkouts) {
    const completedAt = workout?.completed_at;
    if (!completedAt) {
      continue;
    }
    const completedMs = Date.parse(completedAt);
    if (!Number.isFinite(completedMs) || completedMs > nowMs) {
      continue;
    }

    for (const exercise of workout.exercises || []) {
      const exerciseAverageRir = getExerciseAverageEnteredRir(exercise);
      const weights = inferExerciseMuscleWeights(exercise.name);
      if (Object.keys(weights).length === 0) {
        continue;
      }

      for (const set of exercise.sets || []) {
        if (!isMeaningfulSet(set)) {
          continue;
        }
        const effectiveRir = getEffectiveRir(set, exerciseAverageRir);
        const rawSetFatigue = computeSetRawFatigue(
          set,
          effectiveRir.value,
          exercise.restSeconds ?? workout.average_rest_seconds,
        );
        if (rawSetFatigue <= 0) {
          continue;
        }
        const confidence = setConfidence(set, effectiveRir.entered);
        const decayedFatigue = rawSetFatigue * decayFactor(nowMs - completedMs);

        for (const muscle of RECOVERY_MUSCLES) {
          const muscleWeight = weights[muscle] ?? 0;
          if (muscleWeight <= 0) {
            continue;
          }
          const acc = accumulators.get(muscle) ?? blankAccumulator();
          acc.rawFatigue += decayedFatigue * muscleWeight;
          if (acc.lastHitMs == null || completedMs > acc.lastHitMs) {
            acc.lastHitMs = completedMs;
          }
          if (confidence === "high") acc.highSets += 1;
          else if (confidence === "medium") acc.mediumSets += 1;
          else if (confidence === "low") acc.lowSets += 1;
          accumulators.set(muscle, acc);
        }
      }
    }
  }

  const map = {} as RecoveryMap;
  for (const muscle of RECOVERY_MUSCLES) {
    const acc = accumulators.get(muscle) ?? blankAccumulator();
    const contributingSets = acc.highSets + acc.mediumSets + acc.lowSets;
    if (contributingSets === 0) {
      map[muscle] = readyState(muscle);
      continue;
    }
    const fatigueScore = rawFatigueToScore(acc.rawFatigue);
    const roundedFatigue = Math.round(fatigueScore);
    const elapsedMs = acc.lastHitMs == null ? null : Math.max(0, nowMs - acc.lastHitMs);
    map[muscle] = {
      muscle,
      stage: classifyStageFromFatigue(roundedFatigue),
      percent: Math.max(0, Math.min(100, 100 - roundedFatigue)),
      fatigueScore: roundedFatigue,
      confidence: resolveConfidence(acc),
      contributingSets,
      msSinceLastHit: elapsedMs,
      lastHitAt: formatIsoFromMs(acc.lastHitMs),
      overrideAt: null,
    };
  }
  return map;
}

export function formatLastHit(state: MuscleRecoveryState): string {
  if (state.overrideAt) {
    return "Set by you";
  }
  if (state.msSinceLastHit == null) {
    return "No meaningful set data";
  }
  const hours = state.msSinceLastHit / HOUR_MS;
  if (hours < 1) {
    const minutes = Math.max(1, Math.round(state.msSinceLastHit / 60000));
    return `Last meaningful set ${minutes}m ago`;
  }
  if (hours < 48) {
    return `Last meaningful set ${Math.round(hours)}h ago`;
  }
  const days = hours / 24;
  return `Last meaningful set ${days < 10 ? days.toFixed(1) : Math.round(days)}d ago`;
}
