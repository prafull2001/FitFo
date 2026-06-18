import type { WorkoutContext, WorkoutExerciseContext, WorkoutLoggedSetContext, WorkoutRecentCompletedSetContext } from "./chat";
import { buildSuggestedNextSetSummary } from "./coachProgression";
import type {
  ActiveExercisePreview,
  ActiveSessionPreview,
  ActiveSetPreview,
} from "../types";
import type { Cursor } from "../components/workout/workoutUtils";
import type { Progress } from "../components/workout/workoutUtils";

function formatSetLoggedSummary(
  set: ActiveSetPreview,
  defaultWeightUnit: "lb" | "kg",
): string | null {
  const weight = set.loggedWeight.trim();
  const reps = set.loggedReps.trim();
  if (!weight && !reps) return null;

  const parts: string[] = [];
  if (weight) {
    parts.push(`${weight} ${set.weightUnit ?? defaultWeightUnit}`);
  }
  if (reps) {
    parts.push(set.targetDurationSec != null ? `${reps}s` : `${reps} reps`);
  }
  if (set.rir?.trim()) {
    parts.push(`${set.rir.trim()} RIR`);
  }
  if (set.notes?.trim()) {
    parts.push(set.notes.trim());
  }
  return parts.join(" · ") || null;
}

function toLoggedSetContext(
  set: ActiveSetPreview,
  setNumber: number,
  defaultWeightUnit: "lb" | "kg",
): WorkoutLoggedSetContext {
  return {
    set_number: setNumber,
    weight: set.loggedWeight.trim() || null,
    weight_unit: set.loggedWeight.trim() ? set.weightUnit ?? defaultWeightUnit : null,
    reps: set.loggedReps.trim() || null,
    duration_sec: set.targetDurationSec,
    rir: set.rir?.trim() || null,
    notes: set.notes?.trim() || null,
    completed: set.completed,
    skipped: Boolean(set.skipped),
  };
}

function getTargetCopy(set: ActiveSetPreview): string {
  if (set.targetDurationSec != null) return `${set.targetDurationSec}s target`;
  if (set.targetReps != null) return `${set.targetReps} reps target`;
  return "Log your set";
}

function formatCompletedSetLine(
  exerciseName: string,
  setNumber: number,
  summary: string,
): string {
  return `${exerciseName} set ${setNumber}: ${summary}`;
}

function collectRecentCompletedSets(
  exercises: ActiveExercisePreview[],
  defaultWeightUnit: "lb" | "kg",
  limit = 2,
): WorkoutRecentCompletedSetContext[] {
  const completed: WorkoutRecentCompletedSetContext[] = [];

  for (const exercise of exercises) {
    exercise.sets.forEach((set, index) => {
      if (!set.completed && !set.skipped) {
        return;
      }
      const summary =
        formatSetLoggedSummary(set, defaultWeightUnit) ??
        (set.skipped ? "skipped" : "completed");
      completed.push({
        exercise_name: exercise.name,
        set_number: index + 1,
        summary,
      });
    });
  }

  return completed.slice(-limit);
}

function buildRecentSetsSummary(
  recentSets: WorkoutRecentCompletedSetContext[],
): string | null {
  if (recentSets.length === 0) {
    return null;
  }
  return recentSets
    .map((entry) =>
      formatCompletedSetLine(entry.exercise_name, entry.set_number, entry.summary),
    )
    .join("; ");
}

export function buildCoachWorkoutContext(input: {
  session: ActiveSessionPreview;
  exercises: ActiveExercisePreview[];
  cursor: Cursor | null;
  elapsed: number;
  isPaused: boolean;
  progress: Progress;
  defaultWeightUnit?: "lb" | "kg";
}): WorkoutContext {
  const {
    session,
    exercises,
    cursor,
    elapsed,
    isPaused,
    progress,
    defaultWeightUnit = "lb",
  } = input;

  const plan = session.workoutPlan;
  let focusExercise: ActiveExercisePreview | undefined;
  let focusExerciseIndexZero = -1;
  let focusSet: ActiveSetPreview | undefined;
  let focusSetNumber: number | null = null;

  if (cursor) {
    focusExerciseIndexZero = cursor.exerciseIndex;
    focusExercise = exercises[cursor.exerciseIndex];
    focusSet = focusExercise?.sets[cursor.setIndex];
    focusSetNumber = cursor.setIndex + 1;
  } else if (exercises.length > 0) {
    focusExerciseIndexZero = exercises.length - 1;
    focusExercise = exercises[focusExerciseIndexZero];
    if (focusExercise.sets.length > 0) {
      const last = focusExercise.sets.length - 1;
      focusSet = focusExercise.sets[last];
      focusSetNumber = last + 1;
    }
  }

  const draftLogged =
    focusSet != null ? formatSetLoggedSummary(focusSet, defaultWeightUnit) : null;

  const recentCompletedSets = collectRecentCompletedSets(
    exercises,
    defaultWeightUnit,
    2,
  );
  const lastCompletedSet = recentCompletedSets.at(-1) ?? null;

  const exerciseContexts: WorkoutExerciseContext[] = exercises.map((exercise) => {
    const referenceSet = exercise.sets[0];
    const setsDone = exercise.sets.filter((s) => s.completed).length;
    const loggedSets = exercise.sets.map((set, index) =>
      toLoggedSetContext(set, index + 1, defaultWeightUnit),
    );

    return {
      name: exercise.name,
      sets: exercise.sets.length || null,
      reps: referenceSet?.targetReps ?? null,
      duration_sec: referenceSet?.targetDurationSec ?? null,
      rest_sec: exercise.restSeconds ?? null,
      notes: exercise.notes ?? null,
      sets_completed: exercise.sets.length > 0 ? setsDone : null,
      logged_sets: loggedSets.length > 0 ? loggedSets : null,
    };
  });

  const workoutComplete =
    cursor === null &&
    progress.total > 0 &&
    progress.done + progress.skipped >= progress.total;
  const hasPendingSetOnFocusExercise = Boolean(
    cursor && focusSet && !focusSet.completed && !focusSet.skipped,
  );

  const baseContext: WorkoutContext = {
    title: session.title || null,
    description: session.description || null,
    workout_type: plan?.workout_type ?? null,
    muscle_groups: plan?.muscle_groups?.length ? plan.muscle_groups : null,
    equipment: plan?.equipment?.length ? plan.equipment : null,
    exercises: exerciseContexts,
    session_started_at_ms: session.startedAt,
    elapsed_sec: elapsed,
    timer_paused: isPaused,
    completed_set_count: progress.done,
    total_set_count: progress.total,
    current_exercise_index:
      focusExerciseIndexZero >= 0 ? focusExerciseIndexZero + 1 : null,
    current_exercise_name: focusExercise?.name ?? null,
    current_set_number: focusSetNumber,
    current_set_target_summary: focusSet ? getTargetCopy(focusSet) : null,
    current_set_logged_summary: draftLogged,
    last_completed_set_summary: lastCompletedSet
      ? formatCompletedSetLine(
          lastCompletedSet.exercise_name,
          lastCompletedSet.set_number,
          lastCompletedSet.summary,
        )
      : null,
    recent_completed_sets:
      recentCompletedSets.length > 0 ? recentCompletedSets : null,
    last_2_completed_sets_summary: buildRecentSetsSummary(recentCompletedSets),
    has_pending_set_on_focus_exercise: hasPendingSetOnFocusExercise,
    workout_complete: workoutComplete,
    source_workout_id: session.sourceWorkoutId ?? null,
    source_job_id: session.sourceJobId ?? null,
    source_url: session.sourceUrl ?? null,
  };

  return {
    ...baseContext,
    suggested_next_set_summary: buildSuggestedNextSetSummary(baseContext),
  };
}

export function summarizeLoggedSet(
  set: ActiveSetPreview,
  defaultWeightUnit: "lb" | "kg",
): string | null {
  return formatSetLoggedSummary(set, defaultWeightUnit);
}
