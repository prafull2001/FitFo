import { describe, expect, it } from "vitest";

import { challengeStartsLabel } from "./challenges";

// All times built with local-time constructors so assertions hold in any
// machine timezone. Baseline: Wednesday 2026-07-29 15:00 local.
const NOW = new Date(2026, 6, 29, 15, 0, 0).getTime();

function localIso(year: number, month: number, day: number, hour = 12): string {
  return new Date(year, month, day, hour).toISOString();
}

function pending(startAt: string | null) {
  return { status: "pending" as const, start_at: startAt };
}

describe("challengeStartsLabel", () => {
  it("is null for active challenges", () => {
    expect(
      challengeStartsLabel(
        { status: "active", start_at: localIso(2026, 7, 3) },
        NOW,
      ),
    ).toBeNull();
  });

  it("is null for pending challenges whose start already passed", () => {
    expect(
      challengeStartsLabel(pending(localIso(2026, 6, 28)), NOW),
    ).toBeNull();
  });

  it("says today for a start later today", () => {
    expect(
      challengeStartsLabel(pending(localIso(2026, 6, 29, 22)), NOW),
    ).toBe("Starts today");
  });

  it("says tomorrow for a next-day start", () => {
    expect(
      challengeStartsLabel(pending(localIso(2026, 6, 30, 18)), NOW),
    ).toBe("Starts tomorrow");
  });

  it("names the weekday inside a week", () => {
    // 2026-08-03 is a Monday, 5 days out from the Wednesday baseline.
    expect(challengeStartsLabel(pending(localIso(2026, 7, 3)), NOW)).toBe(
      "Starts Monday",
    );
  });

  it("falls back to a date beyond a week", () => {
    const label = challengeStartsLabel(pending(localIso(2026, 7, 20)), NOW);
    expect(label).toMatch(/^Starts /);
    expect(label).toContain("20");
  });

  it("handles missing or garbage start dates", () => {
    expect(challengeStartsLabel(pending(null), NOW)).toBeNull();
    expect(challengeStartsLabel(pending("not-a-date"), NOW)).toBeNull();
  });
});
