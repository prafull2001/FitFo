import { describe, expect, it } from "vitest";

import { hasNamedExercise, isMealPlanReady } from "./programWizardGuards";

describe("program wizard guards", () => {
  it("requires at least one named exercise", () => {
    expect(
      hasNamedExercise([
        { workouts: [{ exercises: [{ name: "  " }] }] },
      ]),
    ).toBe(false);
    expect(
      hasNamedExercise([
        { workouts: [{ exercises: [{ name: "Goblet squat" }] }] },
      ]),
    ).toBe(true);
  });

  it("waits for completed meal suggestions", () => {
    expect(isMealPlanReady(true, 7)).toBe(false);
    expect(isMealPlanReady(false, 0)).toBe(false);
    expect(isMealPlanReady(false, 7)).toBe(true);
  });
});
