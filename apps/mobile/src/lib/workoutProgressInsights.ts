import {
  getCompletedWorkoutVolume,
  normalizeExerciseKeyForLiftHistory,
} from "./fitfo";
import { sessionHasNewPersonalRecord } from "./workoutShareStats";
import type {
  ActiveExercisePreview,
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
} from "../types";

export type WorkoutProgressInsightKind =
  | "sets_completed"
  | "volume_vs_previous"
  | "weight_pr"
  | "rep_pr";

export interface WorkoutProgressInsight {
  kind: WorkoutProgressInsightKind;
  message: string;
}

function parseLoggedNumber(value: string): number | null {
  const parsed = Number.parseFloat(value.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

export function countLoggedSets(exercises: ActiveExercisePreview[]): number {
  return exercises.reduce(
    (count, exercise) =>
      count +
      exercise.sets.filter((set) => set.completed && !set.skipped).length,
    0,
  );
}

/** Stable key for matching pull day → pull day, same import, etc. */
export function getWorkoutComparisonKey(
  record: CompletedWorkoutRecord,
): string | null {
  const planType = record.workout_plan?.workout_type?.trim().toLowerCase();
  if (
    planType &&
    planType !== "custom" &&
    planType !== "general" &&
    planType !== "unknown"
  ) {
    return `type:${planType}`;
  }

  const title = record.title?.trim().toLowerCase() ?? "";
  const dayPatterns: Array<[string, RegExp]> = [
    ["pull", /\bpull\b/],
    ["push", /\bpush\b/],
    ["legs", /\blegs?\b/],
    ["upper", /\bupper\b/],
    ["lower", /\blower\b/],
    ["full body", /\bfull[-\s]?body\b/],
  ];
  for (const [label, pattern] of dayPatterns) {
    if (pattern.test(title)) {
      return `day:${label}`;
    }
  }

  if (record.workout_id) {
    return `workout:${record.workout_id}`;
  }
  if (record.job_id) {
    return `job:${record.job_id}`;
  }

  const normalizedTitle = title
    .replace(/\bweek\s+\d+\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (normalizedTitle.length >= 4) {
    return `title:${normalizedTitle}`;
  }

  return null;
}

export function getComparisonDayLabel(workout: CompletedWorkoutRecord): string {
  const key = getWorkoutComparisonKey(workout);
  if (!key) {
    return "your last session";
  }
  if (key === "day:pull" || key === "type:pull") {
    return "last pull day";
  }
  if (key === "day:push" || key === "type:push") {
    return "last push day";
  }
  if (key === "day:legs" || key === "type:legs") {
    return "last leg day";
  }
  if (key === "day:upper" || key === "type:upper") {
    return "last upper day";
  }
  if (key === "day:lower" || key === "type:lower") {
    return "last lower day";
  }
  if (key.startsWith("title:")) {
    return "last time you ran this workout";
  }
  return "your last session";
}

export function findPriorComparableWorkout(
  current: CompletedWorkoutRecord,
  priorWorkouts: readonly CompletedWorkoutRecord[],
): CompletedWorkoutRecord | null {
  const key = getWorkoutComparisonKey(current);
  if (!key) {
    return null;
  }

  const currentTime = new Date(current.completed_at).getTime();
  const matches = priorWorkouts
    .filter((workout) => workout.id !== current.id)
    .filter((workout) => getWorkoutComparisonKey(workout) === key)
    .filter((workout) => {
      const time = new Date(workout.completed_at).getTime();
      return Number.isFinite(time) && time < currentTime;
    })
    .sort(
      (left, right) =>
        new Date(right.completed_at).getTime() -
        new Date(left.completed_at).getTime(),
    );

  return matches[0] ?? null;
}

function buildExerciseMaxRepsMap(
  priorWorkouts: readonly CompletedWorkoutRecord[],
  liftSnapshots: readonly LiftLatestSetSnapshot[],
): Map<string, number> {
  const maxReps = new Map<string, number>();

  const bump = (exerciseKey: string, reps: number) => {
    if (reps > 0) {
      maxReps.set(exerciseKey, Math.max(maxReps.get(exerciseKey) ?? 0, reps));
    }
  };

  for (const workout of priorWorkouts) {
    for (const exercise of workout.exercises) {
      const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
      if (!exerciseKey) {
        continue;
      }
      for (const set of exercise.sets) {
        if (!set.completed || set.skipped) {
          continue;
        }
        const reps = parseLoggedNumber(set.loggedReps);
        if (reps != null) {
          bump(exerciseKey, Math.round(reps));
        }
      }
    }
  }

  for (const snapshot of liftSnapshots) {
    if (snapshot.reps != null) {
      bump(snapshot.exercise_key, snapshot.reps);
    }
    if (snapshot.personal_record_reps != null) {
      bump(snapshot.exercise_key, snapshot.personal_record_reps);
    }
  }

  return maxReps;
}

export function sessionHasNewRepRecord(
  exercises: ActiveExercisePreview[],
  priorWorkouts: readonly CompletedWorkoutRecord[],
  liftSnapshots: readonly LiftLatestSetSnapshot[],
): boolean {
  const maxReps = buildExerciseMaxRepsMap(priorWorkouts, liftSnapshots);

  for (const exercise of exercises) {
    const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
    if (!exerciseKey) {
      continue;
    }

    for (const set of exercise.sets) {
      if (!set.completed || set.skipped) {
        continue;
      }

      const reps = parseLoggedNumber(set.loggedReps);
      if (reps == null || reps <= 0) {
        continue;
      }

      const rounded = Math.round(reps);
      const priorMax = maxReps.get(exerciseKey) ?? 0;
      if (rounded > priorMax) {
        return true;
      }
      maxReps.set(exerciseKey, Math.max(priorMax, rounded));
    }
  }

  return false;
}

export function buildWorkoutProgressInsights(args: {
  workout: CompletedWorkoutRecord;
  priorWorkouts: readonly CompletedWorkoutRecord[];
  liftSnapshots?: readonly LiftLatestSetSnapshot[];
}): WorkoutProgressInsight[] {
  const { workout, priorWorkouts, liftSnapshots = [] } = args;
  const insights: WorkoutProgressInsight[] = [];

  const setCount = countLoggedSets(workout.exercises);
  if (setCount > 0) {
    insights.push({
      kind: "sets_completed",
      message: `You completed ${setCount} ${setCount === 1 ? "set" : "sets"} today.`,
    });
  }

  const priorComparable = findPriorComparableWorkout(workout, priorWorkouts);
  if (priorComparable) {
    const currentVolume = getCompletedWorkoutVolume(workout.exercises);
    const priorVolume = getCompletedWorkoutVolume(priorComparable.exercises);
    if (currentVolume > 0 && priorVolume > 0) {
      const deltaPct = Math.round(
        ((currentVolume - priorVolume) / priorVolume) * 100,
      );
      if (deltaPct >= 3) {
        insights.push({
          kind: "volume_vs_previous",
          message: `You did ${deltaPct}% more volume than ${getComparisonDayLabel(workout)}.`,
        });
      }
    }
  }

  const hasWeightPr = sessionHasNewPersonalRecord(
    workout.exercises,
    liftSnapshots,
  );
  const hasRepPr = sessionHasNewRepRecord(
    workout.exercises,
    priorWorkouts,
    liftSnapshots,
  );

  if (hasRepPr) {
    insights.push({
      kind: "rep_pr",
      message: "You hit a new rep PR.",
    });
  }
  if (hasWeightPr) {
    insights.push({
      kind: "weight_pr",
      message: "You hit a new weight PR.",
    });
  }

  return insights;
}
