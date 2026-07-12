import type { Cursor } from "../components/workout/workoutUtils";
import type { ActiveExercisePreview } from "../types";
import { exercisesShareSuperset } from "./supersetUtils";
import type { WorkoutContext } from "./chat";

export type CoachSetRecommendationIntent =
  | { kind: "next_set" }
  | {
      kind: "exercise_transition";
      completedExercise: string;
      nextExercise: string;
    }
  | { kind: "none" };

export function resolveCoachSetRecommendationIntent(input: {
  exercises: ActiveExercisePreview[];
  loggedCursor: Cursor;
  nextCursor: Cursor | null;
}): CoachSetRecommendationIntent {
  const { exercises, loggedCursor, nextCursor } = input;
  const loggedExercise = exercises[loggedCursor.exerciseIndex];
  if (!loggedExercise) {
    return { kind: "none" };
  }

  const wasLastSetOfExercise =
    loggedCursor.setIndex === loggedExercise.sets.length - 1;

  if (!wasLastSetOfExercise) {
    return { kind: "next_set" };
  }

  if (!nextCursor) {
    return { kind: "none" };
  }

  if (nextCursor.exerciseIndex === loggedCursor.exerciseIndex) {
    return { kind: "next_set" };
  }

  if (
    exercisesShareSuperset(
      exercises,
      loggedCursor.exerciseIndex,
      nextCursor.exerciseIndex,
    )
  ) {
    return { kind: "next_set" };
  }

  const nextExercise = exercises[nextCursor.exerciseIndex];
  if (!nextExercise?.name?.trim()) {
    return { kind: "none" };
  }

  return {
    kind: "exercise_transition",
    completedExercise: loggedExercise.name,
    nextExercise: nextExercise.name,
  };
}

export function hasPendingSetOnFocusExercise(
  workout: WorkoutContext | null | undefined,
): boolean {
  if (!workout || workout.workout_complete) {
    return false;
  }

  if (workout.has_pending_set_on_focus_exercise != null) {
    return workout.has_pending_set_on_focus_exercise;
  }

  if (!workout.current_exercise_index || !workout.exercises?.length) {
    return false;
  }

  const focusExercise = workout.exercises[workout.current_exercise_index - 1];
  if (!focusExercise) {
    return false;
  }

  const plannedSets = focusExercise.sets ?? null;
  const completedSets = focusExercise.sets_completed ?? 0;
  if (plannedSets != null && completedSets >= plannedSets) {
    return false;
  }

  const currentSetNumber = workout.current_set_number;
  if (currentSetNumber == null) {
    return false;
  }

  return plannedSets == null || currentSetNumber <= plannedSets;
}

function buildRecommendationMessage(intent: CoachSetRecommendationIntent): string | null {
  if (intent.kind === "none") {
    return null;
  }

  if (intent.kind === "exercise_transition") {
    return (
      `I just finished ${intent.completedExercise}. Based on my session snapshot, ` +
      `what weight and reps should I start with on ${intent.nextExercise} set 1? ` +
      "Give one concrete recommendation."
    );
  }

  return (
    "I just logged a set. Based on my last two completed sets, set number, and RIR trend in " +
    "the session snapshot, what weight and reps should I hit on the very next working set? " +
    "Give one concrete recommendation. If weight goes up, reps must stay the same or go down, never up."
  );
}

export function buildCoachSetRecommendationRequest(intent: CoachSetRecommendationIntent): {
  message: string;
} | null {
  const message = buildRecommendationMessage(intent);
  if (!message) {
    return null;
  }
  return { message };
}
