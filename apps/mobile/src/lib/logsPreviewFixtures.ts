import type { ActiveExercisePreview, CompletedWorkoutRecord } from "../types";

function makeSet(weight: number, reps: number) {
  return {
    id: `set-${weight}-${reps}`,
    label: "Working",
    targetReps: null,
    targetDurationSec: null,
    loggedWeight: String(weight),
    loggedReps: String(reps),
    completed: true,
  };
}

function makeExercise(
  id: string,
  name: string,
  bestSet: { weight: number; reps: number },
): ActiveExercisePreview {
  return {
    id,
    name,
    subtitle: "",
    blockName: null,
    notes: null,
    restSeconds: 90,
    sets: [makeSet(bestSet.weight, bestSet.reps)],
  };
}

function makeWorkout(
  id: string,
  completedAt: string,
  title: string,
  exercises: ActiveExercisePreview[],
): CompletedWorkoutRecord {
  return {
    id,
    user_id: "preview-user",
    workout_id: null,
    job_id: null,
    source_url: null,
    title,
    description: null,
    summary: null,
    exercises,
    workout_plan: null,
    notes: null,
    calories: null,
    difficulty: null,
    tags: [],
    average_rest_seconds: 90,
    started_at: completedAt,
    completed_at: completedAt,
    created_at: completedAt,
    updated_at: completedAt,
  };
}

/** Sample chest/back/legs history for previewing Logs strength charts without real data. */
export const LOGS_PREVIEW_WORKOUTS: CompletedWorkoutRecord[] = [
  makeWorkout("preview-1", "2026-04-07T18:00:00.000Z", "Push Day", [
    makeExercise("ex-bp-1", "Bench Press", { weight: 185, reps: 5 }),
    makeExercise("ex-id-1", "Incline Bench Press", { weight: 135, reps: 8 }),
  ]),
  makeWorkout("preview-2", "2026-04-14T18:00:00.000Z", "Pull Day", [
    makeExercise("ex-lp-1", "Lat Pulldown", { weight: 140, reps: 8 }),
    makeExercise("ex-cr-1", "Cable Row", { weight: 120, reps: 10 }),
  ]),
  makeWorkout("preview-3", "2026-04-21T18:00:00.000Z", "Leg Day", [
    makeExercise("ex-sq-1", "Barbell Squat", { weight: 225, reps: 5 }),
    makeExercise("ex-lp-2", "Leg Press", { weight: 360, reps: 10 }),
  ]),
  makeWorkout("preview-4", "2026-04-28T18:00:00.000Z", "Push Day", [
    makeExercise("ex-bp-2", "Bench Press", { weight: 190, reps: 5 }),
    makeExercise("ex-id-2", "Incline Bench Press", { weight: 140, reps: 8 }),
  ]),
  makeWorkout("preview-5", "2026-05-05T18:00:00.000Z", "Pull Day", [
    makeExercise("ex-lp-3", "Lat Pulldown", { weight: 150, reps: 8 }),
    makeExercise("ex-cr-2", "Cable Row", { weight: 130, reps: 10 }),
  ]),
  makeWorkout("preview-6", "2026-05-12T18:00:00.000Z", "Leg Day", [
    makeExercise("ex-sq-2", "Barbell Squat", { weight: 235, reps: 5 }),
    makeExercise("ex-lp-3", "Leg Press", { weight: 380, reps: 10 }),
  ]),
  makeWorkout("preview-7", "2026-05-19T18:00:00.000Z", "Push Day", [
    makeExercise("ex-bp-3", "Bench Press", { weight: 195, reps: 5 }),
    makeExercise("ex-id-3", "Incline Bench Press", { weight: 145, reps: 8 }),
  ]),
  makeWorkout("preview-8", "2026-05-26T18:00:00.000Z", "Pull Day", [
    makeExercise("ex-lp-4", "Lat Pulldown", { weight: 160, reps: 8 }),
    makeExercise("ex-cr-3", "Cable Row", { weight: 140, reps: 10 }),
  ]),
  makeWorkout("preview-9", "2026-06-02T18:00:00.000Z", "Leg Day", [
    makeExercise("ex-sq-3", "Barbell Squat", { weight: 245, reps: 5 }),
    makeExercise("ex-lp-4", "Leg Press", { weight: 400, reps: 10 }),
  ]),
  makeWorkout("preview-10", "2026-06-09T18:00:00.000Z", "Push Day", [
    makeExercise("ex-bp-4", "Bench Press", { weight: 205, reps: 5 }),
    makeExercise("ex-id-4", "Incline Bench Press", { weight: 150, reps: 8 }),
  ]),
];

export const LOGS_PREVIEW_ENABLED =
  process.env.EXPO_PUBLIC_LOGS_PREVIEW_DATA === "1";
