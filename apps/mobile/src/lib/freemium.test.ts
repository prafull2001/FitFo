import { describe, expect, it } from "vitest";

import {
  canAddWorkoutExercise,
  FREE_WORKOUT_EXERCISES,
  getWorkoutExerciseLimit,
} from "./freemium";

describe("workout exercise limits", () => {
  it("caps free users at FREE_WORKOUT_EXERCISES", () => {
    expect(getWorkoutExerciseLimit(false)).toBe(FREE_WORKOUT_EXERCISES);
    expect(FREE_WORKOUT_EXERCISES).toBe(15);
  });

  it("allows Pro users to add without a cap", () => {
    expect(getWorkoutExerciseLimit(true)).toBeNull();
    expect(canAddWorkoutExercise(100, true)).toBe(true);
  });

  it("allows free users to add until the cap is reached", () => {
    expect(canAddWorkoutExercise(0, false)).toBe(true);
    expect(canAddWorkoutExercise(14, false)).toBe(true);
    expect(canAddWorkoutExercise(15, false)).toBe(false);
  });
});
