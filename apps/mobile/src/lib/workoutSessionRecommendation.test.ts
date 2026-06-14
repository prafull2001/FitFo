import { describe, expect, it } from "vitest";

import type { CompletedWorkoutRecord, SavedRoutinePreview } from "../types";
import {
  buildNextSessionRecommendation,
  getRecommendedNextSplitKind,
  getWorkoutSplitKind,
} from "./workoutSessionRecommendation";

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
    workout_plan: null,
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

describe("workoutSessionRecommendation", () => {
  it("rotates push to pull", () => {
    expect(getWorkoutSplitKind(makeCompleted({ id: "1", title: "Fitfo Push" }))).toBe(
      "push",
    );
    expect(getRecommendedNextSplitKind("push")).toBe("pull");
  });

  it("recommends pull after a push day", () => {
    const saved: SavedRoutinePreview[] = [
      {
        id: "saved-pull",
        title: "Fitfo Pull",
        description: "",
        metaLeft: "Saved",
        metaRight: "Ready",
        badgeLabel: "Saved",
        workoutPlan: {
          title: "Pull",
          workout_type: "pull",
          equipment: [],
          blocks: [],
          notes: null,
        },
      },
    ];

    const recommendation = buildNextSessionRecommendation({
      completedWorkout: makeCompleted({ id: "1", title: "Fitfo Push" }),
      savedWorkouts: saved,
    });

    expect(recommendation).toMatchObject({
      splitKind: "pull",
      headline: "Recommended: Pull",
      routinePreview: expect.objectContaining({ id: "saved-pull" }),
    });
    expect(recommendation?.subtitle).toContain("Pull is up next.");
  });
});
