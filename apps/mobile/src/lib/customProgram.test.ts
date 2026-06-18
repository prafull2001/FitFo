import { describe, expect, it } from "vitest";

import {
  CUSTOM_PROGRAM_BADGE_LABEL,
  addDaysToIsoDate,
  buildCustomProgramScheduledWorkouts,
  daysBetweenIsoDates,
  getCustomProgramTailShiftUpdates,
  getProgramSplitLabel,
} from "./customProgram";
import type { ScheduledWorkoutRecord } from "../types";

function makeScheduled(
  overrides: Partial<ScheduledWorkoutRecord> & Pick<ScheduledWorkoutRecord, "id">,
): ScheduledWorkoutRecord {
  return {
    user_id: "user-1",
    source_workout_id: null,
    workout_id: null,
    job_id: null,
    source_url: null,
    scheduled_for: "2026-06-16",
    scheduled_time_minutes: 7 * 60,
    status: "scheduled",
    title: "Fitfo Push",
    description: null,
    meta_left: null,
    meta_right: null,
    badge_label: CUSTOM_PROGRAM_BADGE_LABEL,
    workout_plan: null,
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

describe("customProgram builder", () => {
  it("builds a 2-day full-body program", () => {
    const requests = buildCustomProgramScheduledWorkouts(
      {
        frequency: 2,
        goals: ["build_muscle"],
        experienceLevel: "intermediate",
        scheduleMode: "fixed",
        weekdays: [1, 4],
      },
      { startDate: new Date(2026, 5, 15) },
    );

    expect(getProgramSplitLabel(2)).toBe("Full Body x 2");
    expect(requests).toHaveLength(20);
    expect(requests[0]?.scheduled_for).toBe("2026-06-15");
    expect(requests[0]?.title).toBe("Fitfo Full Body 1");
    expect(requests[1]?.scheduled_for).toBe("2026-06-18");
    expect(requests[1]?.title).toBe("Fitfo Full Body 2");
    expect(requests[2]?.scheduled_for).toBe("2026-06-22");
    expect(requests[2]?.title).toBe("Fitfo Full Body 1");
  });
});

describe("customProgram reschedule helpers", () => {
  it("adds days to iso dates", () => {
    expect(addDaysToIsoDate("2026-06-16", 1)).toBe("2026-06-17");
    expect(addDaysToIsoDate("2026-06-30", 1)).toBe("2026-07-01");
  });

  it("computes day deltas between iso dates", () => {
    expect(daysBetweenIsoDates("2026-06-16", "2026-06-17")).toBe(1);
    expect(daysBetweenIsoDates("2026-06-16", "2026-06-16")).toBe(0);
    expect(daysBetweenIsoDates("2026-06-18", "2026-06-16")).toBe(-2);
  });

  it("shifts later program sessions when one moves forward", () => {
    const rows = [
      makeScheduled({ id: "a", scheduled_for: "2026-06-16", title: "Fitfo Push" }),
      makeScheduled({ id: "b", scheduled_for: "2026-06-17", title: "Fitfo Pull" }),
      makeScheduled({ id: "c", scheduled_for: "2026-06-19", title: "Fitfo Legs" }),
    ];

    const updates = getCustomProgramTailShiftUpdates(
      rows,
      "a",
      "2026-06-16",
      "2026-06-17",
    );

    expect(updates).toEqual([
      { id: "b", scheduled_for: "2026-06-18" },
      { id: "c", scheduled_for: "2026-06-20" },
    ]);
  });

  it("does not shift when moving to the same day or earlier", () => {
    const rows = [
      makeScheduled({ id: "a", scheduled_for: "2026-06-16" }),
      makeScheduled({ id: "b", scheduled_for: "2026-06-17" }),
    ];

    expect(
      getCustomProgramTailShiftUpdates(rows, "a", "2026-06-16", "2026-06-16"),
    ).toEqual([]);
    expect(
      getCustomProgramTailShiftUpdates(rows, "a", "2026-06-16", "2026-06-15"),
    ).toEqual([]);
  });

  it("ignores non-program and completed rows", () => {
    const rows = [
      makeScheduled({ id: "a", scheduled_for: "2026-06-16" }),
      makeScheduled({
        id: "b",
        scheduled_for: "2026-06-17",
        badge_label: null,
      }),
      makeScheduled({
        id: "c",
        scheduled_for: "2026-06-18",
        status: "completed",
      }),
    ];

    expect(
      getCustomProgramTailShiftUpdates(rows, "a", "2026-06-16", "2026-06-17"),
    ).toEqual([]);
  });
});
