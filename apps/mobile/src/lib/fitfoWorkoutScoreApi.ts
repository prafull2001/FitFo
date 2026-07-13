import { fetchFitFoWorkoutScore } from "./api";
import { findPriorComparableWorkout } from "./workoutProgressInsights";
import { getCompletedWorkoutVolume } from "./fitfo";
import {
  computeFitFoWorkoutScore,
  type AthleteScoreContext,
  type FitFoWorkoutScore,
} from "./fitfoWorkoutScore";
import { scoreToLetterGrade } from "./workoutGrades";
import { sessionPersonalRecordCount } from "./workoutShareStats";
import type {
  ActiveExercisePreview,
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
} from "../types";

export async function resolveFitFoWorkoutScore(input: {
  accessToken?: string | null;
  exercises: ActiveExercisePreview[];
  durationSec: number;
  priorWorkouts?: readonly CompletedWorkoutRecord[];
  liftSnapshots?: readonly LiftLatestSetSnapshot[];
  title?: string;
  workoutId?: string | null;
  jobId?: string | null;
  workoutPlan?: CompletedWorkoutRecord["workout_plan"];
  athlete?: AthleteScoreContext;
}): Promise<FitFoWorkoutScore> {
  const priorWorkouts = input.priorWorkouts ?? [];
  const liftSnapshots = input.liftSnapshots ?? [];

  const fallback = () =>
    computeFitFoWorkoutScore({
      exercises: input.exercises,
      durationSec: input.durationSec,
      priorWorkouts,
      liftSnapshots,
      title: input.title,
      workoutId: input.workoutId,
      jobId: input.jobId,
      workoutPlan: input.workoutPlan,
      athlete: input.athlete,
    });

  if (!input.accessToken) {
    return fallback();
  }

  const tempWorkout = {
    exercises: input.exercises,
    title: input.title ?? "Workout",
    workout_plan: input.workoutPlan ?? null,
    completed_at: new Date().toISOString(),
    id: "temp",
  } as CompletedWorkoutRecord;
  const prior = findPriorComparableWorkout(tempWorkout, priorWorkouts);
  const priorTonnage = prior ? getCompletedWorkoutVolume(prior.exercises) : null;

  try {
    const response = await fetchFitFoWorkoutScore(input.accessToken, {
      title: input.title ?? "Workout",
      exercises: input.exercises,
      duration_sec: input.durationSec,
      workout_type: input.workoutPlan?.workout_type ?? null,
      prior_workout_count: priorWorkouts.length,
      prior_tonnage: priorTonnage,
      pr_count: sessionPersonalRecordCount(input.exercises, liftSnapshots),
      athlete: {
        goals: input.athlete?.goals ?? [],
        weight_lbs: input.athlete?.weightLbs ?? null,
        height_inches: input.athlete?.heightInches ?? null,
        experience_level: input.athlete?.experienceLevel ?? null,
        days_per_week: input.athlete?.daysPerWeek ?? null,
        age: input.athlete?.age ?? null,
        sex: input.athlete?.sex ?? null,
      },
    });

    return {
      score: response.score,
      letterGrade: scoreToLetterGrade(response.score),
      breakdown: response.breakdown,
      disclaimer: response.disclaimer,
      aiPowered: response.ai_powered,
    };
  } catch {
    return fallback();
  }
}
