import { describe, expect, it } from "vitest";

import { buildWeekDays } from "./SchedulePanel";

function keys(days: Date[]): string[] {
  return days.map(
    (d) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate(),
      ).padStart(2, "0")}`,
  );
}

describe("buildWeekDays", () => {
  it("returns Sunday through Saturday for a midweek anchor", () => {
    // 2026-07-30 is a Thursday.
    const days = buildWeekDays(new Date(2026, 6, 30));
    expect(days).toHaveLength(7);
    expect(keys(days)).toEqual([
      "2026-07-26",
      "2026-07-27",
      "2026-07-28",
      "2026-07-29",
      "2026-07-30",
      "2026-07-31",
      "2026-08-01",
    ]);
  });

  it("keeps a Sunday anchor as the first day rather than jumping back a week", () => {
    const days = buildWeekDays(new Date(2026, 6, 26));
    expect(keys(days)[0]).toBe("2026-07-26");
    expect(days[0].getDay()).toBe(0);
  });

  it("keeps a Saturday anchor as the last day", () => {
    const days = buildWeekDays(new Date(2026, 7, 1));
    expect(keys(days)[6]).toBe("2026-08-01");
    expect(days[6].getDay()).toBe(6);
  });

  it("spans a year boundary without losing days", () => {
    // 2026-12-31 is a Thursday, so the week runs into January.
    const days = buildWeekDays(new Date(2026, 11, 31));
    expect(keys(days)).toEqual([
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });

  it("does not mutate the anchor it was given", () => {
    const anchor = new Date(2026, 6, 30);
    buildWeekDays(anchor);
    expect(anchor.getDate()).toBe(30);
  });

  it("always starts on Sunday and ends on Saturday, whatever the anchor", () => {
    for (let offset = 0; offset < 40; offset += 1) {
      const anchor = new Date(2026, 0, 1 + offset);
      const days = buildWeekDays(anchor);
      expect(days[0].getDay()).toBe(0);
      expect(days[6].getDay()).toBe(6);
    }
  });
});
