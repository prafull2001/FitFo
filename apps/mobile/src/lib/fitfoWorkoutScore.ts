import {
  countLoggedSets,
  findPriorComparableWorkout,
  getComparisonDayLabel,
  sessionHasNewRepRecord,
} from "./workoutProgressInsights";
import { getCompletedWorkoutVolume } from "./fitfo";
import { sessionPersonalRecordCount } from "./workoutShareStats";
import {
  readFitFoScoreBreakdownFromTags,
  readFitFoScoreFromTags,
  scoreToLetterGrade,
} from "./workoutGrades";
import type {
  ActiveExercisePreview,
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
  UserProfile,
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
  aiPowered?: boolean;
}

export interface AthleteScoreContext {
  goals?: string[];
  weightLbs?: number | null;
  heightInches?: number | null;
  experienceLevel?: string | null;
  daysPerWeek?: number | null;
  age?: number | null;
  sex?: string | null;
}

export interface SessionQualityMetrics {
  qualityIndex: number;
  atrocious: boolean;
  prCount: number;
  profileAlignmentBonus: number;
  completionRate: number;
}

export const FITFO_SCORE_DISCLAIMER =
  "FitFo Score uses AI to personalize your session rating based on your goals, body profile, and training history. It is an estimate, not medical advice and may not reflect how the session actually felt.";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
  const rirValues: number[] = [];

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

export function buildAthleteScoreContextFromProfile(
  profile?: UserProfile | null,
): AthleteScoreContext | undefined {
  const onboarding = profile?.onboarding;
  if (!onboarding) {
    return undefined;
  }
  return {
    goals: onboarding.goals ?? [],
    weightLbs: onboarding.weight_lbs ?? null,
    heightInches: onboarding.height_inches ?? null,
    experienceLevel: onboarding.experience_level ?? null,
    daysPerWeek: onboarding.days_per_week ?? null,
    age: onboarding.age ?? null,
    sex: onboarding.sex ?? null,
  };
}

function computeProfileAlignmentBonus(input: {
  athlete?: AthleteScoreContext;
  completionRate: number;
  durationMin: number;
  volumeDeltaPct: number | null;
}): number {
  const goals = new Set((input.athlete?.goals ?? []).map((goal) => goal.toLowerCase()));
  let bonus = 0;

  if (input.completionRate >= 0.85) {
    bonus += 1;
  }
  if (input.durationMin >= 25) {
    bonus += 0.5;
  }
  if (goals.has("build_muscle") || goals.has("get_stronger")) {
    if (input.volumeDeltaPct != null && input.volumeDeltaPct >= 0) {
      bonus += 1.5;
    } else if (input.completionRate >= 0.9) {
      bonus += 0.5;
    }
  }
  if (goals.has("lose_fat") && input.durationMin >= 30) {
    bonus += 1;
  }
  if (goals.has("improve_cardio") && input.durationMin >= 20) {
    bonus += 0.5;
  }
  if (input.athlete?.experienceLevel === "beginner" && input.completionRate >= 0.75) {
    bonus += 1;
  }

  return clamp(bonus, -1, 3);
}

export function buildSessionQualityMetrics(input: {
  exercises: readonly ActiveExercisePreview[];
  durationSec: number;
  priorWorkouts?: readonly CompletedWorkoutRecord[];
  workout?: CompletedWorkoutRecord;
  prCount?: number;
  athlete?: AthleteScoreContext;
}): SessionQualityMetrics {
  const { completed, skipped, rirValues } = countSetStats(input.exercises);
  const total = completed + skipped;
  const completionRate = total > 0 ? completed / total : 0;
  const durationMin = Math.max(0, input.durationSec / 60);
  const exerciseCount = input.exercises.length;
  const setCount = countLoggedSets(input.exercises);
  const prCount = input.prCount ?? 0;

  const atrocious =
    completed === 0 ||
    (completionRate < 0.35 && skipped >= 2) ||
    (durationMin < 6 && completed <= 2 && total > 0);

  const workout =
    input.workout ??
    buildTemporaryCompletedWorkout({
      exercises: [...input.exercises],
      title: "Workout",
    });
  const currentVolume = getCompletedWorkoutVolume(workout.exercises);
  const prior = findPriorComparableWorkout(workout, input.priorWorkouts ?? []);
  const priorVolume = prior ? getCompletedWorkoutVolume(prior.exercises) : null;
  const volumeDeltaPct =
    priorVolume != null && priorVolume > 0 && currentVolume > 0
      ? ((currentVolume - priorVolume) / priorVolume) * 100
      : null;

  let qualityIndex = 0;
  qualityIndex += completionRate * 0.34;
  qualityIndex += clamp(completed / 24, 0, 1) * 0.18;
  qualityIndex += clamp(durationMin / 55, 0, 1) * 0.14;
  qualityIndex += clamp(exerciseCount / 6, 0, 1) * 0.1;
  if (volumeDeltaPct != null) {
    if (volumeDeltaPct >= 8) {
      qualityIndex += 0.12;
    } else if (volumeDeltaPct >= 0) {
      qualityIndex += 0.08;
    } else if (volumeDeltaPct >= -12) {
      qualityIndex += 0.04;
    }
  }
  if (prCount > 0) {
    qualityIndex += Math.min(0.12, prCount * 0.05);
  }
  if (rirValues.length > 0) {
    const avgRir = rirValues.reduce((sum, value) => sum + value, 0) / rirValues.length;
    qualityIndex += clamp(1 - Math.abs(avgRir - 2) / 3, 0, 1) * 0.08;
  }

  return {
    qualityIndex: clamp(qualityIndex, 0, 1),
    atrocious,
    prCount,
    profileAlignmentBonus: computeProfileAlignmentBonus({
      athlete: input.athlete,
      completionRate,
      durationMin,
      volumeDeltaPct,
    }),
    completionRate,
  };
}

export function calibrateFitFoScore(
  rawScore: number,
  metrics: SessionQualityMetrics,
  aiAdjustment = 0,
): number {
  if (metrics.atrocious) {
    const score = 20 + metrics.qualityIndex * 16 + rawScore * 0.05 + aiAdjustment;
    return Math.round(clamp(score, 15, 39));
  }

  const sweetSpot = 75 + metrics.qualityIndex * 14;
  const rawNudge = (rawScore - 55) * 0.06;
  const prBonus = Math.min(3, metrics.prCount);
  const total =
    sweetSpot + rawNudge + prBonus + metrics.profileAlignmentBonus + aiAdjustment;
  return Math.round(clamp(total, 40, 97));
}

function scaleBreakdownToScore(
  breakdown: FitFoScoreBreakdownItem[],
  targetTotal: number,
): FitFoScoreBreakdownItem[] {
  const rawTotal = breakdown.reduce((sum, item) => sum + item.points, 0);
  if (rawTotal <= 0) {
    return breakdown;
  }
  const scale = targetTotal / rawTotal;
  let running = 0;
  return breakdown.map((item, index) => {
    if (index === breakdown.length - 1) {
      return {
        ...item,
        points: Math.max(0, Math.min(item.maxPoints, targetTotal - running)),
      };
    }
    const nextPoints = Math.max(0, Math.min(item.maxPoints, Math.round(item.points * scale)));
    running += nextPoints;
    return { ...item, points: nextPoints };
  });
}

function scoreCompletion(completed: number, skipped: number): FitFoScoreBreakdownItem {
  const maxPoints = 20;
  const total = completed + skipped;
  if (total <= 0) {
    return {
      id: "completion",
      label: "Set completion",
      description: "No sets logged.",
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
        ? `${completed} done, ${skipped} skipped.`
        : `${completed} sets logged.`,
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
          ? "Building your comparison baseline."
          : "No prior session to compare.",
      points: 12,
      maxPoints,
    };
  }

  const priorVolume = getCompletedWorkoutVolume(prior.exercises);
  if (priorVolume <= 0) {
    return {
      id: "volume_progress",
      label: "Volume progress",
      description: "Prior session had no volume.",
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
    description: `Tonnage ${direction}.`,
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
      description: "No new PRs logged.",
      points: 8,
      maxPoints,
    };
  }

  const points = clamp(8 + prCount * 5 + (hasRepPr ? 4 : 0), 8, maxPoints);
  return {
    id: "records",
    label: "Personal records",
    description:
      prCount > 0
        ? `${prCount} new weight PR${prCount === 1 ? "" : "s"}${hasRepPr ? ", plus rep progress" : ""}.`
        : "New rep records logged.",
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
      description: "Effort inferred from completed work.",
      points: 10,
      maxPoints,
    };
  }

  const avgRir = rirValues.reduce((sum, value) => sum + value, 0) / rirValues.length;
  const loggingCoverage = rirValues.length / completed;
  const effortFit = 20 - Math.abs(avgRir - 2) * 3.5;
  const coverageBonus = loggingCoverage >= 0.5 ? 2 : 0;
  const points = clamp(Math.round(effortFit + coverageBonus), 6, maxPoints);

  const effortLabel =
    avgRir <= 1
      ? "High effort"
      : avgRir <= 2.5
        ? "Solid effort"
        : avgRir <= 3.5
          ? "Moderate effort"
          : "Light effort";

  return {
    id: "intensity",
    label: "Training intensity",
    description: `Avg RIR ${avgRir.toFixed(1)}. ${effortLabel}.`,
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
    description: `${exerciseCount} exercises, ${setCount} sets, ${Math.max(1, Math.round(durationSec / 60))} min.`,
    points: clamp(points, 0, maxPoints),
    maxPoints,
  };
}

function scorePersonalization(
  athlete: AthleteScoreContext | undefined,
  metrics: SessionQualityMetrics,
  note?: string,
): FitFoScoreBreakdownItem {
  const maxPoints = 8;
  const goalLabel = athlete?.goals?.[0]?.replace(/_/g, " ") ?? "your goals";
  const description =
    note?.trim() ||
    `Adjusted for ${goalLabel}, training history, and session context.`;

  return {
    id: "personalization",
    label: "AI personalization",
    description,
    points: clamp(Math.round(4 + metrics.profileAlignmentBonus), 0, maxPoints),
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
  athlete?: AthleteScoreContext;
  aiAdjustment?: number;
  personalizationNote?: string;
  aiPowered?: boolean;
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
  const prCount = sessionPersonalRecordCount(input.exercises, liftSnapshots);
  const metrics = buildSessionQualityMetrics({
    exercises: input.exercises,
    durationSec: input.durationSec,
    priorWorkouts,
    workout,
    prCount,
    athlete: input.athlete,
  });

  const breakdown = [
    scoreCompletion(completed, skipped),
    scoreVolumeProgress(workout, priorWorkouts),
    scorePersonalRecords(input.exercises, priorWorkouts, liftSnapshots),
    scoreTrainingIntensity(rirValues, completed),
    scoreConsistency(workout, input.durationSec, priorWorkouts),
    scorePersonalization(input.athlete, metrics, input.personalizationNote),
  ];

  const rawScore = breakdown.reduce((sum, item) => sum + item.points, 0);
  const calibrated = calibrateFitFoScore(
    rawScore,
    metrics,
    input.aiAdjustment ?? 0,
  );
  const scaledBreakdown = scaleBreakdownToScore(breakdown, calibrated);

  return {
    score: calibrated,
    letterGrade: scoreToLetterGrade(calibrated),
    breakdown: scaledBreakdown,
    disclaimer: FITFO_SCORE_DISCLAIMER,
    aiPowered: input.aiPowered ?? false,
  };
}

export function recomputeFitFoWorkoutScoreForRecord(
  workout: CompletedWorkoutRecord,
  priorWorkouts: readonly CompletedWorkoutRecord[],
  liftSnapshots: readonly LiftLatestSetSnapshot[] = [],
  durationSec?: number,
  athlete?: AthleteScoreContext,
): FitFoWorkoutScore {
  const storedScore = readFitFoScoreFromTags(workout.tags);
  const storedBreakdown = readFitFoScoreBreakdownFromTags(workout.tags);
  if (storedScore != null && storedBreakdown?.length) {
    return {
      score: storedScore,
      letterGrade: scoreToLetterGrade(storedScore),
      breakdown: storedBreakdown,
      disclaimer: FITFO_SCORE_DISCLAIMER,
      aiPowered: workout.tags?.includes("fitfo_score_ai") ?? false,
    };
  }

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
    athlete,
  });
}

export function resolveFitFoWorkoutScoreFromRecord(
  workout: CompletedWorkoutRecord,
  priorWorkouts: readonly CompletedWorkoutRecord[],
  liftSnapshots: readonly LiftLatestSetSnapshot[] = [],
  durationSec?: number,
  profile?: UserProfile | null,
): FitFoWorkoutScore {
  return recomputeFitFoWorkoutScoreForRecord(
    workout,
    priorWorkouts,
    liftSnapshots,
    durationSec,
    buildAthleteScoreContextFromProfile(profile),
  );
}
