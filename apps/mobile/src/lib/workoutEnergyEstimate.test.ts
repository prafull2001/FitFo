import { describe, expect, it } from "vitest";

import type { ActiveExercisePreview } from "../types";
import { buildWorkoutEnergySummary, countCompletedSets } from "./workoutEnergyEstimate";

const sampleExercise: ActiveExercisePreview = {
  id: "1",
  name: "Bench Press",
  subtitle: "",
  blockName: null,
  notes: null,
  restSeconds: 90,
  sets: [
    {
      id: "s1",
      label: "Set 1",
      targetReps: 5,
      targetDurationSec: null,
      loggedWeight: "185",
      loggedReps: "5",
      completed: true,
    },
  ],
};

describe("buildWorkoutEnergySummary", () => {
  it("returns active and afterburn calories for a real session", () => {
    const summary = buildWorkoutEnergySummary({
      activeDurationSeconds: 3600,
      bodyWeightLbs: 170,
      exercises: [sampleExercise],
    });
    expect(summary).not.toBeNull();
    expect(summary?.activeCaloriesKcal).toBeGreaterThan(300);
    expect(summary?.afterburnCaloriesKcal).toBeGreaterThan(0);
    expect(summary?.totalEffectKcal).toBe(
      (summary?.activeCaloriesKcal ?? 0) + (summary?.afterburnCaloriesKcal ?? 0),
    );
  });

  it("returns null when duration is unusable", () => {
    expect(buildWorkoutEnergySummary({ activeDurationSeconds: 0 })).toBeNull();
  });
});

describe("countCompletedSets", () => {
  it("counts only completed, non-skipped sets", () => {
    expect(countCompletedSets([sampleExercise])).toBe(1);
  });
});
