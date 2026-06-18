import {
  DEFAULT_AVAILABLE_EQUIPMENT,
  exerciseFitsAvailableEquipment,
  normalizeEquipmentList,
  type EquipmentToken,
} from "./equipment";
import { DEFAULT_REST_BETWEEN_SETS_SEC } from "./fitfo";
import { getExerciseSwapRecommendations, matchCatalogExercise } from "./exerciseSubstitutions";
import type { MuscleGroup, SavedRoutinePreview, WorkoutExercise, WorkoutPlan } from "../types";

export type TodayWorkoutFocusId =
  | "push"
  | "pull"
  | "legs"
  | "upper"
  | "lower"
  | "full_body"
  | "core"
  | "arms";

export const TODAY_WORKOUT_FOCUSES: ReadonlyArray<{
  id: TodayWorkoutFocusId;
  label: string;
}> = [
  { id: "push", label: "Push" },
  { id: "pull", label: "Pull" },
  { id: "legs", label: "Legs" },
  { id: "upper", label: "Upper" },
  { id: "lower", label: "Lower" },
  { id: "full_body", label: "Full body" },
  { id: "core", label: "Core" },
  { id: "arms", label: "Arms" },
] as const;

interface ExerciseSpec {
  name: string;
  notes?: string;
  restKind?: "compound" | "isolation";
}

interface FocusTemplate {
  label: string;
  muscleGroups: MuscleGroup[];
  exercises: ExerciseSpec[];
}

const FOCUS_TEMPLATES: Record<TodayWorkoutFocusId, FocusTemplate> = {
  push: {
    label: "Push",
    muscleGroups: ["chest", "shoulders", "arms"],
    exercises: [
      { name: "Flat Press", restKind: "compound" },
      { name: "Incline Press", restKind: "compound" },
      { name: "Single-Arm Tricep Extension" },
      { name: "JM Press", restKind: "compound" },
      { name: "Shoulder Press", restKind: "compound" },
      { name: "Lateral Raises" },
    ],
  },
  pull: {
    label: "Pull",
    muscleGroups: ["back", "arms"],
    exercises: [
      { name: "Lat Pulldown", restKind: "compound" },
      { name: "Lat Pullover" },
      { name: "T-Bar Row", restKind: "compound" },
      { name: "Preacher Curl" },
      { name: "Hammer Curl" },
    ],
  },
  legs: {
    label: "Legs",
    muscleGroups: ["legs"],
    exercises: [
      { name: "Standing Calf Raises" },
      { name: "Leg Extensions" },
      { name: "Hack Squat", restKind: "compound" },
      { name: "Adductor Machine" },
      { name: "Seated Hamstring Curls" },
    ],
  },
  upper: {
    label: "Upper",
    muscleGroups: ["chest", "back", "shoulders", "arms"],
    exercises: [
      { name: "Cable Lateral Raises" },
      { name: "Incline Machine Chest Press", restKind: "compound" },
      { name: "Lat Pulldown", restKind: "compound" },
      { name: "T-Bar Row", restKind: "compound" },
      { name: "Unilateral Cable Extensions" },
      { name: "Preacher Curl" },
    ],
  },
  lower: {
    label: "Lower",
    muscleGroups: ["legs"],
    exercises: [
      { name: "Standing Calf Raises" },
      { name: "Leg Extensions" },
      { name: "Hack Squat", restKind: "compound" },
      { name: "Adductor Machine" },
      { name: "Seated Hamstring Curls" },
    ],
  },
  full_body: {
    label: "Full Body",
    muscleGroups: ["chest", "back", "shoulders", "arms", "legs"],
    exercises: [
      { name: "Back Squat", restKind: "compound" },
      { name: "Flat Press", restKind: "compound" },
      { name: "Lat Pulldown", restKind: "compound" },
      { name: "Leg Extensions" },
      { name: "Shoulder Press", restKind: "compound" },
      { name: "Seated Hamstring Curls" },
    ],
  },
  core: {
    label: "Core",
    muscleGroups: [],
    exercises: [
      { name: "Cable Crunch" },
      { name: "Hanging Leg Raise" },
      { name: "Pallof Press" },
      { name: "Ab Wheel Rollout" },
      { name: "Russian Twist" },
    ],
  },
  arms: {
    label: "Arms",
    muscleGroups: ["arms"],
    exercises: [
      { name: "Preacher Curl" },
      { name: "Hammer Curl" },
      { name: "Cable Extensions" },
      { name: "Cable Tricep Extension" },
      { name: "Concentration Curl" },
    ],
  },
};

function adaptExerciseName(
  spec: ExerciseSpec,
  muscleGroups: MuscleGroup[],
  availableEquipment: EquipmentToken[],
): string {
  const entry = matchCatalogExercise(spec.name);
  if (
    !entry ||
    exerciseFitsAvailableEquipment(entry.equipment, availableEquipment)
  ) {
    return spec.name;
  }

  const replacement = getExerciseSwapRecommendations(spec.name, {
    equipment: availableEquipment,
    muscleGroups,
    workoutType: "hypertrophy",
  }).find((candidate) => {
    const candidateEntry = matchCatalogExercise(candidate.name);
    return (
      candidateEntry &&
      exerciseFitsAvailableEquipment(
        candidateEntry.equipment,
        availableEquipment,
      )
    );
  });

  return replacement?.name ?? spec.name;
}

function toWorkoutExercise(spec: ExerciseSpec): WorkoutExercise {
  const notes = ["Target 6-8 reps for each working set.", spec.notes]
    .filter(Boolean)
    .join(" ");

  return {
    name: spec.name,
    sets: spec.restKind === "compound" ? 4 : 3,
    reps: spec.restKind === "compound" ? 6 : 10,
    duration_sec: null,
    rest_sec: DEFAULT_REST_BETWEEN_SETS_SEC,
    notes: notes || null,
  };
}

function seededShuffle<T>(items: readonly T[], seed: number): T[] {
  const next = [...items];
  let state = seed || 1;
  for (let index = next.length - 1; index > 0; index -= 1) {
    state = (state * 16807) % 2147483647;
    const swapIndex = state % (index + 1);
    const current = next[index];
    next[index] = next[swapIndex];
    next[swapIndex] = current;
  }
  return next;
}

export function buildTodayWorkoutPlan(
  focus: TodayWorkoutFocusId,
  options?: {
    availableEquipment?: readonly string[];
    seed?: number;
  },
): WorkoutPlan {
  const template = FOCUS_TEMPLATES[focus];
  const availableEquipment = normalizeEquipmentList(
    options?.availableEquipment ?? DEFAULT_AVAILABLE_EQUIPMENT,
  );
  const exerciseSpecs = seededShuffle(template.exercises, options?.seed ?? 1).map(
    (spec) => ({
      ...spec,
      name: adaptExerciseName(spec, template.muscleGroups, availableEquipment),
    }),
  );

  return {
    title: template.label,
    workout_type: "hypertrophy",
    muscle_groups: template.muscleGroups,
    equipment: availableEquipment,
    blocks: [
      {
        name: template.label,
        exercises: exerciseSpecs.map(toWorkoutExercise),
      },
    ],
    notes: "Generated for today. Adjust weights and rest as needed.",
  };
}

export function summarizeTodayWorkoutPlan(plan: WorkoutPlan): {
  exerciseCount: number;
  setCount: number;
  estimatedMinutes: number;
} {
  let exerciseCount = 0;
  let setCount = 0;
  let totalSeconds = 0;

  for (const block of plan.blocks) {
    for (const exercise of block.exercises) {
      exerciseCount += 1;
      const sets = exercise.sets ?? 1;
      setCount += sets;
      const workSeconds =
        exercise.duration_sec != null
          ? exercise.duration_sec
          : (exercise.reps ?? 10) * 4;
      const restSeconds = exercise.rest_sec ?? DEFAULT_REST_BETWEEN_SETS_SEC;
      totalSeconds += sets * (workSeconds + restSeconds);
    }
  }

  return {
    exerciseCount,
    setCount,
    estimatedMinutes: Math.max(1, Math.round(totalSeconds / 60)),
  };
}

export function formatTodayWorkoutSetLabel(exercise: WorkoutExercise): string {
  if (exercise.sets != null && exercise.reps != null) {
    return `${exercise.sets} x ${exercise.reps}`;
  }
  if (exercise.sets != null && exercise.duration_sec != null) {
    return `${exercise.sets} x ${exercise.duration_sec}s`;
  }
  if (exercise.sets != null) {
    return `${exercise.sets} sets`;
  }
  return "";
}

export function createTodayWorkoutRoutinePreview(
  plan: WorkoutPlan,
  title: string,
): SavedRoutinePreview {
  const summary = summarizeTodayWorkoutPlan(plan);
  return {
    id: `generated-today-${Date.now()}`,
    title,
    description: plan.notes ?? "",
    metaLeft: `${summary.exerciseCount} exercises`,
    metaRight: `~${summary.estimatedMinutes} min`,
    workoutPlan: plan,
  };
}
