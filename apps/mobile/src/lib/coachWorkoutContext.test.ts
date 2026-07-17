import { describe, expect, it } from "vitest";

import { buildCoachWorkoutContext, summarizeLoggedSet } from "./coachWorkoutContext";
import type { ActiveExercisePreview, ActiveSessionPreview, ActiveSetPreview } from "../types";

function makeSession(overrides: Partial<ActiveSessionPreview> = {}): ActiveSessionPreview {
  return {
    startedAt: 1_700_000_000_000,
    title: "Push day",
    description: "",
    averageRestSeconds: null,
    exercises: [],
    sourceWorkoutId: null,
    sourceJobId: null,
    sourceUrl: null,
    workoutPlan: null,
    ...overrides,
  };
}

function makeSet(overrides: Partial<ActiveSetPreview> = {}): ActiveSetPreview {
  return {
    id: "set-1",
    label: "Set 1",
    targetReps: 8,
    targetDurationSec: null,
    loggedWeight: "",
    loggedReps: "",
    completed: false,
    ...overrides,
  };
}

function makeExercise(
  name: string,
  sets: ActiveSetPreview[],
): ActiveExercisePreview {
  return {
    id: "ex-1",
    name,
    subtitle: "",
    blockName: null,
    restSeconds: 120,
    notes: null,
    sets,
  };
}

describe("buildCoachWorkoutContext", () => {
  it("includes per-set logged weight and reps", () => {
    const exercises = [
      makeExercise("Bench", [
        makeSet({
          loggedWeight: "185",
          loggedReps: "8",
          weightUnit: "lb",
          completed: true,
        }),
        makeSet({
          id: "set-2",
          label: "Set 2",
          loggedWeight: "",
          loggedReps: "",
          completed: false,
        }),
      ]),
    ];

    const context = buildCoachWorkoutContext({
      session: makeSession(),
      exercises,
      cursor: { exerciseIndex: 0, setIndex: 1 },
      elapsed: 420,
      isPaused: false,
      progress: { done: 1, total: 2, skipped: 0 },
      defaultWeightUnit: "lb",
    });

    expect(context.exercises?.[0]?.logged_sets).toEqual([
      expect.objectContaining({
        set_number: 1,
        weight: "185",
        weight_unit: "lb",
        reps: "8",
        completed: true,
      }),
      expect.objectContaining({
        set_number: 2,
        weight: null,
        reps: null,
        completed: false,
      }),
    ]);
    expect(context.current_set_logged_summary).toBeNull();
    expect(context.last_completed_set_summary).toBe("Bench set 1: 185 lb · 8 reps");
    expect(context.last_2_completed_sets_summary).toBe("Bench set 1: 185 lb · 8 reps");
    expect(context.recent_completed_sets).toEqual([
      {
        exercise_name: "Bench",
        set_number: 1,
        summary: "185 lb · 8 reps",
      },
    ]);
  });

  it("includes the last two completed sets in session order", () => {
    const exercises = [
      makeExercise("Bench", [
        makeSet({
          loggedWeight: "135",
          loggedReps: "10",
          weightUnit: "lb",
          completed: true,
        }),
        makeSet({
          id: "set-2",
          label: "Set 2",
          loggedWeight: "185",
          loggedReps: "8",
          weightUnit: "lb",
          completed: true,
        }),
        makeSet({
          id: "set-3",
          label: "Set 3",
          loggedWeight: "",
          loggedReps: "",
          completed: false,
        }),
      ]),
    ];

    const context = buildCoachWorkoutContext({
      session: makeSession(),
      exercises,
      cursor: { exerciseIndex: 0, setIndex: 2 },
      elapsed: 900,
      isPaused: false,
      progress: { done: 2, total: 3, skipped: 0 },
      defaultWeightUnit: "lb",
    });

    expect(context.recent_completed_sets).toEqual([
      {
        exercise_name: "Bench",
        set_number: 1,
        summary: "135 lb · 10 reps",
      },
      {
        exercise_name: "Bench",
        set_number: 2,
        summary: "185 lb · 8 reps",
      },
    ]);
    expect(context.last_2_completed_sets_summary).toBe(
      "Bench set 1: 135 lb · 10 reps; Bench set 2: 185 lb · 8 reps",
    );
    expect(context.last_completed_set_summary).toBe("Bench set 2: 185 lb · 8 reps");
  });

  it("summarizes draft input on the active set", () => {
    const exercises = [
      makeExercise("Squat", [
        makeSet({
          loggedWeight: "225",
          loggedReps: "5",
          weightUnit: "kg",
          completed: false,
          targetReps: 5,
        }),
      ]),
    ];

    const context = buildCoachWorkoutContext({
      session: makeSession(),
      exercises,
      cursor: { exerciseIndex: 0, setIndex: 0 },
      elapsed: 60,
      isPaused: true,
      progress: { done: 0, total: 1, skipped: 0 },
      defaultWeightUnit: "lb",
    });

    expect(context.current_set_logged_summary).toBe("225 kg · 5 reps");
    expect(context.timer_paused).toBe(true);
    expect(context.last_completed_set_summary).toBeNull();
    expect(context.last_2_completed_sets_summary).toBeNull();
  });
});

describe("summarizeLoggedSet", () => {
  it("formats weight, reps, and RIR", () => {
    const summary = summarizeLoggedSet(
      makeSet({
        loggedWeight: "135",
        loggedReps: "12",
        weightUnit: "lb",
        rir: "2",
        completed: true,
      }),
      "lb",
    );
    expect(summary).toBe("135 lb · 12 reps · 2 RIR");
  });

  it("formats timed sets in seconds", () => {
    const summary = summarizeLoggedSet(
      makeSet({
        targetReps: null,
        targetDurationSec: 60,
        loggedReps: "90",
        completed: true,
      }),
      "lb",
    );
    expect(summary).toBe("90 seconds");
  });
});
