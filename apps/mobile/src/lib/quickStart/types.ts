import type { CatalogExercise } from "../exerciseSubstitutions";
import type { MuscleGroup, WorkoutPlan } from "../../types";

export type QuickStartWorkoutType =
  | "push"
  | "pull"
  | "legs"
  | "upper"
  | "lower"
  | "anterior"
  | "posterior"
  | "full_body"
  | "core"
  | "chest_back"
  | "sharms"
  | "machines";

export interface QuickStartFocus {
  id: QuickStartWorkoutType;
  label: string;
}

export interface QuickStartExercisePick {
  slot: string;
  exercise: CatalogExercise;
}

export interface QuickStartCandidate {
  workoutType: QuickStartWorkoutType;
  label: string;
  muscleGroups: MuscleGroup[];
  estimatedMinutes: number;
  picks: QuickStartExercisePick[];
}

export interface GeneratedQuickStartWorkout extends QuickStartCandidate {
  exerciseIds: string[];
  plan: WorkoutPlan;
  signature: string;
}

export interface GeneratedWorkoutHistoryEntry {
  acceptedAt: number;
  signature: string;
}
