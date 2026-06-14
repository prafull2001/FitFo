import { describe, expect, it } from "vitest";

import type { ScheduledWorkoutRecord } from "../types";
import {
  formatStreakLabel,
  getNextUpcomingScheduledWorkout,
  getStreakDays,
  scheduledWorkoutToTimestamp,
} from "./stats";

function makeScheduled(
  overrides: Partial<ScheduledWorkoutRecord> & Pick<ScheduledWorkoutRecord, "id">,
): ScheduledWorkoutRecord {
  return {
    user_id: "user-1",
    source_workout_id: null,
    workout_id: null,
    job_id: null,
    source_url: null,
    scheduled_for: "2026-06-14",
    scheduled_time_minutes: 18 * 60,
    status: "scheduled",
    title: "Push Day",
    description: null,
    meta_left: null,
    meta_right: null,
    badge_label: null,
    workout_plan: null,
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

describe("formatStreakLabel", () => {
  it("formats streak copy", () => {
    expect(formatStreakLabel(0)).toBe("");
    expect(formatStreakLabel(1)).toBe("1-day streak");
    expect(formatStreakLabel(4)).toBe("4-day streak");
  });
});

describe("getStreakDays", () => {
  it("counts consecutive days including today", () => {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    const streak = getStreakDays([
      {
        id: "1",
        completed_at: today.toISOString(),
        exercises: [],
      },
      {
        id: "2",
        completed_at: yesterday.toISOString(),
        exercises: [],
      },
    ] as never);

    expect(streak).toBe(2);
  });
});

describe("getNextUpcomingScheduledWorkout", () => {
  it("returns the earliest future scheduled session", () => {
    const nowMs = scheduledWorkoutToTimestamp("2026-06-13", 12 * 60)!;
    const result = getNextUpcomingScheduledWorkout(
      [
        makeScheduled({
          id: "later",
          scheduled_for: "2026-06-16",
          title: "Leg Day",
        }),
        makeScheduled({
          id: "next",
          scheduled_for: "2026-06-14",
          title: "Pull Day",
        }),
      ],
      { nowMs },
    );

    expect(result).toEqual({
      scheduledWorkoutId: "next",
      title: "Pull Day",
      whenLabel: "Tomorrow at 6:00 PM",
    });
  });

  it("ignores completed rows and sessions in the past", () => {
    const nowMs = scheduledWorkoutToTimestamp("2026-06-13", 19 * 60)!;
    const result = getNextUpcomingScheduledWorkout(
      [
        makeScheduled({
          id: "done",
          status: "completed",
          scheduled_for: "2026-06-14",
        }),
        makeScheduled({
          id: "past",
          scheduled_for: "2026-06-13",
          scheduled_time_minutes: 7 * 60,
        }),
      ],
      { nowMs },
    );

    expect(result).toBeNull();
  });
});
