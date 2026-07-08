import {
  countLoggedSets,
  findPriorComparableWorkout,
  getComparisonDayLabel,
  sessionHasNewRepRecord,
} from "./workoutProgressInsights";
import {
  getCompletedWorkoutVolume,
} from "./fitfo";
import {
  sessionPersonalRecordCount,
} from "./workoutShareStats";
import { scoreToLetterGrade } from "./workoutGrades";
import type {
  ActiveExercisePreview,
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
} from "../types";

export interface FitFoScoreBreakdownItem {
  id: string;
  label: string;
  description: string;
  points: number;
  maxPoints: number;
}

export interface FitFoWorkoutScore {
  score: number;
  letterGrade: ReturnType<typeof scoreToLetterGrade>;
  breakdown: FitFoScoreBreakdownItem[];
  disclaimer: string;
}

export const FITFO_SCORE_DISCLAIMER =
  "FitFo Score is an estimate based on your logged sets, effort, and recent training history. It is not medical advice and may not reflect how the session actually felt.";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseLoggedNumber(value: string): number | null {
  const parsed = Number.parseFloat(String(value ?? "").trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function parseRir(value: string | null | undefined): number | null {
  if (value == null || value.trim() === "") {
    return null;
  }
  const parsed = Number.parseFloat(value.trim());
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function countSetStats(exercises: readonly ActiveExercisePreview[]) {
  let completed = 0;
  let skipped = 0;
  let rirValues: number[] = [];

  for (const exercise of exercises) {
    for (const set of exercise.sets) {
      if (set.skipped) {
        skipped += 1;
        continue;
      }
      if (set.completed) {
        completed += 1;
        const rir = parseRir(set.rir);
        if (rir != null && !set.isWarmup) {
          rirValues.push(rir);
        }
      }
    }
  }

  return { completed, skipped, rirValues };
}

function averageRecentVolume(
  priorWorkouts: readonly CompletedWorkoutRecord[],
  limit = 8,
): number | null {
  const volumes = priorWorkouts
    .slice(0, limit)
    .map((workout) => getCompletedWorkoutVolume(workout.exercises))
    .filter((volume) => volume > 0);
  if (volumes.length === 0) {
    return null;
  }
  return volumes.reduce((sum, volume) => sum + volume, 0) / volumes.length;
}

function scoreCompletion(completed: number, skipped: number): FitFoScoreBreakdownItem {
  const maxPoints = 20;
  const total = completed + skipped;
  if (total <= 0) {
    return {
      id: "completion",
      label: "Set completion",
      description: "No completed sets were logged in this session.",
      points: 0,
      maxPoints,
    };
  }

  const completionRate = completed / total;
  const skipPenalty = Math.min(8, skipped * 2);
  const points = clamp(Math.round(completionRate * maxPoints - skipPenalty), 0, maxPoints);

  return {
    id: "completion",
    label: "Set completion",
    description:
      skipped > 0
        ? `${completed} sets completed with ${skipped} skipped.`
        : `${completed} working sets logged cleanly.`,
    points,
    maxPoints,
  };
}

function scoreVolumeProgress(
  workout: CompletedWorkoutRecord,
  priorWorkouts: readonly CompletedWorkoutRecord[],
): FitFoScoreBreakdownItem {
  const maxPoints = 25;
  const currentVolume = getCompletedWorkoutVolume(workout.exercises);
  const prior = findPriorComparableWorkout(workout, priorWorkouts);

  if (!prior || currentVolume <= 0) {
    return {
      id: "volume_progress",
      label: "Volume progress",
      description:
        priorWorkouts.length === 0
          ? "Not enough history yet to compare progressive overload."
          : "No comparable prior session found for volume progression.",
      points: 12,
      maxPoints,
    };
  }

  const priorVolume = getCompletedWorkoutVolume(prior.exercises);
  if (priorVolume <= 0) {
    return {
      id: "volume_progress",
      label: "Volume progress",
      description: "Prior comparable session had no logged volume to benchmark against.",
      points: 12,
      maxPoints,
    };
  }

  const deltaPct = ((currentVolume - priorVolume) / priorVolume) * 100;
  const comparisonLabel = getComparisonDayLabel(workout);
  let points = 12;

  if (deltaPct >= 12) {
    points = 25;
  } else if (deltaPct >= 5) {
    points = 22;
  } else if (deltaPct >= 0) {
    points = 18;
  } else if (deltaPct >= -8) {
    points = 14;
  } else if (deltaPct >= -18) {
    points = 8;
  } else {
    points = 4;
  }

  const direction =
    deltaPct > 0
      ? `up ${Math.abs(deltaPct).toFixed(0)}% vs ${comparisonLabel}`
      : deltaPct < 0
        ? `down ${Math.abs(deltaPct).toFixed(0)}% vs ${comparisonLabel}`
        : `matched ${comparisonLabel}`;

  return {
    id: "volume_progress",
    label: "Volume progress",
    description: `Total tonnage was ${direction}.`,
    points,
    maxPoints,
  };
}

function scorePersonalRecords(
  exercises: readonly ActiveExercisePreview[],
  priorWorkouts: readonly CompletedWorkoutRecord[],
  liftSnapshots: readonly LiftLatestSetSnapshot[],
): FitFoScoreBreakdownItem {
  const maxPoints = 20;
  const prCount = sessionPersonalRecordCount(exercises, liftSnapshots);
  const hasRepPr = sessionHasNewRepRecord(exercises, priorWorkouts, liftSnapshots);

  if (prCount <= 0 && !hasRepPr) {
    return {
      id: "records",
      label: "Personal records",
      description: "No new weight or rep records were detected this session.",
      points: 6,
      maxPoints,
    };
  }

  const points = clamp(8 + prCount * 6 + (hasRepPr ? 4 : 0), 8, maxPoints);
  return {
    id: "records",
    label: "Personal records",
    description:
      prCount > 0
        ? `You hit ${prCount} new weight PR${prCount === 1 ? "" : "s"}${hasRepPr ? " plus rep progress" : ""}.`
        : "You pushed rep records on at least one lift.",
    points,
    maxPoints,
  };
}

function scoreTrainingIntensity(rirValues: number[], completed: number): FitFoScoreBreakdownItem {
  const maxPoints = 20;

  if (rirValues.length === 0 || completed <= 0) {
    return {
      id: "intensity",
      label: "Training intensity",
      description:
        "No RIR was logged, so effort was estimated neutrally. Logging RIR improves this score.",
      points: 10,
      maxPoints,
    };
  }

  const avgRir = rirValues.reduce((sum, value) => sum + value, 0) / rirValues.length;
  const loggingCoverage = rirValues.length / completed;
  const targetRir = 2;
  const effortFit = 20 - Math.abs(avgRir - targetRir) * 3.5;
  const coverageBonus = loggingCoverage >= 0.5 ? 2 : 0;
  const points = clamp(Math.round(effortFit + coverageBonus), 6, maxPoints);

  const effortLabel =
    avgRir <= 1
      ? "high-intensity work"
      : avgRir <= 2.5
        ? "solid working-set effort"
        : avgRir <= 3.5
          ? "moderate effort"
          : "lighter effort";

  return {
    id: "intensity",
    label: "Training intensity",
    description: `Average RIR was ${avgRir.toFixed(1)} across logged sets — ${effortLabel}.`,
    points,
    maxPoints,
  };
}

function scoreConsistency(
  workout: CompletedWorkoutRecord,
  durationSec: number,
  priorWorkouts: readonly CompletedWorkoutRecord[],
): FitFoScoreBreakdownItem {
  const maxPoints = 15;
  const currentVolume = getCompletedWorkoutVolume(workout.exercises);
  const baseline = averageRecentVolume(priorWorkouts);
  const exerciseCount = workout.exercises.length;
  const setCount = countLoggedSets(workout.exercises);

  let points = 8;

  if (durationSec >= 20 * 60 && setCount >= 8) {
    points += 3;
  } else if (durationSec >= 12 * 60 && setCount >= 5) {
    points += 2;
  } else if (durationSec < 8 * 60 && setCount <= 3) {
    points -= 2;
  }

  if (exerciseCount >= 4) {
    points += 2;
  } else if (exerciseCount >= 2) {
    points += 1;
  }

  if (baseline != null && currentVolume > 0) {
    const ratio = currentVolume / baseline;
    if (ratio >= 0.75 && ratio <= 1.35) {
      points += 2;
    } else if (ratio < 0.5) {
      points -= 2;
    }
  } else if (setCount >= 6) {
    points += 1;
  }

  return {
    id: "consistency",
    label: "Session consistency",
    description: `${exerciseCount} exercises and ${setCount} logged sets over ${Math.max(1, Math.round(durationSec / 60))} minutes compared with your recent training pattern.`,
    points: clamp(points, 0, maxPoints),
    maxPoints,
  };
}

export function buildTemporaryCompletedWorkout(input: {
  exercises: ActiveExercisePreview[];
  title: string;
  workoutId?: string | null;
  jobId?: string | null;
  workoutPlan?: CompletedWorkoutRecord["workout_plan"];
  completedAt?: string;
}): CompletedWorkoutRecord {
  return {
    id: "temp-score",
    user_id: "",
    workout_id: input.workoutId ?? null,
    job_id: input.jobId ?? null,
    source_url: null,
    title: input.title,
    description: null,
    summary: null,
    exercises: input.exercises,
    workout_plan: input.workoutPlan ?? null,
    notes: null,
    calories: null,
    difficulty: null,
    tags: [],
    average_rest_seconds: null,
    started_at: null,
    completed_at: input.completedAt ?? new Date().toISOString(),
    created_at: null,
    updated_at: null,
  };
}

export function computeFitFoWorkoutScore(input: {
  exercises: ActiveExercisePreview[];
  durationSec: number;
  priorWorkouts?: readonly CompletedWorkoutRecord[];
  liftSnapshots?: readonly LiftLatestSetSnapshot[];
  title?: string;
  workoutId?: string | null;
  jobId?: string | null;
  workoutPlan?: CompletedWorkoutRecord["workout_plan"];
  completedAt?: string;
}): FitFoWorkoutScore {
  const priorWorkouts = input.priorWorkouts ?? [];
  const liftSnapshots = input.liftSnapshots ?? [];
  const workout = buildTemporaryCompletedWorkout({
    exercises: input.exercises,
    title: input.title ?? "Workout",
    workoutId: input.workoutId,
    jobId: input.jobId,
    workoutPlan: input.workoutPlan,
    completedAt: input.completedAt,
  });

  const { completed, skipped, rirValues } = countSetStats(input.exercises);
  const breakdown = [
    scoreCompletion(completed, skipped),
    scoreVolumeProgress(workout, priorWorkouts),
    scorePersonalRecords(input.exercises, priorWorkouts, liftSnapshots),
    scoreTrainingIntensity(rirValues, completed),
    scoreConsistency(workout, input.durationSec, priorWorkouts),
  ];

  const rawScore = breakdown.reduce((sum, item) => sum + item.points, 0);
  const score = clamp(Math.round(rawScore), 0, 100);

  return {
    score,
    letterGrade: scoreToLetterGrade(score),
    breakdown,
    disclaimer: FITFO_SCORE_DISCLAIMER,
  };
}

export function recomputeFitFoWorkoutScoreForRecord(
  workout: CompletedWorkoutRecord,
  priorWorkouts: readonly CompletedWorkoutRecord[],
  liftSnapshots: readonly LiftLatestSetSnapshot[] = [],
  durationSec?: number,
): FitFoWorkoutScore {
  const duration =
    durationSec ??
    (workout.started_at
      ? Math.max(
          60,
          Math.round(
            (new Date(workout.completed_at).getTime() -
              new Date(workout.started_at).getTime()) /
              1000,
          ),
        )
      : 45 * 60);

  return computeFitFoWorkoutScore({
    exercises: workout.exercises,
    durationSec: duration,
    priorWorkouts: priorWorkouts.filter((row) => row.id !== workout.id),
    liftSnapshots,
    title: workout.title,
    workoutId: workout.workout_id,
    jobId: workout.job_id,
    workoutPlan: workout.workout_plan,
    completedAt: workout.completed_at,
  });
}
