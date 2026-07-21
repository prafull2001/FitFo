import { restSecondsForMovement } from "../exerciseRest";
import type { CatalogExercise } from "../exerciseSubstitutions";
import { estimateWorkoutMinutes, coerceSetCount } from "../workoutDuration";
import type { SavedRoutinePreview, WorkoutExercise, WorkoutPlan } from "../../types";
import {
  bicepFocus,
  MACHINE_QUICK_START_BUCKETS,
  QUICK_START_BUCKETS,
  tricepFocus,
} from "./exerciseBuckets";
import type {
  GeneratedQuickStartWorkout,
  GeneratedWorkoutHistoryEntry,
  QuickStartCandidate,
  QuickStartExercisePick,
  QuickStartFocus,
  QuickStartWorkoutType,
} from "./types";
import { isValidQuickStartCandidate } from "./workoutValidation";

export { type GeneratedQuickStartWorkout, type QuickStartWorkoutType } from "./types";

export const QUICK_START_WORKOUT_FOCUSES: readonly QuickStartFocus[] = [
  { id: "push", label: "Push" },
  { id: "pull", label: "Pull" },
  { id: "legs", label: "Legs" },
  { id: "upper", label: "Upper" },
  { id: "lower", label: "Lower" },
  { id: "anterior", label: "Anterior" },
  { id: "posterior", label: "Posterior" },
  { id: "full_body", label: "Full Body" },
  { id: "core", label: "Core" },
  { id: "chest_back", label: "Chest/Back" },
  { id: "sharms", label: "Sharms" },
  { id: "machines", label: "Machines" },
] as const;

export const MAX_QUICK_START_GENERATION_ATTEMPTS = 100;

const TEMPLATE_META: Record<
  QuickStartWorkoutType,
  Pick<QuickStartCandidate, "label" | "muscleGroups" | "estimatedMinutes">
> = {
  push: { label: "Push", muscleGroups: ["chest", "shoulders", "arms"], estimatedMinutes: 52 },
  pull: { label: "Pull", muscleGroups: ["back", "arms", "shoulders"], estimatedMinutes: 52 },
  legs: { label: "Legs", muscleGroups: ["legs"], estimatedMinutes: 52 },
  upper: { label: "Upper", muscleGroups: ["chest", "back", "shoulders", "arms"], estimatedMinutes: 54 },
  lower: { label: "Lower", muscleGroups: ["legs"], estimatedMinutes: 52 },
  anterior: {
    label: "Anterior",
    muscleGroups: ["chest", "shoulders", "legs"],
    estimatedMinutes: 52,
  },
  posterior: {
    label: "Posterior",
    muscleGroups: ["back", "shoulders", "legs"],
    estimatedMinutes: 52,
  },
  full_body: {
    label: "Full Body",
    muscleGroups: ["chest", "back", "shoulders", "arms", "legs"],
    estimatedMinutes: 56,
  },
  core: { label: "Core", muscleGroups: [], estimatedMinutes: 20 },
  chest_back: { label: "Chest/Back", muscleGroups: ["chest", "back"], estimatedMinutes: 54 },
  sharms: { label: "Sharms", muscleGroups: ["shoulders", "arms"], estimatedMinutes: 65 },
  machines: {
    label: "Machines",
    muscleGroups: ["chest", "back", "shoulders", "arms", "legs"],
    estimatedMinutes: 54,
  },
};

type Random = () => number;

function defaultRandom(): number {
  return Math.random();
}

function takeExercise(
  slot: string,
  pool: readonly CatalogExercise[],
  usedIds: Set<string>,
  random: Random,
  predicate?: (exercise: CatalogExercise) => boolean,
): QuickStartExercisePick {
  const available = pool.filter(
    (exercise) => !usedIds.has(exercise.id) && (!predicate || predicate(exercise)),
  );
  if (available.length === 0) {
    throw new Error(`No valid exercise available for ${slot}.`);
  }
  const index = Math.min(available.length - 1, Math.floor(random() * available.length));
  const exercise = available[index];
  usedIds.add(exercise.id);
  return { slot, exercise };
}

function withMeta(
  workoutType: QuickStartWorkoutType,
  picks: QuickStartExercisePick[],
): QuickStartCandidate {
  return { workoutType, ...TEMPLATE_META[workoutType], picks };
}

function buildPush(random: Random): QuickStartCandidate {
  const used = new Set<string>();
  const picks: QuickStartExercisePick[] = [];
  if (random() < 0.5) {
    picks.push(takeExercise("chestA", QUICK_START_BUCKETS.chestNonInclinePress, used, random));
    picks.push(takeExercise("chestB", QUICK_START_BUCKETS.chestIncline, used, random));
  } else {
    picks.push(takeExercise("chestA", QUICK_START_BUCKETS.chestIncline, used, random));
    picks.push(takeExercise("chestB", QUICK_START_BUCKETS.chestFly, used, random));
  }
  const tricepA = takeExercise("tricepA", QUICK_START_BUCKETS.triceps, used, random);
  picks.push(tricepA);
  if (random() < 0.72) {
    picks.push(
      takeExercise(
        "tricepOrPress",
        QUICK_START_BUCKETS.triceps,
        used,
        random,
        (exercise) => tricepFocus(exercise) !== tricepFocus(tricepA.exercise),
      ),
    );
  } else {
    picks.push(takeExercise("tricepOrPress", QUICK_START_BUCKETS.shoulderPress, used, random));
  }
  picks.push(takeExercise("lateralRaise", QUICK_START_BUCKETS.lateralRaise, used, random));
  return withMeta("push", picks);
}

function buildPull(random: Random): QuickStartCandidate {
  const used = new Set<string>();
  const picks = [
    takeExercise("verticalBack", QUICK_START_BUCKETS.verticalBack, used, random),
    takeExercise("horizontalBack", QUICK_START_BUCKETS.horizontalBack, used, random),
  ];
  const bicepA = takeExercise("bicepA", QUICK_START_BUCKETS.biceps, used, random);
  picks.push(bicepA);
  picks.push(
    takeExercise(
      "bicepB",
      QUICK_START_BUCKETS.biceps,
      used,
      random,
      (exercise) => bicepFocus(exercise) !== bicepFocus(bicepA.exercise),
    ),
  );
  picks.push(takeExercise("rearDelt", QUICK_START_BUCKETS.rearDelt, used, random));
  return withMeta("pull", picks);
}

function buildLower(workoutType: "legs" | "lower", random: Random): QuickStartCandidate {
  const used = new Set<string>();
  return withMeta(workoutType, [
    takeExercise("lowerPress", QUICK_START_BUCKETS.lowerPress, used, random),
    takeExercise("quadAccessory", QUICK_START_BUCKETS.quadAccessory, used, random),
    takeExercise("hamstring", QUICK_START_BUCKETS.hamstring, used, random),
    takeExercise("hipGlute", QUICK_START_BUCKETS.hipGlute, used, random),
    takeExercise("calves", QUICK_START_BUCKETS.calves, used, random),
  ]);
}

function buildAnterior(random: Random): QuickStartCandidate {
  const used = new Set<string>();
  const picks: QuickStartExercisePick[] = [];
  if (random() < 0.5) {
    picks.push(takeExercise("chest", QUICK_START_BUCKETS.chestPress, used, random));
    picks.push(takeExercise("chestAccessory", QUICK_START_BUCKETS.chestFly, used, random));
  } else {
    picks.push(takeExercise("chest", QUICK_START_BUCKETS.chestIncline, used, random));
    picks.push(
      takeExercise("chestAccessory", QUICK_START_BUCKETS.chestNonInclinePress, used, random),
    );
  }
  picks.push(takeExercise("quadCompound", QUICK_START_BUCKETS.lowerPress, used, random));
  picks.push(takeExercise("quadAccessory", QUICK_START_BUCKETS.quadAccessory, used, random));
  picks.push(takeExercise("anteriorDelt", QUICK_START_BUCKETS.lateralRaise, used, random));
  return withMeta("anterior", picks);
}

function buildPosterior(random: Random): QuickStartCandidate {
  const used = new Set<string>();
  return withMeta("posterior", [
    takeExercise("verticalBack", QUICK_START_BUCKETS.verticalBack, used, random),
    takeExercise("horizontalBack", QUICK_START_BUCKETS.horizontalBack, used, random),
    takeExercise("hamstring", QUICK_START_BUCKETS.hamstring, used, random),
    takeExercise("hipGlute", QUICK_START_BUCKETS.hipGlute, used, random),
    takeExercise("rearDelt", QUICK_START_BUCKETS.rearDelt, used, random),
  ]);
}

function buildUpper(random: Random): QuickStartCandidate {
  const used = new Set<string>();
  const chestPool = random() < 0.7 ? QUICK_START_BUCKETS.chestPress : QUICK_START_BUCKETS.chestFly;
  return withMeta("upper", [
    takeExercise("chest", chestPool, used, random),
    takeExercise("back", QUICK_START_BUCKETS.anyBack, used, random),
    takeExercise("tricep", QUICK_START_BUCKETS.triceps, used, random),
    takeExercise("bicep", QUICK_START_BUCKETS.biceps, used, random),
    takeExercise("shoulder", QUICK_START_BUCKETS.shoulderAccessory, used, random),
  ]);
}

function buildFullBody(random: Random): QuickStartCandidate {
  const used = new Set<string>();
  const finishPool =
    random() < 0.5
      ? QUICK_START_BUCKETS.shoulderAccessory
      : random() < 0.5
        ? QUICK_START_BUCKETS.biceps
        : QUICK_START_BUCKETS.triceps;
  const hamOrHipPool = random() < 0.5 ? QUICK_START_BUCKETS.hamstring : QUICK_START_BUCKETS.hipGlute;
  return withMeta("full_body", [
    takeExercise("quad", QUICK_START_BUCKETS.lowerPress, used, random),
    takeExercise("hamOrHip", hamOrHipPool, used, random),
    takeExercise("chest", QUICK_START_BUCKETS.chestPress, used, random),
    takeExercise("back", QUICK_START_BUCKETS.anyBack, used, random),
    takeExercise("shoulderOrArm", finishPool, used, random),
  ]);
}

function buildCore(random: Random): QuickStartCandidate {
  const used = new Set<string>();
  return withMeta("core", [
    takeExercise("flexion", QUICK_START_BUCKETS.coreFlexion, used, random),
    takeExercise("rotation", QUICK_START_BUCKETS.coreRotation, used, random),
    takeExercise("stability", QUICK_START_BUCKETS.coreStability, used, random),
  ]);
}

function buildChestBack(random: Random): QuickStartCandidate {
  const used = new Set<string>();
  const picks: QuickStartExercisePick[] = [];
  if (random() < 0.5) {
    picks.push(takeExercise("chestA", QUICK_START_BUCKETS.chestNonInclinePress, used, random));
    picks.push(takeExercise("chestB", QUICK_START_BUCKETS.chestIncline, used, random));
  } else {
    picks.push(takeExercise("chestA", QUICK_START_BUCKETS.chestIncline, used, random));
    picks.push(takeExercise("chestB", QUICK_START_BUCKETS.chestFly, used, random));
  }
  picks.push(takeExercise("verticalBack", QUICK_START_BUCKETS.verticalBack, used, random));
  picks.push(takeExercise("horizontalBack", QUICK_START_BUCKETS.horizontalBack, used, random));
  picks.push(takeExercise("finisher", QUICK_START_BUCKETS.chestFlyOrPullover, used, random));
  return withMeta("chest_back", picks);
}

function buildSharms(random: Random): QuickStartCandidate {
  const used = new Set<string>();
  const tricepA = takeExercise("tricepA", QUICK_START_BUCKETS.triceps, used, random);
  const bicepA = takeExercise("bicepA", QUICK_START_BUCKETS.biceps, used, random);
  return withMeta("sharms", [
    takeExercise("shoulderPress", QUICK_START_BUCKETS.shoulderPress, used, random),
    tricepA,
    bicepA,
    takeExercise("lateralRaise", QUICK_START_BUCKETS.lateralRaise, used, random),
    takeExercise(
      "tricepB",
      QUICK_START_BUCKETS.triceps,
      used,
      random,
      (exercise) => tricepFocus(exercise) !== tricepFocus(tricepA.exercise),
    ),
    takeExercise(
      "bicepB",
      QUICK_START_BUCKETS.biceps,
      used,
      random,
      (exercise) => bicepFocus(exercise) !== bicepFocus(bicepA.exercise),
    ),
    takeExercise("rearDelt", QUICK_START_BUCKETS.rearDelt, used, random),
  ]);
}

function buildMachines(random: Random): QuickStartCandidate {
  const used = new Set<string>();
  const picks: QuickStartExercisePick[] = [];
  if (random() < 0.5) {
    picks.push(
      takeExercise(
        "chestA",
        MACHINE_QUICK_START_BUCKETS.chestNonInclinePress,
        used,
        random,
      ),
    );
    picks.push(
      takeExercise("chestB", MACHINE_QUICK_START_BUCKETS.chestIncline, used, random),
    );
  } else {
    picks.push(
      takeExercise("chestA", MACHINE_QUICK_START_BUCKETS.chestIncline, used, random),
    );
    picks.push(
      takeExercise("chestB", MACHINE_QUICK_START_BUCKETS.chestFly, used, random),
    );
  }
  picks.push(takeExercise("back", MACHINE_QUICK_START_BUCKETS.anyBack, used, random));
  picks.push(
    takeExercise("shoulderPress", MACHINE_QUICK_START_BUCKETS.shoulderPress, used, random),
  );
  picks.push(takeExercise("tricep", MACHINE_QUICK_START_BUCKETS.triceps, used, random));
  picks.push(takeExercise("quad", MACHINE_QUICK_START_BUCKETS.lowerPress, used, random));
  return withMeta("machines", picks);
}

export function buildQuickStartCandidate(
  workoutType: QuickStartWorkoutType,
  random: Random = defaultRandom,
): QuickStartCandidate {
  switch (workoutType) {
    case "push":
      return buildPush(random);
    case "pull":
      return buildPull(random);
    case "legs":
      return buildLower("legs", random);
    case "upper":
      return buildUpper(random);
    case "lower":
      return buildLower("lower", random);
    case "anterior":
      return buildAnterior(random);
    case "posterior":
      return buildPosterior(random);
    case "full_body":
      return buildFullBody(random);
    case "core":
      return buildCore(random);
    case "chest_back":
      return buildChestBack(random);
    case "sharms":
      return buildSharms(random);
    case "machines":
      return buildMachines(random);
  }
}

export function createQuickStartSignature(candidate: QuickStartCandidate): string {
  return `${candidate.workoutType}:${candidate.picks.map((pick) => pick.exercise.id).join("|")}`;
}

function exerciseForPick(
  pick: QuickStartExercisePick,
  workoutType: QuickStartWorkoutType,
  index: number,
): WorkoutExercise {
  const { exercise, slot } = pick;
  const isCoreStability = workoutType === "core" && slot === "stability";
  const isDeltOrCalf =
    slot === "lateralRaise" ||
    slot === "rearDelt" ||
    slot === "calves" ||
    slot === "anteriorDelt";
  const isSharms = workoutType === "sharms";
  const isSharmsShoulderPress = isSharms && index === 0;

  if (isCoreStability) {
    return {
      name: exercise.name,
      sets: 3,
      reps: null,
      duration_sec: 45,
      rest_sec: 60,
      notes: "Hold each set with steady breathing and a neutral spine.",
    };
  }

  if (workoutType === "core") {
    return {
      name: exercise.name,
      sets: 3,
      reps: 15,
      duration_sec: null,
      rest_sec: 60,
      notes: "Use a controlled range of motion for every rep.",
    };
  }

  if (isSharms) {
    return {
      name: exercise.name,
      sets: isSharmsShoulderPress ? 3 : 2,
      reps: isSharmsShoulderPress ? 8 : isDeltOrCalf ? 15 : 10,
      duration_sec: null,
      rest_sec: restSecondsForMovement(exercise.movement),
      notes: isSharmsShoulderPress
        ? "Use a controlled working weight for 8 reps."
        : "Keep the set crisp; stop 1–2 reps before form breaks.",
    };
  }

  if (isDeltOrCalf) {
    return {
      name: exercise.name,
      sets: 3,
      reps: 15,
      duration_sec: null,
      rest_sec: restSecondsForMovement(exercise.movement),
      notes: "Control the lowering phase and own the full range.",
    };
  }

  if (exercise.movement === "compound") {
    return {
      name: exercise.name,
      sets: 4,
      reps: 6,
      duration_sec: null,
      rest_sec: restSecondsForMovement(exercise.movement),
      notes: "Target 5–8 strong reps for each working set.",
    };
  }

  return {
    name: exercise.name,
    sets: 3,
    reps: 10,
    duration_sec: null,
    rest_sec: restSecondsForMovement(exercise.movement),
    notes: "Target 8–12 controlled reps for each working set.",
  };
}

function toGeneratedWorkout(candidate: QuickStartCandidate): GeneratedQuickStartWorkout {
  const signature = createQuickStartSignature(candidate);
  const exerciseIds = candidate.picks.map((pick) => pick.exercise.id);
  const equipment = Array.from(
    new Set(candidate.picks.flatMap((pick) => pick.exercise.equipment)),
  );
  const plan: WorkoutPlan = {
    title: candidate.label,
    workout_type: candidate.workoutType.replace(/_/g, " "),
    muscle_groups: candidate.muscleGroups,
    equipment,
    blocks: [
      {
        name: candidate.label,
        exercises: candidate.picks.map((pick, index) =>
          exerciseForPick(pick, candidate.workoutType, index),
        ),
      },
    ],
    notes: "Generated quick start. Adjust weights and rest to match your readiness today.",
  };
  const estimatedMinutes =
    estimateWorkoutMinutes(plan) ?? candidate.estimatedMinutes;
  plan.estimated_minutes = estimatedMinutes;
  return {
    ...candidate,
    estimatedMinutes,
    exerciseIds,
    plan,
    signature,
  };
}

export function generateQuickStartWorkout(input: {
  workoutType: QuickStartWorkoutType;
  acceptedHistory?: readonly GeneratedWorkoutHistoryEntry[];
  excludedSignatures?: ReadonlySet<string>;
  random?: Random;
}): GeneratedQuickStartWorkout {
  const random = input.random ?? defaultRandom;
  const avoided = new Set(input.excludedSignatures ?? []);
  const historyBySignature = new Map(
    (input.acceptedHistory ?? []).map((entry) => [entry.signature, entry]),
  );
  for (const signature of historyBySignature.keys()) {
    avoided.add(signature);
  }

  const historyFallbacks = new Map<string, GeneratedQuickStartWorkout>();
  for (let attempt = 0; attempt < MAX_QUICK_START_GENERATION_ATTEMPTS; attempt += 1) {
    const candidate = buildQuickStartCandidate(input.workoutType, random);
    if (!isValidQuickStartCandidate(candidate)) {
      continue;
    }
    const generated = toGeneratedWorkout(candidate);
    if (!avoided.has(generated.signature)) {
      return generated;
    }
    if (historyBySignature.has(generated.signature)) {
      historyFallbacks.set(generated.signature, generated);
    }
  }

  const leastRecentlyUsed = Array.from(historyFallbacks.values()).sort((left, right) => {
    const leftAcceptedAt = historyBySignature.get(left.signature)?.acceptedAt ?? Infinity;
    const rightAcceptedAt = historyBySignature.get(right.signature)?.acceptedAt ?? Infinity;
    return leftAcceptedAt - rightAcceptedAt;
  })[0];
  if (leastRecentlyUsed) {
    return leastRecentlyUsed;
  }

  // A temporary preview exclusion can be the only valid candidate. Returning it
  // is preferable to showing an empty Quick Start card; accepted history is never
  // bypassed unless it participates in the explicit LRU fallback above.
  const candidate = buildQuickStartCandidate(input.workoutType, random);
  if (!isValidQuickStartCandidate(candidate)) {
    throw new Error("Unable to generate a valid Quick Start workout.");
  }
  return toGeneratedWorkout(candidate);
}

export function summarizeQuickStartWorkout(workout: GeneratedQuickStartWorkout): {
  exerciseCount: number;
  estimatedMinutes: number;
  setCount: number;
} {
  const exercises = workout.plan.blocks.flatMap((block) => block.exercises);
  return {
    exerciseCount: exercises.length,
    setCount: exercises.reduce(
      (total, exercise) => total + coerceSetCount(exercise.sets),
      0,
    ),
    estimatedMinutes:
      estimateWorkoutMinutes(workout.plan) ?? workout.estimatedMinutes,
  };
}

export function createQuickStartRoutinePreview(
  workout: GeneratedQuickStartWorkout,
): SavedRoutinePreview {
  const summary = summarizeQuickStartWorkout(workout);
  return {
    id: `generated-quick-start-${Date.now()}`,
    title: workout.label,
    description: workout.plan.notes ?? "",
    metaLeft: `${summary.exerciseCount} exercises`,
    metaRight: `~${summary.estimatedMinutes} min`,
    workoutPlan: workout.plan,
    generatedQuickStart: {
      signature: workout.signature,
      workoutType: workout.workoutType,
    },
  };
}
