import { describe, expect, it } from "vitest";

import type { CompletedWorkoutRecord } from "../types";
import {
  buildActivationQuickWorkout,
  resolveNextWorkoutOffer,
} from "./firstWorkoutFlow";

function makeCompleted(
  overrides: Partial<CompletedWorkoutRecord> & Pick<CompletedWorkoutRecord, "id">,
): CompletedWorkoutRecord {
  return {
    user_id: "user-1",
    workout_id: null,
    job_id: null,
    source_url: null,
    title: "Fitfo Push",
    description: null,
    summary: null,
    exercises: [],
    workout_plan: { workout_type: "push" } as CompletedWorkoutRecord["workout_plan"],
    notes: null,
    calories: null,
    difficulty: null,
    tags: [],
    average_rest_seconds: null,
    started_at: null,
    completed_at: "2026-06-13T12:00:00.000Z",
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

describe("firstWorkoutFlow", () => {
  it("builds a push workout for brand-new users", () => {
    const workout = buildActivationQuickWorkout([]);
    expect(workout.workoutType).toBe("push");
    expect(workout.plan.blocks.length).toBeGreaterThan(0);
  });

  it("generates pull after a push completion when no saved routines match", () => {
    const completed = makeCompleted({ id: "1" });
    const offer = resolveNextWorkoutOffer({
      completedWorkout: completed,
      allCompletedWorkouts: [completed],
      savedWorkouts: [],
    });

    expect(offer.title).toBe("Pull");
    expect(offer.generated?.workoutType).toBe("pull");
    expect(offer.preview.workoutPlan?.workout_type).toBe("pull");
  });
});
