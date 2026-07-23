import { describe, expect, it } from "vitest";

import {
  buildCompletedWorkoutRequest,
  createActiveSessionFromCompletedWorkout,
  createEmptyCustomWorkoutPlan,
  createRoutinePreviewFromCompletedWorkout,
  formatExerciseDurationSeconds,
  formatLoggedSetMetric,
  formatTargetSetMetric,
  getRoutineDisplayTitle,
  resolveReplayWorkoutPlan,
} from "./fitfo";
import type {
  ActiveExercisePreview,
  ActiveSessionPreview,
  CompletedWorkoutRecord,
  WorkoutPlan,
} from "../types";

function makeSession(
  exercises: ActiveSessionPreview["exercises"],
): ActiveSessionPreview {
  return {
    title: "Test workout",
    description: "Test",
    startedAt: Date.now(),
    averageRestSeconds: 90,
    exercises,
    sourceWorkoutId: null,
    sourceJobId: null,
    sourceUrl: null,
    workoutPlan: null,
  };
}

describe("buildCompletedWorkoutRequest weight units", () => {
  it("stamps defaultWeightUnit on logged sets missing weightUnit", () => {
    const request = buildCompletedWorkoutRequest(
      makeSession([
        {
          id: "ex-1",
          name: "Bench Press",
          subtitle: "",
          blockName: null,
          notes: null,
          restSeconds: 90,
          sets: [
            {
              id: "set-1",
              label: "Set 1",
              targetReps: 5,
              targetDurationSec: null,
              loggedWeight: "50",
              loggedReps: "5",
              completed: true,
            },
          ],
        },
      ]),
      null,
      null,
      { defaultWeightUnit: "kg" },
    );

    expect(request.exercises[0]?.sets[0]?.weightUnit).toBe("kg");
  });

  it("preserves an existing weightUnit on logged sets", () => {
    const request = buildCompletedWorkoutRequest(
      makeSession([
        {
          id: "ex-1",
          name: "Bench Press",
          subtitle: "",
          blockName: null,
          notes: null,
          restSeconds: 90,
          sets: [
            {
              id: "set-1",
              label: "Set 1",
              targetReps: 5,
              targetDurationSec: null,
              loggedWeight: "135",
              loggedReps: "5",
              weightUnit: "lb",
              completed: true,
            },
          ],
        },
      ]),
      null,
      null,
      { defaultWeightUnit: "kg" },
    );

    expect(request.exercises[0]?.sets[0]?.weightUnit).toBe("lb");
  });
});

describe("getRoutineDisplayTitle", () => {
  it("does not crash when workout_plan is missing blocks (admin streak restore)", () => {
    const plan = {
      workout_type: "admin_streak_restore",
    } as unknown as WorkoutPlan;

    expect(
      getRoutineDisplayTitle({
        title: "Streak restore (admin)",
        workoutPlan: plan,
      }),
    ).toBe("Streak Restore (admin)");
  });
});

function makeLoggedExercise(name: string): ActiveExercisePreview {
  return {
    id: `ex-${name}`,
    name,
    subtitle: "",
    blockName: null,
    notes: null,
    restSeconds: 90,
    sets: [
      {
        id: "set-1",
        label: "Set 1",
        targetReps: 10,
        targetDurationSec: null,
        loggedWeight: "50",
        loggedReps: "10",
        completed: true,
      },
    ],
  };
}

function makeCompletedRecord(
  overrides: Partial<CompletedWorkoutRecord> = {},
): CompletedWorkoutRecord {
  return {
    id: "completed-1",
    user_id: "user-1",
    workout_id: null,
    job_id: null,
    source_url: null,
    title: "Upper",
    description: null,
    summary: null,
    exercises: [
      makeLoggedExercise("Low Cable Fly"),
      makeLoggedExercise("Incline Machine Chest Press"),
    ],
    workout_plan: createEmptyCustomWorkoutPlan("Upper"),
    notes: null,
    calories: null,
    difficulty: null,
    tags: [],
    average_rest_seconds: 90,
    started_at: null,
    completed_at: new Date().toISOString(),
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

describe("replay custom workout with empty plan shell", () => {
  it("rebuilds a plan from logged exercises when the saved plan is empty", () => {
    const record = makeCompletedRecord();
    const plan = resolveReplayWorkoutPlan(record);
    expect(plan?.blocks[0]?.exercises.map((exercise) => exercise.name)).toEqual([
      "Low Cable Fly",
      "Incline Machine Chest Press",
    ]);
  });

  it("starts an active session from logged exercises, not the empty plan", () => {
    const session = createActiveSessionFromCompletedWorkout(makeCompletedRecord());
    expect(session.exercises.map((exercise) => exercise.name)).toEqual([
      "Low Cable Fly",
      "Incline Machine Chest Press",
    ]);
    expect(session.exercises[0]?.sets[0]?.loggedWeight).toBe("50");
  });

  it("seeds the preview routine with exercises rebuilt from the log", () => {
    const preview = createRoutinePreviewFromCompletedWorkout(makeCompletedRecord());
    expect(
      preview.workoutPlan?.blocks[0]?.exercises.map((exercise) => exercise.name),
    ).toEqual(["Low Cable Fly", "Incline Machine Chest Press"]);
  });

  it("persists a non-empty plan when finishing a session that began blank", () => {
    const request = buildCompletedWorkoutRequest(
      {
        ...makeSession([
          makeLoggedExercise("Low Cable Fly"),
          makeLoggedExercise("Incline Machine Chest Press"),
        ]),
        title: "Upper",
        workoutPlan: createEmptyCustomWorkoutPlan("Upper"),
      },
      null,
      null,
      { defaultWeightUnit: "lb" },
    );

    expect(request.workout_plan?.blocks[0]?.exercises).toHaveLength(2);
  });

  it("persists session notes from finish options", () => {
    const request = buildCompletedWorkoutRequest(
      makeSession([makeLoggedExercise("Chest Press")]),
      null,
      null,
      {
        defaultWeightUnit: "lb",
        notes: "  Different gym — lighter machine  ",
      },
    );

    expect(request.notes).toBe("Different gym — lighter machine");
  });
});

describe("timed exercise metric formatting", () => {
  it("formats duration labels with seconds", () => {
    expect(formatExerciseDurationSeconds(45)).toBe("45 seconds");
    expect(formatExerciseDurationSeconds(1)).toBe("1 second");
  });

  it("formats logged timed sets in seconds", () => {
    expect(
      formatLoggedSetMetric({
        loggedReps: "60",
        targetDurationSec: 60,
      }),
    ).toBe("60 seconds");
  });

  it("formats timed targets in seconds", () => {
    expect(
      formatTargetSetMetric({
        targetDurationSec: 30,
        targetReps: null,
      }),
    ).toBe("30 seconds target");
  });
});
