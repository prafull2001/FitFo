import { describe, expect, it } from "vitest";

import {
  countWorkoutPlanSets,
  estimateExerciseSeconds,
  estimateWorkoutMinutes,
} from "./workoutDuration";
import type { WorkoutPlan } from "../types";

describe("estimateExerciseSeconds", () => {
  it("accounts for sets, reps, and rest", () => {
    // 45 setup + 3 × (10 reps × 3.5 + 90 rest) = 45 + 3 × 125 = 420
    expect(
      estimateExerciseSeconds({ sets: 3, reps: 10, rest_sec: 90 }),
    ).toBe(420);
  });

  it("uses a timed hold instead of reps when provided", () => {
    // 45 setup + 4 × (30 hold + 60 rest) = 45 + 360 = 405
    expect(
      estimateExerciseSeconds({ sets: 4, duration_sec: 30, rest_sec: 60 }),
    ).toBe(405);
  });

  it("falls back to defaults when fields are missing", () => {
    // 45 setup + 3 × (10 reps × 3.5 + 75 rest) = 45 + 3 × 110 = 375
    expect(estimateExerciseSeconds({})).toBe(375);
  });

  it("parses string ranges like coaching prescriptions", () => {
    // 45 + 2 × (10 × 3.5 + 90) = 45 + 2 × 125 = 295
    expect(
      estimateExerciseSeconds({
        sets: "2",
        reps: "10-15",
        rest_sec: 90,
      }),
    ).toBe(295);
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

    // Squat: 45 + 4×(28+75)=457; RDL: 45 + 3×(35+75)=375; Calf: 45 + 2×(42+75)=279
    // total = 1111s → round(1111/60) = 19
    expect(estimateWorkoutMinutes(plan)).toBe(19);
  });

  it("returns null when the plan has no exercises", () => {
    expect(estimateWorkoutMinutes({ blocks: [{ label: "Empty", exercises: [] }] })).toBeNull();
    expect(estimateWorkoutMinutes(null)).toBeNull();
  });

  it("ignores a stale estimated_minutes when exercises are present", () => {
    const plan: WorkoutPlan = {
      estimated_minutes: 54,
      blocks: [
        {
          label: "Main",
          exercises: [{ name: "Squat", sets: 4, reps: 8, rest_sec: 90 }],
        },
      ],
    };
    // 45 + 4 × (8×3.5 + 90) = 45 + 4 × 118 = 517s → 9 min
    expect(estimateWorkoutMinutes(plan)).toBe(9);
  });

  it("falls back to estimated_minutes when the plan has no exercises", () => {
    expect(
      estimateWorkoutMinutes({
        estimated_minutes: 40,
        blocks: [{ label: "Empty", exercises: [] }],
      }),
    ).toBe(40);
  });

  it("coerces string sets/reps so badges never show NaN", () => {
    const plan = {
      blocks: [
        {
          label: "Main",
          exercises: [
            { name: "Bench", sets: "2", reps: "10-15", rest_sec: 90 },
            { name: "Row", sets: "2", reps: "10-12", rest_sec: 90 },
            { name: "Fly", sets: "2", reps: 12, rest_sec: 60 },
          ],
        },
      ],
    } as unknown as WorkoutPlan;
    const minutes = estimateWorkoutMinutes(plan);
    expect(minutes).not.toBeNull();
    expect(Number.isFinite(minutes!)).toBe(true);
    expect(minutes!).toBeGreaterThan(0);
  });
});

describe("countWorkoutPlanSets", () => {
  it("sums numeric sets", () => {
    expect(
      countWorkoutPlanSets({
        blocks: [
          {
            label: "Main",
            exercises: [
              { name: "A", sets: 3, reps: 10 },
              { name: "B", sets: 2, reps: 12 },
            ],
          },
        ],
      } as WorkoutPlan),
    ).toBe(5);
  });

  it("does not concatenate string set counts", () => {
    expect(
      countWorkoutPlanSets({
        blocks: [
          {
            label: "Main",
            exercises: Array.from({ length: 7 }, (_, i) => ({
              name: `Ex ${i}`,
              sets: "2",
              reps: 10,
            })),
          },
        ],
      } as unknown as WorkoutPlan),
    ).toBe(14);
  });
});
