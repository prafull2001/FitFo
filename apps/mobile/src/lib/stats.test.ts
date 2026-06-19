import { describe, expect, it } from "vitest";

import {
  buildContributionWeeks,
  getLongestStreakDays,
  getTotalWorkouts,
} from "./stats";
import type { CompletedWorkoutRecord } from "../types";

// Only `completed_at` matters for these helpers; build minimal records.
function workoutOn(completedAt: string): CompletedWorkoutRecord {
  return { completed_at: completedAt } as CompletedWorkoutRecord;
}

// Local-noon ISO string `daysAgo` days before today (avoids TZ day-shift).
function localNoonDaysAgo(daysAgo: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}T12:00:00`;
}

describe("getTotalWorkouts", () => {
  it("counts every record", () => {
    expect(getTotalWorkouts([])).toBe(0);
    expect(
      getTotalWorkouts([workoutOn("2026-06-10T12:00:00"), workoutOn("2026-06-11T12:00:00")]),
    ).toBe(2);
  });
});

describe("getLongestStreakDays", () => {
  it("returns 0 with no workouts", () => {
    expect(getLongestStreakDays([])).toBe(0);
  });

  it("collapses multiple workouts on the same day into one", () => {
    expect(
      getLongestStreakDays([
        workoutOn("2026-06-10T08:00:00"),
        workoutOn("2026-06-10T18:00:00"),
      ]),
    ).toBe(1);
  });

  it("finds the longest consecutive run, ignoring gaps", () => {
    const records = [
      // a 3-day run
      workoutOn("2026-06-10T12:00:00"),
      workoutOn("2026-06-11T12:00:00"),
      workoutOn("2026-06-12T12:00:00"),
      // gap, then a 2-day run
      workoutOn("2026-06-20T12:00:00"),
      workoutOn("2026-06-21T12:00:00"),
    ];
    expect(getLongestStreakDays(records)).toBe(3);
  });
});

describe("buildContributionWeeks", () => {
  it("produces a weeks x 7 grid of the requested width", () => {
    const graph = buildContributionWeeks([], { weeks: 12 });
    expect(graph.weeks).toHaveLength(12);
    for (const week of graph.weeks) {
      expect(week).toHaveLength(7);
    }
    expect(graph.totalDays).toBe(0);
    expect(graph.maxCount).toBe(0);
  });

  it("counts today's workouts in the most recent week", () => {
    const graph = buildContributionWeeks(
      [workoutOn(localNoonDaysAgo(0)), workoutOn(localNoonDaysAgo(0))],
      { weeks: 4 },
    );
    expect(graph.maxCount).toBe(2);
    expect(graph.totalDays).toBe(1);
    const lastWeek = graph.weeks[graph.weeks.length - 1];
    const todayCell = lastWeek.find((cell) => cell.count > 0);
    expect(todayCell?.count).toBe(2);
  });
});
