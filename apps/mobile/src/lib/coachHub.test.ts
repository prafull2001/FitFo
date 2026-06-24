import { describe, expect, it } from "vitest";

import { checkInBadgeLabel, liveBadgeLabel } from "./coachHub";

describe("checkInBadgeLabel", () => {
  it("shows Submitted when this week is done", () => {
    expect(checkInBadgeLabel({ submittedThisWeek: true, daysLeft: 3 })).toBe("Submitted");
  });

  it("shows Due today on the final day", () => {
    expect(checkInBadgeLabel({ submittedThisWeek: false, daysLeft: 1 })).toBe("Due today");
    expect(checkInBadgeLabel({ submittedThisWeek: false, daysLeft: 0 })).toBe("Due today");
  });

  it("counts down the remaining days", () => {
    expect(checkInBadgeLabel({ submittedThisWeek: false, daysLeft: 4 })).toBe("Due in 4 days");
    expect(checkInBadgeLabel({ submittedThisWeek: false, daysLeft: 2 })).toBe("Due in 2 days");
  });

  it("falls back gracefully without a count", () => {
    expect(checkInBadgeLabel({ submittedThisWeek: false, daysLeft: null })).toBe("Due this week");
  });
});

describe("liveBadgeLabel", () => {
  it("maps each live state", () => {
    expect(liveBadgeLabel({ status: "none" })).toBe("No live scheduled");
    expect(liveBadgeLabel({ status: "live" })).toBe("Live now");
    expect(liveBadgeLabel({ status: "replay" })).toBe("Replay available");
  });

  it("formats the next scheduled time with a Next: prefix", () => {
    const label = liveBadgeLabel({
      status: "scheduled",
      scheduledStartAt: "2026-07-02T20:00:00Z",
    });
    expect(label.startsWith("Next:")).toBe(true);
  });
});
