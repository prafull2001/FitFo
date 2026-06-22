import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
  },
}));

import {
  CUSTOM_PROGRAM_BADGE_LABEL,
  addDaysToIsoDate,
  buildCustomProgramScheduledWorkouts,
  daysBetweenIsoDates,
  getCustomProgramDurationOptions,
  getProgramCurrentWeek,
  getCustomProgramTailShiftUpdates,
  getProgramSplitLabel,
  readStoredCustomProgramRecord,
} from "./customProgram";
import type { ScheduledWorkoutRecord } from "../types";
import type {
  CustomProgramConfig,
  StoredCustomProgramRecord,
} from "./customProgram";

const baseConfig: CustomProgramConfig = {
  availableEquipment: ["machine"],
  durationWeeks: 8,
  experienceLevel: "intermediate",
  frequency: 2,
  goals: ["build_muscle"],
  scheduleMode: "fixed",
  weekdays: [1, 4],
};

function makeProgram(
  overrides: Partial<StoredCustomProgramRecord> = {},
): StoredCustomProgramRecord {
  return {
    builtAt: "2026-06-01T00:00:00.000Z",
    config: baseConfig,
    endDateIso: "2026-08-10",
    generationMode: "restart",
    scheduledCount: 16,
    startDateIso: "2026-06-01",
    startWeek: 1,
    ...overrides,
  };
}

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
  it.each([4, 8, 16] as const)(
    "builds a %i-week 2-day full-body program",
    (durationWeeks) => {
      const requests = buildCustomProgramScheduledWorkouts(
        {
          ...baseConfig,
          durationWeeks,
          frequency: 2,
        },
        { startDate: new Date(2026, 5, 15) },
      );

      expect(getProgramSplitLabel(2)).toBe("Full Body x 2");
      expect(requests).toHaveLength(durationWeeks * 2);
      expect(requests[0]?.scheduled_for).toBe("2026-06-15");
      expect(requests[0]?.title).toBe("Fitfo Full Body 1");
      expect(requests[1]?.scheduled_for).toBe("2026-06-18");
      expect(requests[1]?.title).toBe("Fitfo Full Body 2");
      expect(requests[2]?.scheduled_for).toBe("2026-06-22");
      expect(requests[2]?.title).toBe("Fitfo Full Body 1");
      expect(requests.at(-1)?.meta_right).toBe(
        `Week ${durationWeeks} of ${durationWeeks}`,
      );
    },
  );

  it("regenerates only the remaining sessions through the selected total length", () => {
    const existingProgram = makeProgram({
      config: { ...baseConfig, durationWeeks: 10 },
      endDateIso: "2026-08-10",
    });
    const requests = buildCustomProgramScheduledWorkouts(
      baseConfig,
      {
        existingProgram,
        generationMode: "update",
        startDate: new Date(2026, 5, 22),
      },
    );

    expect(requests).toHaveLength(10);
    expect(requests[0]?.meta_right).toBe("Week 4 of 8");
    expect(requests.at(-1)?.meta_right).toBe("Week 8 of 8");
  });

  it("rejects shortening an active program before its current week", () => {
    const existingProgram = makeProgram({
      config: { ...baseConfig, durationWeeks: 10 },
      endDateIso: "2026-08-10",
    });

    expect(() =>
      buildCustomProgramScheduledWorkouts(
        { ...baseConfig, durationWeeks: 4 },
        {
          existingProgram,
          generationMode: "update",
          startDate: new Date(2026, 5, 29),
        },
      ),
    ).toThrow("already in Week 5");
    expect(getCustomProgramDurationOptions(5)).toEqual([6, 8, 10, 12, 14, 16]);
  });
});

describe("customProgram storage compatibility", () => {
  beforeEach(() => {
    storage.clear();
  });

  it("keeps legacy saved programs at 10 weeks", async () => {
    storage.set(
      "@fitfo:custom-program:v1:user-legacy",
      JSON.stringify({
        ...makeProgram(),
        config: {
          ...baseConfig,
          durationWeeks: undefined,
        },
      }),
    );

    const program = await readStoredCustomProgramRecord("user-legacy");

    expect(program?.config.durationWeeks).toBe(10);
    expect(getProgramCurrentWeek(program, new Date(2026, 7, 3))).toBe(10);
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
