import { describe, expect, it } from "vitest";

import type { CompletedWorkoutRecord } from "../types";
import {
  buildDailyProfileUpdate,
  getLocalDayKey,
} from "./dailyProfileUpdate";

function makeWorkout(
  overrides: Partial<CompletedWorkoutRecord> & Pick<CompletedWorkoutRecord, "id">,
): CompletedWorkoutRecord {
  return {
    user_id: "user-1",
    workout_id: null,
    job_id: null,
    source_url: null,
    title: "Push Day",
    description: null,
    summary: null,
    exercises: [],
    workout_plan: null,
    notes: null,
    completed_at: "2026-07-14T12:00:00.000Z",
    duration_sec: 3600,
    ...overrides,
  };
}

describe("buildDailyProfileUpdate", () => {
  it("returns an onboarding message when there is no history", () => {
    const update = buildDailyProfileUpdate({
      completedWorkouts: [],
      userId: "user-1",
      nowMs: Date.parse("2026-07-15T12:00:00.000Z"),
    });

    expect(update.headline).toBe("Your daily update");
    expect(update.bullets).toEqual([]);
  });

  it("changes the primary headline across days for the same user", () => {
    const workouts = [
      makeWorkout({ id: "w1", completed_at: "2026-07-14T12:00:00.000Z" }),
      makeWorkout({ id: "w2", completed_at: "2026-07-13T12:00:00.000Z" }),
      makeWorkout({ id: "w3", completed_at: "2026-07-12T12:00:00.000Z" }),
      makeWorkout({ id: "w4", completed_at: "2026-07-11T12:00:00.000Z" }),
    ];

    const monday = buildDailyProfileUpdate({
      completedWorkouts: workouts,
      streakDays: 4,
      userId: "user-1",
      nowMs: Date.parse("2026-07-14T12:00:00.000Z"),
    });
    const tuesday = buildDailyProfileUpdate({
      completedWorkouts: workouts,
      streakDays: 4,
      userId: "user-1",
      nowMs: Date.parse("2026-07-15T12:00:00.000Z"),
    });

    expect(monday.headline).not.toBe(tuesday.headline);
  });

  it("includes journey facts and warning-style bullets when history is rich", () => {
    const workouts = Array.from({ length: 5 }, (_, index) =>
      makeWorkout({
        id: `w${index}`,
        completed_at: new Date(Date.parse("2026-07-15T12:00:00.000Z") - index * 24 * 60 * 60 * 1000).toISOString(),
      }),
    );

    const update = buildDailyProfileUpdate({
      completedWorkouts: workouts,
      streakDays: 5,
      userId: "user-1",
      nowMs: Date.parse("2026-07-15T12:00:00.000Z"),
    });

    expect(update.body.length).toBeGreaterThan(0);
    expect(update.bullets.length).toBeGreaterThan(0);
  });
});

describe("getLocalDayKey", () => {
  it("formats a stable local day key", () => {
    expect(getLocalDayKey(Date.parse("2026-07-15T12:00:00.000Z"))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
