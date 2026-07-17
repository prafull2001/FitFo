import {
  getCompletedWorkoutVolume,
  isTimedWorkoutSet,
  normalizeExerciseKeyForLiftHistory,
} from "./fitfo";
import type {
  ActiveExercisePreview,
  CompletedWorkoutRecord,
  LiftLatestSetSnapshot,
} from "../types";

const DAY_MS = 1000 * 60 * 60 * 24;

function startOfLocalDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function getCompletedTime(record: CompletedWorkoutRecord): number {
  const time = new Date(record.completed_at).getTime();
  return Number.isFinite(time) ? time : 0;
}

function formatCompactVolume(value: number): string {
  const rounded = Math.round(value);
  if (rounded >= 1_000_000) {
    const millions = rounded / 1_000_000;
    return `${millions >= 10 ? Math.round(millions) : millions.toFixed(1)}M`;
  }
  if (rounded >= 1_000) {
    const thousands = rounded / 1_000;
    return `${thousands >= 10 ? Math.round(thousands) : thousands.toFixed(1)}k`;
  }
  return `${rounded}`;
}

export interface WeeklyProgressSnapshot {
  workoutCount: number;
  totalVolume: number;
}

export function getWeeklyProgressSnapshot(
  workouts: readonly CompletedWorkoutRecord[],
  options?: { nowMs?: number },
): { thisWeek: WeeklyProgressSnapshot; lastWeek: WeeklyProgressSnapshot } {
  const nowMs = options?.nowMs ?? Date.now();
  const startOfToday = startOfLocalDay(new Date(nowMs)).getTime();
  const thisWeekStart = startOfToday - 6 * DAY_MS;
  const lastWeekStart = startOfToday - 13 * DAY_MS;
  const lastWeekEnd = startOfToday - 7 * DAY_MS + (DAY_MS - 1);

  const empty = (): WeeklyProgressSnapshot => ({
    workoutCount: 0,
    totalVolume: 0,
  });

  const thisWeek = empty();
  const lastWeek = empty();

  for (const workout of workouts) {
    const time = getCompletedTime(workout);
    if (time === 0) {
      continue;
    }

    let bucket: WeeklyProgressSnapshot | null = null;
    if (time >= thisWeekStart && time <= nowMs) {
      bucket = thisWeek;
    } else if (time >= lastWeekStart && time <= lastWeekEnd) {
      bucket = lastWeek;
    }
    if (!bucket) {
      continue;
    }

    bucket.workoutCount += 1;
    bucket.totalVolume += getCompletedWorkoutVolume(workout.exercises ?? []);
  }

  return { thisWeek, lastWeek };
}

export type WeeklyProgressInsightKind =
  | "workout_count"
  | "volume_vs_last_week"
  | "streak";

export interface WeeklyProgressInsight {
  kind: WeeklyProgressInsightKind;
  message: string;
}

export function buildWeeklyProgressInsights(args: {
  allWorkouts: readonly CompletedWorkoutRecord[];
  streakDays?: number;
  nowMs?: number;
}): WeeklyProgressInsight[] {
  const { allWorkouts, streakDays = 0, nowMs } = args;
  const insights: WeeklyProgressInsight[] = [];
  const { thisWeek, lastWeek } = getWeeklyProgressSnapshot(allWorkouts, { nowMs });
  const workoutDelta = thisWeek.workoutCount - lastWeek.workoutCount;

  if (allWorkouts.length <= 1) {
    insights.push({
      kind: "workout_count",
      message: "First workout complete — your progress starts here.",
    });
  } else if (workoutDelta > 0) {
    insights.push({
      kind: "workout_count",
      message: `${thisWeek.workoutCount} workouts this week — ${workoutDelta} more than last week. Keep it going.`,
    });
  } else if (workoutDelta === 0 && thisWeek.workoutCount > 1) {
    insights.push({
      kind: "workout_count",
      message: `${thisWeek.workoutCount} workouts this week — you're matching last week's pace.`,
    });
  } else if (thisWeek.workoutCount === 1 && lastWeek.workoutCount === 0) {
    insights.push({
      kind: "workout_count",
      message: "First workout of the week logged. Great way to start.",
    });
  } else if (thisWeek.workoutCount > 0 && workoutDelta < 0) {
    const needed = lastWeek.workoutCount - thisWeek.workoutCount + 1;
    insights.push({
      kind: "workout_count",
      message: `${thisWeek.workoutCount} workouts this week. ${needed} more puts you ahead of last week.`,
    });
  }

  if (thisWeek.totalVolume > 0) {
    if (lastWeek.totalVolume > 0) {
      const deltaPct = Math.round(
        ((thisWeek.totalVolume - lastWeek.totalVolume) / lastWeek.totalVolume) * 100,
      );
      if (deltaPct >= 3) {
        insights.push({
          kind: "volume_vs_last_week",
          message: `Training volume is up ${deltaPct}% vs last week — real progress.`,
        });
      } else if (deltaPct >= 0) {
        insights.push({
          kind: "volume_vs_last_week",
          message: `You've moved ${formatCompactVolume(thisWeek.totalVolume)} lb this week and stayed on pace with last week.`,
        });
      }
    } else {
      insights.push({
        kind: "volume_vs_last_week",
        message: `You've already moved ${formatCompactVolume(thisWeek.totalVolume)} lb this week. Strong start.`,
      });
    }
  }

  if (streakDays >= 3) {
    insights.push({
      kind: "streak",
      message: `${streakDays}-day streak — consistency compounds.`,
    });
  } else if (streakDays === 2) {
    insights.push({
      kind: "streak",
      message: "2-day streak — you're building a habit.",
    });
  }

  return insights.slice(0, 3);
}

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

function toWeightLbs(weight: number, unit: "lb" | "kg" | null | undefined): number {
  return unit === "kg" ? weight * 2.20462 : weight;
}

function formatLoggedWeight(weight: number, unit: "lb" | "kg" | null | undefined): string {
  const safeUnit = unit ?? "lb";
  const displayWeight =
    safeUnit === "kg" ? Math.round(weight * 10) / 10 : Math.round(weight);
  return `${displayWeight} ${safeUnit}`;
}

function buildSnapshotLookup(
  snapshots: readonly LiftLatestSetSnapshot[],
): Map<string, LiftLatestSetSnapshot> {
  const lookup = new Map<string, LiftLatestSetSnapshot>();
  for (const row of snapshots) {
    lookup.set(`${row.exercise_key}:${row.set_position}`, row);
  }
  return lookup;
}

export interface SessionRepPrDetail {
  exerciseName: string;
  displayWeight: number;
  weightUnit: "lb" | "kg";
  reps: number;
  priorMaxReps: number;
}

export interface SessionWeightPrDetail {
  exerciseName: string;
  displayWeight: number;
  weightUnit: "lb" | "kg";
  reps: number;
  priorMaxWeightLbs: number;
}

export function findSessionRepPr(
  exercises: ActiveExercisePreview[],
  priorWorkouts: readonly CompletedWorkoutRecord[],
  liftSnapshots: readonly LiftLatestSetSnapshot[],
): SessionRepPrDetail | null {
  const maxReps = buildExerciseMaxRepsMap(priorWorkouts, liftSnapshots);
  let best: (SessionRepPrDetail & { repDelta: number }) | null = null;

  for (const exercise of exercises ?? []) {
    const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
    if (!exerciseKey) {
      continue;
    }

    for (const set of exercise.sets ?? []) {
      if (!set.completed || set.skipped || isTimedWorkoutSet(set)) {
        continue;
      }

      const reps = parseLoggedNumber(set.loggedReps);
      if (reps == null || reps <= 0) {
        continue;
      }

      const rounded = Math.round(reps);
      const priorMax = maxReps.get(exerciseKey) ?? 0;
      if (rounded <= priorMax) {
        continue;
      }

      const weight = parseLoggedNumber(set.loggedWeight);
      const candidate: SessionRepPrDetail & { repDelta: number } = {
        exerciseName: exercise.name,
        displayWeight: weight != null && weight > 0 ? weight : 0,
        weightUnit: set.weightUnit ?? "lb",
        reps: rounded,
        priorMaxReps: priorMax,
        repDelta: rounded - priorMax,
      };

      if (!best || candidate.repDelta > best.repDelta) {
        best = candidate;
      }
      maxReps.set(exerciseKey, Math.max(priorMax, rounded));
    }
  }

  if (!best) {
    return null;
  }

  const { repDelta: _repDelta, ...detail } = best;
  return detail;
}

function buildExerciseMaxPrWeightLbs(
  liftSnapshots: readonly LiftLatestSetSnapshot[],
): Map<string, number> {
  const maxByExercise = new Map<string, number>();
  for (const row of liftSnapshots) {
    const key = (row.exercise_key || "").trim().toLowerCase();
    if (!key) continue;
    const pr = Number(row.personal_record_weight_lbs) || 0;
    maxByExercise.set(key, Math.max(maxByExercise.get(key) ?? 0, pr));
  }
  return maxByExercise;
}

/** Best weight PR per exercise in this session (vs heaviest snapshot PR on that lift). */
export function listSessionWeightPrs(
  exercises: ActiveExercisePreview[],
  liftSnapshots: readonly LiftLatestSetSnapshot[],
): SessionWeightPrDetail[] {
  const priorMaxByExercise = buildExerciseMaxPrWeightLbs(liftSnapshots);
  const bestByExercise = new Map<string, SessionWeightPrDetail & { weightLbs: number }>();

  for (const exercise of exercises ?? []) {
    const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
    if (!exerciseKey) {
      continue;
    }
    const priorMaxWeightLbs = priorMaxByExercise.get(exerciseKey) ?? 0;

    for (const set of exercise.sets ?? []) {
      if (!set || !set.completed || set.skipped) {
        continue;
      }

      const weight = parseLoggedNumber(set.loggedWeight);
      const reps = parseLoggedNumber(set.loggedReps);
      if (weight == null || weight <= 0) {
        continue;
      }

      const weightLbs = toWeightLbs(weight, set.weightUnit);
      if (weightLbs <= priorMaxWeightLbs) {
        continue;
      }

      const roundedReps = reps != null && reps > 0 ? Math.round(reps) : set.targetReps ?? 0;
      const candidate: SessionWeightPrDetail & { weightLbs: number } = {
        exerciseName: exercise.name,
        displayWeight: weight,
        weightUnit: set.weightUnit ?? "lb",
        reps: Math.max(0, roundedReps),
        priorMaxWeightLbs,
        weightLbs,
      };

      const existing = bestByExercise.get(exerciseKey);
      if (!existing || candidate.weightLbs > existing.weightLbs) {
        bestByExercise.set(exerciseKey, candidate);
      }
    }
  }

  return Array.from(bestByExercise.values())
    .sort((a, b) => b.weightLbs - a.weightLbs)
    .map(({ weightLbs: _weightLbs, ...detail }) => detail);
}

export function findSessionWeightPr(
  exercises: ActiveExercisePreview[],
  liftSnapshots: readonly LiftLatestSetSnapshot[],
): SessionWeightPrDetail | null {
  const lookup = buildSnapshotLookup(liftSnapshots);
  let best: (SessionWeightPrDetail & { weightDelta: number }) | null = null;

  for (const exercise of exercises ?? []) {
    const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
    if (!exerciseKey) {
      continue;
    }

    for (let setIndex = 0; setIndex < (exercise.sets ?? []).length; setIndex += 1) {
      const set = exercise.sets?.[setIndex];
      if (!set || !set.completed || set.skipped) {
        continue;
      }

      const weight = parseLoggedNumber(set.loggedWeight);
      const reps = parseLoggedNumber(set.loggedReps);
      if (weight == null || weight <= 0) {
        continue;
      }

      const weightLbs = toWeightLbs(weight, set.weightUnit);
      const snapshot = lookup.get(`${exerciseKey}:${setIndex + 1}`);
      const priorMaxWeightLbs = snapshot?.personal_record_weight_lbs ?? 0;
      if (weightLbs <= priorMaxWeightLbs) {
        continue;
      }

      const roundedReps = reps != null && reps > 0 ? Math.round(reps) : set.targetReps ?? 0;
      const candidate: SessionWeightPrDetail & { weightDelta: number } = {
        exerciseName: exercise.name,
        displayWeight: weight,
        weightUnit: set.weightUnit ?? "lb",
        reps: Math.max(0, roundedReps),
        priorMaxWeightLbs,
        weightDelta: weightLbs - priorMaxWeightLbs,
      };

      if (!best || candidate.weightDelta > best.weightDelta) {
        best = candidate;
      }
    }
  }

  if (!best) {
    return null;
  }

  const { weightDelta: _weightDelta, ...detail } = best;
  return detail;
}

function buildPriorMaxWeightByExercise(
  priorWorkouts: readonly CompletedWorkoutRecord[],
): Map<string, number> {
  const maxWeightByExercise = new Map<string, number>();

  for (const workout of priorWorkouts) {
    for (const exercise of workout.exercises ?? []) {
      const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
      if (!exerciseKey) {
        continue;
      }

      for (const set of exercise.sets ?? []) {
        if (!set.completed || set.skipped) {
          continue;
        }

        const weight = parseLoggedNumber(set.loggedWeight);
        if (weight == null || weight <= 0) {
          continue;
        }

        const weightLbs = toWeightLbs(weight, set.weightUnit);
        maxWeightByExercise.set(
          exerciseKey,
          Math.max(maxWeightByExercise.get(exerciseKey) ?? 0, weightLbs),
        );
      }
    }
  }

  return maxWeightByExercise;
}

export function findSessionWeightPrFromPriorWorkouts(
  exercises: ActiveExercisePreview[],
  priorWorkouts: readonly CompletedWorkoutRecord[],
): SessionWeightPrDetail | null {
  const priorMaxWeightByExercise = buildPriorMaxWeightByExercise(priorWorkouts);
  let best: (SessionWeightPrDetail & { weightDelta: number }) | null = null;

  for (const exercise of exercises ?? []) {
    const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
    if (!exerciseKey) {
      continue;
    }

    for (const set of exercise.sets ?? []) {
      if (!set.completed || set.skipped) {
        continue;
      }

      const weight = parseLoggedNumber(set.loggedWeight);
      const reps = parseLoggedNumber(set.loggedReps);
      if (weight == null || weight <= 0) {
        continue;
      }

      const weightLbs = toWeightLbs(weight, set.weightUnit);
      const priorMaxWeightLbs = priorMaxWeightByExercise.get(exerciseKey) ?? 0;
      if (weightLbs <= priorMaxWeightLbs) {
        continue;
      }

      const roundedReps = reps != null && reps > 0 ? Math.round(reps) : set.targetReps ?? 0;
      const candidate: SessionWeightPrDetail & { weightDelta: number } = {
        exerciseName: exercise.name,
        displayWeight: weight,
        weightUnit: set.weightUnit ?? "lb",
        reps: Math.max(0, roundedReps),
        priorMaxWeightLbs,
        weightDelta: weightLbs - priorMaxWeightLbs,
      };

      if (!best || candidate.weightDelta > best.weightDelta) {
        best = candidate;
      }
    }
  }

  if (!best) {
    return null;
  }

  const { weightDelta: _weightDelta, ...detail } = best;
  return detail;
}

export function buildSessionProgressInsights(args: {
  workout: CompletedWorkoutRecord;
  priorWorkouts: readonly CompletedWorkoutRecord[];
}): WorkoutProgressInsight[] {
  const { workout, priorWorkouts } = args;
  const insights: WorkoutProgressInsight[] = [];

  const setCount = countLoggedSets(workout.exercises ?? []);
  if (setCount > 0) {
    insights.push({
      kind: "sets_completed",
      message: `You completed ${setCount} ${setCount === 1 ? "set" : "sets"} in this session.`,
    });
  }

  const priorComparable = findPriorComparableWorkout(workout, priorWorkouts);
  if (priorComparable) {
    const currentVolume = getCompletedWorkoutVolume(workout.exercises ?? []);
    const priorVolume = getCompletedWorkoutVolume(priorComparable.exercises ?? []);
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

  const repPr = findSessionRepPr(workout.exercises ?? [], priorWorkouts, []);
  const weightPr = findSessionWeightPrFromPriorWorkouts(
    workout.exercises ?? [],
    priorWorkouts,
  );

  if (repPr) {
    insights.push({
      kind: "rep_pr",
      message: formatRepPrMessage(repPr),
    });
  }
  if (weightPr) {
    insights.push({
      kind: "weight_pr",
      message: formatWeightPrMessage(weightPr),
    });
  }

  return insights;
}

export function formatRepPrMessage(detail: SessionRepPrDetail): string {
  const weightLabel =
    detail.displayWeight > 0
      ? formatLoggedWeight(detail.displayWeight, detail.weightUnit)
      : null;

  if (detail.priorMaxReps <= 0) {
    if (weightLabel) {
      return `You logged ${detail.reps} reps on ${detail.exerciseName} at ${weightLabel} — your first rep PR on this lift.`;
    }
    return `You logged ${detail.reps} reps on ${detail.exerciseName} — your first rep PR on this lift.`;
  }

  const delta = detail.reps - detail.priorMaxReps;
  if (weightLabel) {
    return `New rep PR on ${detail.exerciseName}: ${weightLabel} × ${detail.reps} reps — ${delta} more than your previous best of ${detail.priorMaxReps}.`;
  }
  return `New rep PR on ${detail.exerciseName}: ${detail.reps} reps — ${delta} more than your previous best of ${detail.priorMaxReps}.`;
}

export function formatWeightPrMessage(detail: SessionWeightPrDetail): string {
  const weightLabel = formatLoggedWeight(detail.displayWeight, detail.weightUnit);
  const priorWeight =
    detail.weightUnit === "kg"
      ? Math.round((detail.priorMaxWeightLbs / 2.20462) * 10) / 10
      : Math.round(detail.priorMaxWeightLbs);
  const priorLabel = formatLoggedWeight(priorWeight, detail.weightUnit);
  const repSuffix =
    detail.reps > 0 ? ` × ${detail.reps} ${detail.reps === 1 ? "rep" : "reps"}` : "";

  if (detail.priorMaxWeightLbs <= 0) {
    return `New weight PR on ${detail.exerciseName}: ${weightLabel}${repSuffix} — your heaviest logged set on this lift.`;
  }

  return `New weight PR on ${detail.exerciseName}: ${weightLabel}${repSuffix} — up from ${priorLabel}.`;
}

export function countLoggedSets(exercises: ActiveExercisePreview[] | null | undefined): number {
  return (exercises ?? []).reduce(
    (count, exercise) =>
      count +
      (exercise.sets ?? []).filter((set) => set.completed && !set.skipped).length,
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
    for (const exercise of workout.exercises ?? []) {
      const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
      if (!exerciseKey) {
        continue;
      }
      for (const set of exercise.sets ?? []) {
        if (!set.completed || set.skipped || isTimedWorkoutSet(set)) {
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

  for (const exercise of exercises ?? []) {
    const exerciseKey = normalizeExerciseKeyForLiftHistory(exercise.name);
    if (!exerciseKey) {
      continue;
    }

    for (const set of exercise.sets ?? []) {
      if (!set.completed || set.skipped || isTimedWorkoutSet(set)) {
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

  const setCount = countLoggedSets(workout.exercises ?? []);
  if (setCount > 0) {
    insights.push({
      kind: "sets_completed",
      message: `You completed ${setCount} ${setCount === 1 ? "set" : "sets"} today.`,
    });
  }

  const priorComparable = findPriorComparableWorkout(workout, priorWorkouts);
  if (priorComparable) {
    const currentVolume = getCompletedWorkoutVolume(workout.exercises ?? []);
    const priorVolume = getCompletedWorkoutVolume(priorComparable.exercises ?? []);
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

  const repPr = findSessionRepPr(workout.exercises ?? [], priorWorkouts, liftSnapshots);
  const weightPr = findSessionWeightPr(workout.exercises ?? [], liftSnapshots);

  if (repPr) {
    insights.push({
      kind: "rep_pr",
      message: formatRepPrMessage(repPr),
    });
  }
  if (weightPr) {
    insights.push({
      kind: "weight_pr",
      message: formatWeightPrMessage(weightPr),
    });
  }

  return insights;
}
