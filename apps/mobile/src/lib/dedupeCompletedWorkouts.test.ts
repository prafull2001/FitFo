import { describe, expect, it } from "vitest";

import { dedupeCompletedWorkouts } from "./fitfo";
import type { CompletedWorkoutRecord } from "../types";

function workout(
  overrides: Partial<CompletedWorkoutRecord> & Pick<CompletedWorkoutRecord, "id">,
): CompletedWorkoutRecord {
  return {
    user_id: "user-1",
    workout_id: null,
    job_id: null,
    source_url: null,
    title: "Upper",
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
    completed_at: "2026-06-21T12:00:00.000Z",
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

describe("dedupeCompletedWorkouts", () => {
  it("collapses duplicate rows that share the same started_at", () => {
    const startedAt = "2026-06-21T10:00:00.000Z";
    const rows = dedupeCompletedWorkouts([
      workout({
        id: "cw-1",
        started_at: startedAt,
        completed_at: "2026-06-21T11:00:00.000Z",
      }),
      workout({
        id: "cw-2",
        started_at: startedAt,
        completed_at: "2026-06-21T11:00:01.000Z",
      }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe("cw-2");
  });

  it("prefers server rows over optimistic placeholders", () => {
    const startedAt = "2026-06-21T10:00:00.000Z";
    const rows = dedupeCompletedWorkouts([
      workout({
        id: "optimistic-1710000000000",
        started_at: startedAt,
      }),
      workout({
        id: "cw-real",
        started_at: startedAt,
      }),
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe("cw-real");
  });

  it("keeps distinct sessions on the same day", () => {
    const rows = dedupeCompletedWorkouts([
      workout({
        id: "cw-am",
        started_at: "2026-06-21T08:00:00.000Z",
        completed_at: "2026-06-21T09:00:00.000Z",
      }),
      workout({
        id: "cw-pm",
        started_at: "2026-06-21T18:00:00.000Z",
        completed_at: "2026-06-21T19:00:00.000Z",
      }),
    ]);

    expect(rows).toHaveLength(2);
  });
});
