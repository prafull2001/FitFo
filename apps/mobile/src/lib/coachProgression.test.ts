import { describe, expect, it } from "vitest";

import {
  buildDeterministicSetRecommendation,
  formatCoachSetRecommendation,
  getWeightIncrement,
  recommendNextWorkingSet,
} from "./coachProgression";
import type { WorkoutContext } from "./chat";

describe("coachProgression", () => {
  it("does not increase reps when weight goes up", () => {
    const recommendation = recommendNextWorkingSet({
      lastSet: { weight: 165, reps: 5, rir: 4, weightUnit: "lb" },
      targetReps: 5,
      exerciseName: "Barbell Bench Press",
      nextSetNumber: 2,
      totalSets: 3,
    });

    expect(recommendation.weight).toBeGreaterThan(165);
    expect(recommendation.reps).toBeLessThanOrEqual(5);
    expect(recommendation.reps).not.toBe(10);
  });

  it("repeats early compound sets at 2 RIR when performance is stable", () => {
    const recommendation = recommendNextWorkingSet({
      lastSet: { weight: 165, reps: 5, rir: 2, weightUnit: "lb" },
      targetReps: 5,
      exerciseName: "Barbell Bench Press",
      nextSetNumber: 2,
      totalSets: 3,
    });

    expect(recommendation).toMatchObject({
      weight: 165,
      reps: 5,
      weightUnit: "lb",
    });
    expect(recommendation.rationale.toLowerCase()).toMatch(/groove|repeat|2 rir/);
  });

  it("adds one rep at the same weight when RIR is high and below target", () => {
    const recommendation = recommendNextWorkingSet({
      lastSet: { weight: 165, reps: 5, rir: 4, weightUnit: "lb" },
      targetReps: 8,
      exerciseName: "Barbell Bench Press",
      nextSetNumber: 2,
      totalSets: 3,
    });

    expect(recommendation).toMatchObject({
      weight: 165,
      reps: 6,
    });
  });

  it("trims load on failure when fatigue already showed up", () => {
    const recommendation = recommendNextWorkingSet({
      lastSet: { weight: 225, reps: 6, rir: 0, weightUnit: "lb" },
      previousSet: { weight: 225, reps: 8, rir: 2, weightUnit: "lb" },
      targetReps: 8,
      exerciseName: "Barbell Back Squat",
      nextSetNumber: 3,
      totalSets: 3,
    });

    expect(recommendation.weight).toBeLessThan(225);
    expect(recommendation.reps).toBe(6);
  });

  it("drops reps on isolation failure instead of always repeating the same rule", () => {
    const recommendation = recommendNextWorkingSet({
      lastSet: { weight: 25, reps: 12, rir: 0, weightUnit: "lb" },
      targetReps: 12,
      exerciseName: "Hammer Curl",
      nextSetNumber: 2,
      totalSets: 3,
    });

    expect(recommendation.weight).toBe(25);
    expect(recommendation.reps).toBe(10);
  });

  it("reacts to rep slip at 2 RIR instead of blindly repeating", () => {
    const recommendation = recommendNextWorkingSet({
      lastSet: { weight: 185, reps: 5, rir: 2, weightUnit: "lb" },
      previousSet: { weight: 185, reps: 7, rir: 2, weightUnit: "lb" },
      targetReps: 8,
      exerciseName: "Barbell Bench Press",
      nextSetNumber: 3,
      totalSets: 3,
    });

    expect(recommendation.weight).toBeLessThan(185);
    expect(recommendation.reps).toBe(5);
  });

  it("can bump weight on a late set when early sets were easy", () => {
    const recommendation = recommendNextWorkingSet({
      lastSet: { weight: 135, reps: 8, rir: 2, weightUnit: "lb" },
      previousSet: { weight: 135, reps: 8, rir: 4, weightUnit: "lb" },
      targetReps: 8,
      exerciseName: "Barbell Bench Press",
      nextSetNumber: 3,
      totalSets: 3,
    });

    expect(recommendation.weight).toBeGreaterThan(135);
    expect(recommendation.reps).toBe(8);
  });

  it("uses smaller jumps for isolation work", () => {
    expect(getWeightIncrement("Hammer Curl", "lb")).toBe(2.5);
    expect(getWeightIncrement("Barbell Bench Press", "lb")).toBe(5);
  });

  it("formats a coach-facing recommendation string", () => {
    expect(
      formatCoachSetRecommendation({
        weight: 170,
        reps: 5,
        weightUnit: "lb",
        rationale: "Add weight and keep reps the same.",
      }),
    ).toBe("**170 lb** for **5 reps**. Add weight and keep reps the same.");
  });

  it("builds deterministic recommendation for 165x5 without jumping to 170x10", () => {
    const workout: WorkoutContext = {
      current_exercise_index: 1,
      current_exercise_name: "Barbell Bench Press",
      current_set_number: 2,
      current_set_target_summary: "5 reps target",
      has_pending_set_on_focus_exercise: true,
      exercises: [
        {
          name: "Barbell Bench Press",
          sets: 3,
          reps: 5,
          sets_completed: 1,
          logged_sets: [
            {
              set_number: 1,
              weight: "165",
              weight_unit: "lb",
              reps: "5",
              rir: "2",
              completed: true,
              skipped: false,
            },
          ],
        },
      ],
    };

    const recommendation = buildDeterministicSetRecommendation(workout, {
      kind: "next_set",
    });

    expect(recommendation).toContain("165 lb");
    expect(recommendation).toContain("5 reps");
    expect(recommendation).not.toContain("10 reps");
  });
});
