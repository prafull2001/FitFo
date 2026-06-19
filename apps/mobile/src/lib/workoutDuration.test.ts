import { describe, expect, it } from "vitest";

import { estimateExerciseMinutes, estimateWorkoutMinutes } from "./workoutDuration";
import type { WorkoutPlan } from "../types";

describe("estimateExerciseMinutes", () => {
  it("maps common set counts to the expected budgets", () => {
    expect(estimateExerciseMinutes(2)).toBe(8);
    expect(estimateExerciseMinutes(3)).toBe(10);
    expect(estimateExerciseMinutes(4)).toBe(12);
  });

  it("extrapolates linearly for other set counts", () => {
    expect(estimateExerciseMinutes(1)).toBe(6);
    expect(estimateExerciseMinutes(5)).toBe(14);
  });
});

describe("estimateWorkoutMinutes", () => {
  it("sums per-exercise budgets across the plan", () => {
    const plan: WorkoutPlan = {
      blocks: [
        {
          label: "Main",
          exercises: [
            { name: "Squat", sets: 4, reps: 8 },
            { name: "RDL", sets: 3, reps: 10 },
            { name: "Calf Raise", sets: 2, reps: 12 },
          ],
        },
      ],
    };

    expect(estimateWorkoutMinutes(plan)).toBe(30);
  });

  it("returns null when the plan has no exercises", () => {
    expect(estimateWorkoutMinutes({ blocks: [{ label: "Empty", exercises: [] }] })).toBeNull();
    expect(estimateWorkoutMinutes(null)).toBeNull();
  });
});
