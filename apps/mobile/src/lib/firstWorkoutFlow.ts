import AsyncStorage from "@react-native-async-storage/async-storage";

import { recommendTodayWorkoutFocus } from "./generateTodayWorkout";
import {
  createQuickStartRoutinePreview,
  generateQuickStartWorkout,
  summarizeQuickStartWorkout,
  type GeneratedQuickStartWorkout,
} from "./quickStart/workoutGenerator";
import { buildNextSessionRecommendation } from "./workoutSessionRecommendation";
import type { CompletedWorkoutRecord, SavedRoutinePreview } from "../types";

export type NextWorkoutOffer = {
  title: string;
  subtitle: string;
  preview: SavedRoutinePreview;
  generated: GeneratedQuickStartWorkout | null;
};

export function getFirstWorkoutPromptDismissedStorageKey(
  profileId: string,
): string {
  return `@fitfo:first-workout-prompt-dismissed:v1:${profileId}`;
}

export async function markFirstWorkoutPromptDismissed(
  profileId: string,
): Promise<void> {
  await AsyncStorage.setItem(
    getFirstWorkoutPromptDismissedStorageKey(profileId),
    "1",
  );
}

export async function isFirstWorkoutPromptDismissed(
  profileId: string,
): Promise<boolean> {
  return (
    (await AsyncStorage.getItem(
      getFirstWorkoutPromptDismissedStorageKey(profileId),
    )) === "1"
  );
}

export function buildActivationQuickWorkout(
  completedWorkouts: readonly Pick<
    CompletedWorkoutRecord,
    "title" | "workout_plan" | "completed_at"
  >[],
): GeneratedQuickStartWorkout {
  const focus = recommendTodayWorkoutFocus(completedWorkouts);
  return generateQuickStartWorkout({ workoutType: focus });
}

export function resolveNextWorkoutOffer(args: {
  completedWorkout: CompletedWorkoutRecord;
  allCompletedWorkouts: readonly CompletedWorkoutRecord[];
  savedWorkouts: readonly SavedRoutinePreview[];
}): NextWorkoutOffer {
  const recommendation = buildNextSessionRecommendation({
    completedWorkout: args.completedWorkout,
    savedWorkouts: args.savedWorkouts,
  });

  if (recommendation?.routinePreview?.workoutPlan) {
    return {
      title: recommendation.title,
      subtitle: recommendation.subtitle,
      preview: recommendation.routinePreview,
      generated: null,
    };
  }

  const generated = buildActivationQuickWorkout(args.allCompletedWorkouts);
  const summary = summarizeQuickStartWorkout(generated);
  const subtitle =
    recommendation?.subtitle ??
    `${summary.exerciseCount} exercises · ~${summary.estimatedMinutes} min`;

  return {
    title: generated.label,
    subtitle,
    preview: createQuickStartRoutinePreview(generated),
    generated,
  };
}
