import { describe, expect, it } from "vitest";

import {
  activityMultiplier,
  analyzeClientMessages,
  buildDirectMessageProfileSummary,
  buildDmNutritionTargets,
  calculateTargetMacros,
  CALORIE_MODE_HEADINGS,
  CALORIE_OFFSETS,
  calorieModeDifferenceLabel,
  computeNutritionTargets,
  defaultCalorieModeFromGoal,
  deriveDefaultCalorieMode,
  formatHeightInches,
  isCalorieTargetMode,
  topicsForMessageText,
  type CalorieTargetMode,
} from "./directMessageClientContext";
import type { ClientDeepDive, CoachRoomChatMessage, CohortClient } from "./coachingApi";

const ALL_MODES: CalorieTargetMode[] = [
  "hard_cut",
  "light_cut",
  "maintain",
  "lean_bulk",
  "hard_bulk",
];

describe("directMessageClientContext", () => {
  it("detects program and nutrition topics in client text", () => {
    expect(topicsForMessageText("When will the program be ready?")).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "program" })]),
    );
    expect(topicsForMessageText("Where is the meal plan?")).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "nutrition" })]),
    );
  });

  it("summarizes recent client messages for the coach sidebar", () => {
    const messages: CoachRoomChatMessage[] = [
      {
        id: "1",
        content: "Hey man! When will the program be ready so I can get started? ;)",
        created_at: "2026-07-09T08:07:00Z",
        message_type: "text",
        attachments: [],
        author: { id: "client-1", name: "Hermann", is_coach: false },
      },
      {
        id: "2",
        content: "Where is the meal plan?",
        created_at: "2026-07-09T15:07:00Z",
        message_type: "text",
        attachments: [],
        author: { id: "client-1", name: "Hermann", is_coach: false },
      },
    ];

    const { topics, highlights } = analyzeClientMessages(messages, "coach-1");
    expect(topics.map((t) => t.id).sort()).toEqual(["nutrition", "program"]);
    expect(highlights).toHaveLength(2);
  });

  it("formats heights given in inches", () => {
    expect(formatHeightInches(70)).toBe(`5'10"`);
    expect(formatHeightInches(72)).toBe(`6'0"`);
    expect(formatHeightInches("70")).toBe(`5'10"`);
    expect(formatHeightInches(`5'10`)).toBe(`5'10"`);
    expect(formatHeightInches(null)).toBeNull();
    expect(formatHeightInches(0)).toBeNull();
    // Incomplete onboarding (feet blank, inches-only) must not show 0'7".
    expect(formatHeightInches(7)).toBeNull();
    expect(formatHeightInches(12)).toBeNull();
  });

  it("hides nutrition when height is implausible", () => {
    const deep = {
      client: { id: "client-1" },
      intake: {
        sex: "prefer_not_to_say",
        extra: { body_data: { age: 18, height_inches: 7, weight_lbs: 175 } },
      },
    } as unknown as ClientDeepDive;
    const profile = buildDirectMessageProfileSummary(deep, null);
    expect(profile.height).toBeNull();
    expect(profile.gender).toBe("Unspecified");
    expect(buildDmNutritionTargets(deep, null, "6 days / week")).toBeNull();
  });

  it("builds age/height/weight/gender stats from intake body data", () => {
    const deep = {
      client: { id: "client-1" },
      intake: {
        sex: "female",
        extra: {
          body_data: { age: 24, height_inches: 70, weight_lbs: 181 },
        },
      },
    } as unknown as ClientDeepDive;

    const profile = buildDirectMessageProfileSummary(deep, null);
    expect(profile.age).toBe("24");
    expect(profile.height).toBe(`5'10"`);
    expect(profile.weight).toBe("181 lb");
    expect(profile.gender).toBe("Female");
  });

  it("falls back to mobile onboarding for stats and prefers today's weight", () => {
    const deep = {
      client: { id: "client-1" },
      mobile: {
        profile: {},
        onboarding: { age: 31, height_inches: 66, weight_lbs: 150, sex: "male" },
        body_weight: [],
        completed_workouts: [],
        lifts: [],
      },
    } as unknown as ClientDeepDive;
    const cohort = {
      id: "client-1",
      weight_today: { weight_lbs: 148.6, rolling_7day_lbs: null },
    } as unknown as CohortClient;

    const profile = buildDirectMessageProfileSummary(deep, cohort);
    expect(profile.age).toBe("31");
    expect(profile.height).toBe(`5'6"`);
    expect(profile.weight).toBe("149 lb");
    expect(profile.gender).toBe("Male");
  });

  it("returns null stats when nothing is known", () => {
    const profile = buildDirectMessageProfileSummary(null, null);
    expect(profile.age).toBeNull();
    expect(profile.height).toBeNull();
    expect(profile.weight).toBeNull();
    expect(profile.gender).toBeNull();
  });

  describe("nutrition targets", () => {
    it("always uses moderate activity (1.55)", () => {
      expect(activityMultiplier(1)).toBe(1.55);
      expect(activityMultiplier(3)).toBe(1.55);
      expect(activityMultiplier(6)).toBe(1.55);
      expect(activityMultiplier(null)).toBe(1.55);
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
      expect(t!.activityMult).toBe(1.55);
      expect(t!.maintenance).toBe(2775);
      expect(t!.sexKnown).toBe(true);
      // 1 g/lb protein, 0.3 g/lb fat, rest carbs.
      expect(t!.protein).toBe(180);
      expect(t!.fat).toBe(54);
      expect(t!.carbs).toBe(392);
      expect(t!.proteinKcal).toBe(720);
      expect(t!.fatKcal).toBe(486);
      // Calories roughly reconcile to maintenance.
      expect(t!.proteinKcal + t!.fatKcal + t!.carbsKcal).toBeCloseTo(t!.maintenance, -2);
    });

    it("uses the female sex term (lower maintenance than male)", () => {
      const female = computeNutritionTargets({
        weightLbs: 180,
        heightInches: 70,
        age: 30,
        sex: "female",
        daysPerWeek: 4,
      });
      expect(female!.maintenance).toBe(2500);
      expect(female!.sexKnown).toBe(true);
    });

    it("falls back to the neutral midpoint when sex is unknown", () => {
      const t = computeNutritionTargets({
        weightLbs: 180,
        heightInches: 70,
        age: 30,
        sex: null,
        daysPerWeek: 4,
      });
      expect(t!.maintenance).toBe(2625);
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

    it("resolves inputs from the deep-dive payload and today's weight", () => {
      const deep = {
        client: { id: "client-1" },
        intake: { extra: { body_data: { age: 30, height_inches: 70 } } },
        mobile: {
          profile: {},
          onboarding: { sex: "male", days_per_week: 4, weight_lbs: 175 },
          body_weight: [],
          completed_workouts: [],
          lifts: [],
        },
      } as unknown as ClientDeepDive;
      const cohort = {
        id: "client-1",
        weight_today: { weight_lbs: 180, rolling_7day_lbs: null },
      } as unknown as CohortClient;

      const t = buildDmNutritionTargets(deep, cohort, "4 days / week");
      expect(t!.maintenance).toBe(2775);
      expect(t!.protein).toBe(180);
    });
  });
});

describe("calorie target modes", () => {
  // Example client from the spec: 168 lb, 2,550 kcal maintenance.
  const MAINTENANCE = 2550;
  const WEIGHT = 168;
  const calc = (mode: CalorieTargetMode) =>
    calculateTargetMacros({ maintenanceCalories: MAINTENANCE, weightLb: WEIGHT, mode });

  it("uses the correct fixed calorie offset for each mode (no percentages)", () => {
    expect(CALORIE_OFFSETS).toEqual({
      hard_cut: -500,
      light_cut: -250,
      maintain: 0,
      lean_bulk: 250,
      hard_bulk: 500,
    });
    expect(calc("hard_cut").targetCalories).toBe(2050);
    expect(calc("light_cut").targetCalories).toBe(2300);
    expect(calc("maintain").targetCalories).toBe(2550);
    expect(calc("lean_bulk").targetCalories).toBe(2800);
    expect(calc("hard_bulk").targetCalories).toBe(3050);
  });

  it("matches the spec's expected macros for the example client", () => {
    expect(calc("hard_cut")).toEqual({ targetCalories: 2050, proteinGrams: 168, carbGrams: 232, fatGrams: 50 });
    expect(calc("light_cut")).toEqual({ targetCalories: 2300, proteinGrams: 168, carbGrams: 295, fatGrams: 50 });
    expect(calc("maintain")).toEqual({ targetCalories: 2550, proteinGrams: 168, carbGrams: 357, fatGrams: 50 });
    expect(calc("lean_bulk")).toEqual({ targetCalories: 2800, proteinGrams: 168, carbGrams: 420, fatGrams: 50 });
    expect(calc("hard_bulk")).toEqual({ targetCalories: 3050, proteinGrams: 168, carbGrams: 482, fatGrams: 50 });
  });

  it("keeps protein constant (1 g/lb) across all five modes", () => {
    const proteins = ALL_MODES.map((m) => calc(m).proteinGrams);
    expect(new Set(proteins)).toEqual(new Set([168]));
  });

  it("keeps fat constant (0.3 g/lb) across all five modes", () => {
    const fats = ALL_MODES.map((m) => calc(m).fatGrams);
    expect(new Set(fats)).toEqual(new Set([50]));
  });

  it("varies carbs with the remaining calories", () => {
    const carbs = ALL_MODES.map((m) => calc(m).carbGrams);
    // Strictly increasing from hard cut → hard bulk.
    for (let i = 1; i < carbs.length; i += 1) {
      expect(carbs[i]).toBeGreaterThan(carbs[i - 1]);
    }
  });

  it("reconciles macro calories to the target within 4 kcal (rounding tolerance)", () => {
    for (const mode of ALL_MODES) {
      const { targetCalories, proteinGrams, carbGrams, fatGrams } = calc(mode);
      const macroKcal = proteinGrams * 4 + carbGrams * 4 + fatGrams * 9;
      expect(Math.abs(macroKcal - targetCalories)).toBeLessThanOrEqual(4);
    }
  });

  it("never produces negative carbs, even when protein + fat exceed the target", () => {
    // Tiny target with a heavy client: protein + fat calories overshoot.
    const result = calculateTargetMacros({ maintenanceCalories: 500, weightLb: 300, mode: "hard_cut" });
    expect(result.targetCalories).toBe(0);
    expect(result.carbGrams).toBe(0);
    expect(result.carbGrams).toBeGreaterThanOrEqual(0);
  });

  it("does not hardcode calories or body weight — scales with inputs", () => {
    const light = calculateTargetMacros({ maintenanceCalories: 2000, weightLb: 150, mode: "maintain" });
    expect(light.proteinGrams).toBe(150);
    expect(light.fatGrams).toBe(45);
    expect(light.targetCalories).toBe(2000);
  });

  it("renders the dynamic card heading per mode", () => {
    expect(CALORIE_MODE_HEADINGS.hard_cut).toBe("CUT");
    expect(CALORIE_MODE_HEADINGS.light_cut).toBe("LIGHT CUT");
    expect(CALORIE_MODE_HEADINGS.maintain).toBe("MAINTAIN");
    expect(CALORIE_MODE_HEADINGS.lean_bulk).toBe("LIGHT BULK");
    expect(CALORIE_MODE_HEADINGS.hard_bulk).toBe("BULK");
  });

  it("labels the difference from maintenance", () => {
    expect(calorieModeDifferenceLabel("hard_cut")).toBe("500 kcal deficit");
    expect(calorieModeDifferenceLabel("light_cut")).toBe("250 kcal deficit");
    expect(calorieModeDifferenceLabel("maintain")).toBe("Maintenance target");
    expect(calorieModeDifferenceLabel("lean_bulk")).toBe("250 kcal surplus");
    expect(calorieModeDifferenceLabel("hard_bulk")).toBe("500 kcal surplus");
  });

  it("defaults the mode from the client's intake goal", () => {
    expect(defaultCalorieModeFromGoal("lose_fat_keep_muscle")).toBe("light_cut");
    expect(defaultCalorieModeFromGoal("build_muscle")).toBe("lean_bulk");
    expect(defaultCalorieModeFromGoal("recomp")).toBe("maintain");
    expect(defaultCalorieModeFromGoal("get_stronger")).toBe("maintain");
    expect(defaultCalorieModeFromGoal("I want to cut body fat")).toBe("light_cut");
    expect(defaultCalorieModeFromGoal("trying to gain size")).toBe("lean_bulk");
    expect(defaultCalorieModeFromGoal(null)).toBe("maintain");
  });

  it("derives the default mode from a deep-dive payload", () => {
    const deep = { intake: { primary_goal: "lose_fat_keep_muscle" } } as unknown as ClientDeepDive;
    expect(deriveDefaultCalorieMode(deep)).toBe("light_cut");
    expect(deriveDefaultCalorieMode(null)).toBe("maintain");
  });

  it("validates calorie-mode strings", () => {
    expect(isCalorieTargetMode("hard_bulk")).toBe(true);
    expect(isCalorieTargetMode("maintain")).toBe(true);
    expect(isCalorieTargetMode("bulk")).toBe(false);
    expect(isCalorieTargetMode(null)).toBe(false);
    expect(isCalorieTargetMode(42)).toBe(false);
  });
});
