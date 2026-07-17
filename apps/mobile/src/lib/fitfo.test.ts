import { describe, expect, it } from "vitest";

import {
  buildCompletedWorkoutRequest,
  formatExerciseDurationSeconds,
  formatLoggedSetMetric,
  formatTargetSetMetric,
  getRoutineDisplayTitle,
} from "./fitfo";
import type { ActiveSessionPreview, WorkoutPlan } from "../types";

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
