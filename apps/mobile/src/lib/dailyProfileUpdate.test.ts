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
  it("returns an onboarding slide when there is no history", () => {
    const update = buildDailyProfileUpdate({
      completedWorkouts: [],
      userId: "user-1",
      nowMs: Date.parse("2026-07-15T12:00:00.000Z"),
    });

    expect(update.slides).toHaveLength(1);
    expect(update.slides[0]?.headline).toBe("Your daily update");
  });

  it("changes the first slide across days for the same user", () => {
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

    expect(monday.slides[0]?.headline).not.toBe(tuesday.slides[0]?.headline);
  });

  it("uses specific weekly headlines with volume and delta", () => {
    const workouts = Array.from({ length: 4 }, (_, index) =>
      makeWorkout({
        id: `w${index}`,
        completed_at: new Date(Date.parse("2026-07-15T12:00:00.000Z") - index * 24 * 60 * 60 * 1000).toISOString(),
        exercises: [
          {
            name: "Bench Press",
            restSeconds: 90,
            sets: [
              {
                id: "s1",
                label: "Set 1",
                completed: true,
                loggedWeight: "185",
                loggedReps: "8",
                weightUnit: "lb",
              },
            ],
          },
        ],
      }),
    );

    const update = buildDailyProfileUpdate({
      completedWorkouts: workouts,
      streakDays: 4,
      userId: "user-1",
      nowMs: Date.parse("2026-07-15T12:00:00.000Z"),
    });

    const weeklySlide = update.slides.find((slide) => slide.headline.includes("workout"));
    expect(weeklySlide?.headline).toMatch(/\d+ workout/);
    expect(weeklySlide?.body).toMatch(/last week|streak|volume/i);
  });
});

describe("getLocalDayKey", () => {
  it("formats a stable local day key", () => {
    expect(getLocalDayKey(Date.parse("2026-07-15T12:00:00.000Z"))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
