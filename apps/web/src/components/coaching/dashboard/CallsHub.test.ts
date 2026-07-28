import { describe, expect, it } from "vitest";

import {
  TIME_SLOTS,
  buildMonthGrid,
  dateFromKey,
  dateKeyOf,
  joinLocalInputValue,
  splitLocalInputValue,
} from "./CallsHub";

describe("schedule modal date helpers", () => {
  it("round-trips a datetime-local value through split/join", () => {
    const value = "2026-07-29T18:00";
    const { date, time } = splitLocalInputValue(value);
    expect(date).toBe("2026-07-29");
    expect(time).toBe("18:00");
    expect(joinLocalInputValue(date, time)).toBe(value);
  });

  it("falls back to 6pm when the time half is missing", () => {
    expect(joinLocalInputValue("2026-07-29", "")).toBe("2026-07-29T18:00");
    expect(splitLocalInputValue("")).toEqual({ date: "", time: "" });
  });

  it("keys dates by local calendar day, not UTC", () => {
    // 11pm local on the 29th must stay the 29th even when UTC has rolled over.
    const late = new Date(2026, 6, 29, 23, 30);
    expect(dateKeyOf(late)).toBe("2026-07-29");
    const early = new Date(2026, 6, 29, 0, 15);
    expect(dateKeyOf(early)).toBe("2026-07-29");
  });

  it("parses a day key back to local midnight", () => {
    const d = dateFromKey("2026-07-29");
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(6);
    expect(d.getDate()).toBe(29);
    expect(d.getHours()).toBe(0);
    // Round-tripping must be stable regardless of the runner's timezone.
    expect(dateKeyOf(d)).toBe("2026-07-29");
  });

  it("builds a stable 6-week Sunday-first grid containing the month", () => {
    const grid = buildMonthGrid(new Date(2026, 6, 1));
    expect(grid).toHaveLength(42);
    expect(grid[0].getDay()).toBe(0);
    expect(grid[41].getDay()).toBe(6);
    // Every day of July 2026 is present.
    const keys = new Set(grid.map(dateKeyOf));
    for (let day = 1; day <= 31; day += 1) {
      expect(keys.has(dateKeyOf(new Date(2026, 6, day)))).toBe(true);
    }
  });

  it("keeps the grid 42 cells even for a month starting on Sunday", () => {
    // Feb 2026 starts on a Sunday — the edge case that can collapse to 5 rows.
    const grid = buildMonthGrid(new Date(2026, 1, 1));
    expect(grid).toHaveLength(42);
    expect(dateKeyOf(grid[0])).toBe("2026-02-01");
  });

  it("crosses a year boundary correctly", () => {
    const grid = buildMonthGrid(new Date(2026, 11, 1));
    const keys = grid.map(dateKeyOf);
    expect(keys).toContain("2026-12-31");
    expect(keys.some((k) => k.startsWith("2027-01"))).toBe(true);
  });

  it("offers half-hour slots from 5:00 to 22:30", () => {
    expect(TIME_SLOTS).toHaveLength(36);
    expect(TIME_SLOTS[0]).toBe("05:00");
    expect(TIME_SLOTS[1]).toBe("05:30");
    expect(TIME_SLOTS[TIME_SLOTS.length - 1]).toBe("22:30");
    // Slots must be valid HH:mm so joinLocalInputValue yields a parsable value.
    for (const slot of TIME_SLOTS) {
      expect(slot).toMatch(/^\d{2}:\d{2}$/);
      expect(Number.isNaN(new Date(`2026-07-29T${slot}`).getTime())).toBe(false);
    }
  });

  it("lexicographic day-key compare matches chronological order", () => {
    // The calendar disables past days with a plain string compare.
    expect(dateKeyOf(new Date(2026, 6, 9)) < dateKeyOf(new Date(2026, 6, 10))).toBe(true);
    expect(dateKeyOf(new Date(2026, 6, 31)) < dateKeyOf(new Date(2026, 7, 1))).toBe(true);
    expect(dateKeyOf(new Date(2026, 11, 31)) < dateKeyOf(new Date(2027, 0, 1))).toBe(true);
  });
});
