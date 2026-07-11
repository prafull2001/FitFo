import { describe, expect, it } from "vitest";

import {
  activityMultiplier,
  buildClientVitals,
  computeNutritionTargets,
  formatHeightInches,
} from "./coachClientNutrition";

describe("coachClientNutrition", () => {
  it("formats heights given in inches", () => {
    expect(formatHeightInches(70)).toBe(`5'10"`);
    expect(formatHeightInches(72)).toBe(`6'0"`);
    expect(formatHeightInches("70")).toBe(`5'10"`);
    expect(formatHeightInches(null)).toBeNull();
    expect(formatHeightInches(0)).toBeNull();
  });

  it("maps training frequency onto the activity multiplier (backend parity)", () => {
    expect(activityMultiplier(1)).toBe(1.3);
    expect(activityMultiplier(3)).toBe(1.375);
    expect(activityMultiplier(4)).toBe(1.45);
    expect(activityMultiplier(5)).toBe(1.55);
    expect(activityMultiplier(6)).toBe(1.65);
    expect(activityMultiplier(null)).toBe(1.375);
  });

  it("computes maintenance + macro split for a male client", () => {
    const t = computeNutritionTargets({
      weightLbs: 180,
      heightInches: 70,
      age: 30,
      sex: "male",
      daysPerWeek: 4,
    });
    expect(t).not.toBeNull();
    expect(t!.bmr).toBe(1783);
    expect(t!.activityMult).toBe(1.45);
    expect(t!.maintenance).toBe(2575);
    expect(t!.sexKnown).toBe(true);
    expect(t!.protein).toBe(180);
    expect(t!.fat).toBe(54);
    expect(t!.carbs).toBe(342);
    expect(t!.proteinKcal).toBe(720);
    expect(t!.fatKcal).toBe(486);
  });

  it("uses the female sex term (lower maintenance than male)", () => {
    const female = computeNutritionTargets({
      weightLbs: 180,
      heightInches: 70,
      age: 30,
      sex: "female",
      daysPerWeek: 4,
    });
    expect(female!.maintenance).toBe(2350);
  });

  it("falls back to the neutral midpoint when sex is unknown", () => {
    const t = computeNutritionTargets({
      weightLbs: 180,
      heightInches: 70,
      age: 30,
      sex: null,
      daysPerWeek: 4,
    });
    expect(t!.maintenance).toBe(2475);
    expect(t!.sexKnown).toBe(false);
  });

  it("returns null when weight, height, or age is missing", () => {
    expect(
      computeNutritionTargets({ weightLbs: null, heightInches: 70, age: 30, sex: "male", daysPerWeek: 4 }),
    ).toBeNull();
    expect(
      computeNutritionTargets({ weightLbs: 180, heightInches: null, age: 30, sex: "male", daysPerWeek: 4 }),
    ).toBeNull();
    expect(
      computeNutritionTargets({ weightLbs: 180, heightInches: 70, age: null, sex: "male", daysPerWeek: 4 }),
    ).toBeNull();
  });

  it("builds display vitals + targets from the deep-dive payload", () => {
    const deep = {
      intake: { extra: { body_data: { age: 30, height_inches: 70 } } },
      mobile: { onboarding: { sex: "male", days_per_week: 4, weight_lbs: 175 } },
      weight: [],
    };

    const vitals = buildClientVitals(deep, 180);
    expect(vitals.age).toBe("30");
    expect(vitals.height).toBe(`5'10"`);
    expect(vitals.weight).toBe("180 lb");
    expect(vitals.targets!.maintenance).toBe(2575);
    expect(vitals.targets!.protein).toBe(180);
  });

  it("returns null targets and stats when nothing is known", () => {
    const vitals = buildClientVitals(null, null);
    expect(vitals.age).toBeNull();
    expect(vitals.height).toBeNull();
    expect(vitals.weight).toBeNull();
    expect(vitals.targets).toBeNull();
  });
});
