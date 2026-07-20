import { describe, expect, it } from "vitest";

import { formatDailyLogSummary } from "./CheckInsPanel";

describe("formatDailyLogSummary", () => {
  it("returns em dash when missing", () => {
    expect(formatDailyLogSummary(null)).toBe("—");
    expect(formatDailyLogSummary(undefined)).toBe("—");
  });

  it("joins logged objective fields", () => {
    expect(
      formatDailyLogSummary({
        weight: 185.4,
        daily_steps: 8200,
        cardio_minutes: 25,
        cardio_modality: "bike",
        workout_completed: "yes",
      }),
    ).toBe("185 lb · 8.2k steps · Cardio 25m Bike · Strength: Yes");
  });

  it("falls back to Logged when row exists without details", () => {
    expect(formatDailyLogSummary({ date: "2026-07-20" })).toBe("Logged");
  });
});
