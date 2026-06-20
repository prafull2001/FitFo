import { describe, expect, it } from "vitest";

import type { CompletedWorkoutRecord } from "../types";
import { recommendTodayWorkoutFocus } from "./generateTodayWorkout";

function makeCompleted(
  overrides: Partial<CompletedWorkoutRecord> & Pick<CompletedWorkoutRecord, "id">,
): CompletedWorkoutRecord {
  return {
    user_id: "user-1",
    workout_id: null,
    job_id: null,
    source_url: null,
    title: "Push",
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

describe("recommendTodayWorkoutFocus", () => {
  it("defaults to push with no history", () => {
    expect(recommendTodayWorkoutFocus([])).toBe("push");
  });

  it("recommends legs after pull", () => {
    expect(
      recommendTodayWorkoutFocus([
        makeCompleted({ id: "1", title: "Pull", completed_at: "2026-06-19T12:00:00.000Z" }),
      ]),
    ).toBe("legs");
  });

  it("uses the most recent workout", () => {
    expect(
      recommendTodayWorkoutFocus([
        makeCompleted({ id: "1", title: "Push", completed_at: "2026-06-17T12:00:00.000Z" }),
        makeCompleted({ id: "2", title: "Pull", completed_at: "2026-06-19T12:00:00.000Z" }),
      ]),
    ).toBe("legs");
  });
});
