import type { ActiveExercisePreview } from "../types";
import type { WorkoutExercise } from "../types";
import { coarseGroupForPicker } from "./exerciseSubstitutions";
import type { PickerMuscleGroup } from "./exerciseSubstitutions";

export const CUSTOM_EXERCISE_SUGGESTION_URL =
  "https://fitfo.app/exercise-suggestion";

const PRIMARY_MUSCLE_GROUPS = new Set([
  "chest",
  "mid_back",
  "lats",
  "traps",
  "lower_back",
  "shoulders",
  "biceps",
  "triceps",
  "forearms",
  "quads",
  "hamstrings",
  "calves",
  "glutes",
  "adductors",
  "abductors",
  "core",
]);

export interface ExerciseSuggestionPrefill {
  name: string;
  coarse_group?: string;
  primary_muscle_group?: string;
  primary_muscles?: string;
  sets?: number;
  reps?: number;
  rest_sec?: number;
  movement?: string;
  about?: string;
}

export function createCustomWorkoutExercise(options: {
  name: string;
  muscleGroup?: string | null;
  workingSets?: number;
  workingReps?: number;
}): WorkoutExercise {
  return {
    name: options.name.trim(),
    sets: options.workingSets ?? 3,
    reps: options.workingReps ?? 10,
    duration_sec: null,
    rest_sec: 120,
    notes: null,
    is_custom: true,
    custom_muscle_group: options.muscleGroup?.trim() || null,
  };
}

export function sessionUsedCustomExercises(
  exercises: Array<{ isCustom?: boolean }>,
): boolean {
  return exercises.some((exercise) => exercise.isCustom === true);
}

export function muscleGroupToSuggestionPrefill(
  muscleGroup: string | null | undefined,
): Pick<
  ExerciseSuggestionPrefill,
  "coarse_group" | "primary_muscle_group" | "primary_muscles" | "movement"
> {
  if (!muscleGroup?.trim()) {
    return { movement: "isolation" };
  }

  const normalized = muscleGroup.trim().toLowerCase();
  const coarse = coarseGroupForPicker(normalized as PickerMuscleGroup);
  const primaryMuscleGroup = PRIMARY_MUSCLE_GROUPS.has(normalized)
    ? normalized
    : undefined;

  return {
    coarse_group: coarse,
    primary_muscle_group: primaryMuscleGroup,
    primary_muscles: primaryMuscleGroup ? undefined : normalized.replace(/_/g, " "),
    movement: "isolation",
  };
}

export function collectCustomExercisesForSuggestion(
  exercises: ActiveExercisePreview[],
): ExerciseSuggestionPrefill[] {
  return exercises
    .filter((exercise) => exercise.isCustom)
    .map((exercise) => {
      const firstSet = exercise.sets[0];
      return {
        name: exercise.name,
        ...muscleGroupToSuggestionPrefill(exercise.customMuscleGroup),
        sets: exercise.sets.length > 0 ? exercise.sets.length : undefined,
        reps: firstSet?.targetReps ?? undefined,
        rest_sec: exercise.restSeconds ?? undefined,
      };
    });
}

export function buildExerciseSuggestionUrl(
  exercises: ExerciseSuggestionPrefill[],
  options?: { email?: string | null },
): string {
  const primary = exercises[0];
  if (!primary) {
    return CUSTOM_EXERCISE_SUGGESTION_URL;
  }

  const params = new URLSearchParams();
  params.set("name", primary.name);
  if (primary.coarse_group) {
    params.set("coarse_group", primary.coarse_group);
  }
  if (primary.primary_muscle_group) {
    params.set("primary_muscle_group", primary.primary_muscle_group);
  }
  if (primary.primary_muscles) {
    params.set("primary_muscles", primary.primary_muscles);
  }
  if (primary.movement) {
    params.set("movement", primary.movement);
  }
  if (primary.sets != null) {
    params.set("sets", String(primary.sets));
  }
  if (primary.reps != null) {
    params.set("reps", String(primary.reps));
  }
  if (primary.rest_sec != null) {
    params.set("rest_sec", String(primary.rest_sec));
  }
  if (options?.email?.trim()) {
    params.set("email", options.email.trim());
  }

  if (exercises.length > 1) {
    const extraNames = exercises
      .slice(1)
      .map((exercise) => exercise.name)
      .join(", ");
    params.set(
      "about",
      `Also used these custom exercises in the same workout: ${extraNames}`,
    );
  } else if (primary.about) {
    params.set("about", primary.about);
  }

  return `${CUSTOM_EXERCISE_SUGGESTION_URL}?${params.toString()}`;
}
