import { describe, expect, it } from "vitest";

import {
  adjustCardioGoalMinutes,
  applyCardioWeekdayPick,
  clampCardioDurationMin,
  completedCardioMinutesForWeek,
  formatTimerClock,
  isCardioSessionLogged,
  isCardioSessionLoggedOnDate,
} from "./coachingCardio";

describe("coachingCardio helpers", () => {
  it("clamps duration between 5 and 180", () => {
    expect(clampCardioDurationMin(2)).toBe(5);
    expect(clampCardioDurationMin(200)).toBe(180);
    expect(adjustCardioGoalMinutes(20, 5)).toBe(25);
    expect(adjustCardioGoalMinutes(7, -5)).toBe(5);
  });

  it("swaps weekday picks on conflict", () => {
    const next = applyCardioWeekdayPick({ c1: 0, c2: 2 }, "c2", 0);
    expect(next.c1).toBeNull();
    expect(next.c2).toBe(0);
  });

  it("detects logged sessions by source id", () => {
    expect(
      isCardioSessionLogged(
        { id: "c1", weekday: 1, modality: "Bike", duration_min: 20 },
        [{ id: "l1", date: "2026-07-20", modality: "Bike", source_cardio_id: "c1", program_week: 1 }],
        1,
      ),
    ).toBe(true);
  });

  it("only completes today's cardio with a log from today", () => {
    const logs = [
      {
        id: "l1",
        date: "2026-07-29",
        modality: "Bike",
        source_cardio_id: "c1",
        program_week: 1,
      },
    ];
    expect(isCardioSessionLoggedOnDate("c1", logs, 1, "2026-07-29")).toBe(true);
    expect(isCardioSessionLoggedOnDate("c1", logs, 1, "2026-07-30")).toBe(false);
  });

  it("formats timer clock", () => {
    expect(formatTimerClock(125)).toBe("02:05");
  });

  it("totals flexible cardio sessions within the selected program week", () => {
    expect(completedCardioMinutesForWeek([
      { id: "a", date: "2026-07-20", modality: "Walk", duration_min: 30, program_week: 1 },
      { id: "b", date: "2026-07-22", modality: "Bike", duration_min: 45, program_week: 1 },
      { id: "c", date: "2026-07-29", modality: "Run", duration_min: 60, program_week: 2 },
    ], 1)).toBe(75);
  });
});
