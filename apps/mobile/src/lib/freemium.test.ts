import { describe, expect, it } from "vitest";

import {
  canAddWorkoutExercise,
  canCreateCustomExercise,
  FREE_CUSTOM_EXERCISES,
  FREE_WORKOUT_EXERCISES,
  getCustomExerciseLimit,
  getWorkoutExerciseLimit,
  remainingCustomExerciseSlots,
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

describe("custom exercise limits", () => {
  it("caps free users at FREE_CUSTOM_EXERCISES", () => {
    expect(getCustomExerciseLimit(false)).toBe(FREE_CUSTOM_EXERCISES);
    expect(FREE_CUSTOM_EXERCISES).toBe(4);
  });

  it("allows Pro users to create without a cap", () => {
    expect(getCustomExerciseLimit(true)).toBeNull();
    expect(canCreateCustomExercise(100, true)).toBe(true);
  });

  it("allows free users to create until the cap is reached", () => {
    expect(canCreateCustomExercise(0, false)).toBe(true);
    expect(canCreateCustomExercise(3, false)).toBe(true);
    expect(canCreateCustomExercise(4, false)).toBe(false);
  });

  it("reports remaining free custom exercise slots", () => {
    expect(remainingCustomExerciseSlots({ count: 1, isPro: false })).toBe(3);
    expect(remainingCustomExerciseSlots({ count: 4, isPro: false })).toBe(0);
    expect(remainingCustomExerciseSlots({ count: 4, isPro: true })).toBeNull();
  });
});
