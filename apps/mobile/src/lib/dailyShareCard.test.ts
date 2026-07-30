import { describe, expect, it } from "vitest";

import { buildDailyShareText } from "./dailyShareCard";
import type { WorkoutShareStats } from "./workoutShareStats";

function stats(overrides: Partial<WorkoutShareStats> = {}): WorkoutShareStats {
  return {
    title: "Push Day",
    durationLabel: "45 min",
    volumeLabel: "8,540 lb",
    setsLabel: "18 sets",
    topLift: null,
    highlightSets: [],
    hasPersonalRecord: false,
    prCount: 0,
    caloriesLabel: null,
    ...overrides,
  };
}

describe("buildDailyShareText", () => {
  it("leads with the streak day when there is one", () => {
    const text = buildDailyShareText(stats(), { streakDays: 12 });
    expect(text.split("\n")[0]).toBe("Fitfo · Day 12 🔥");
  });

  it("falls back to a plain check with no streak", () => {
    const text = buildDailyShareText(stats());
    expect(text.split("\n")[0]).toBe("Fitfo ✅");
  });

  it("includes title, duration, volume and sets", () => {
    const text = buildDailyShareText(stats());
    expect(text).toContain("Push Day · 45 min");
    expect(text).toContain("8,540 lb · 18 sets");
  });

  it("celebrates a PR with the top lift", () => {
    const text = buildDailyShareText(
      stats({
        hasPersonalRecord: true,
        prCount: 1,
        topLift: {
          id: "s1",
          exerciseName: "Bench Press",
          weightLbs: 185,
          reps: 5,
          label: "185 lb × 5",
        },
      }),
    );
    expect(text).toContain("🏅 PR · Bench Press 185 lb × 5");
  });

  it("pluralizes multiple PRs", () => {
    const text = buildDailyShareText(
      stats({
        hasPersonalRecord: true,
        prCount: 3,
        topLift: {
          id: "s1",
          exerciseName: "Squat",
          weightLbs: 275,
          reps: 3,
          label: "275 lb × 3",
        },
      }),
    );
    expect(text).toContain("🏅 3 PRs · Squat 275 lb × 3");
  });

  it("shows the top set when there is no PR", () => {
    const text = buildDailyShareText(
      stats({
        topLift: {
          id: "s1",
          exerciseName: "Deadlift",
          weightLbs: 315,
          reps: 5,
          label: "315 lb × 5",
        },
      }),
    );
    expect(text).toContain("Top set · Deadlift 315 lb × 5");
  });

  it("skips the volume line for cardio-style sessions without volume", () => {
    const text = buildDailyShareText(stats({ volumeLabel: null, setsLabel: "" }));
    expect(text).not.toContain("· \n");
    expect(text.split("\n")).toHaveLength(3);
  });

  it("always ends with the app tag", () => {
    const lines = buildDailyShareText(stats()).split("\n");
    expect(lines[lines.length - 1]).toBe("fitfo.app");
  });
});
