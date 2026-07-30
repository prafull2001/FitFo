import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      storage.set(key, value);
    }),
  },
}));

import {
  atwaterCalories,
  buildMealFromFood,
  buildMealFromFoodDetails,
  buildMealFromLogEntry,
  buildMealFromPlanSlot,
  buildMealFromSavedMeal,
  buildParsedMealFromAiResult,
  buildQuickAddMeal,
  cloneMealForReuse,
  imputeMacros,
  inferMealTypeFromHour,
  isTargetPunched,
  macroProgressRatio,
  loadRecentParsedMeals,
  macrosForPortionGrams,
  mealTypeFromPlanSlot,
  patchItemAmount,
  patchItemMacros,
  nudgeMealMacro,
  setMealMacro,
  saveRecentParsedMeal,
  savedMealPayloadFromParsed,
  toNutritionLogInput,
  toNutritionLogInputs,
  updateMealItem,
} from "./nutritionMealLogging";

describe("nutrition meal logging helpers", () => {
  beforeEach(() => {
    storage.clear();
  });

  it("builds itemized meals and recomputes totals from rows", () => {
    const meal = buildParsedMealFromAiResult(
      {
        meal_name: "Beef rice bowl + snacks",
        items: [
          {
            name: "Rice",
            brand: null,
            amount: 80,
            unit: "g cooked",
            calories: 105,
            protein: 2,
            carbs: 23,
            fat: 0,
            confidence: "medium",
            assumptions: ["Assumed cooked"],
          },
          {
            name: "Ground beef",
            brand: null,
            amount: 150,
            unit: "g",
            calories: 380,
            protein: 32,
            carbs: 0,
            fat: 30,
            confidence: "medium",
            assumptions: ["Assumed 85/15"],
          },
        ],
        total: { calories: 9999, protein: 9999, carbs: 9999, fat: 9999 },
      },
      "80g rice, 150g ground beef",
    );

    expect(meal.totalMacros).toEqual({ calories: 485, protein: 34, carbs: 23, fat: 30 });
    expect(meal.items[0].assumptions).toEqual(["Assumed cooked"]);
  });

  it("imputes calories from macros when AI omits calories", () => {
    const meal = buildParsedMealFromAiResult(
      {
        meal_name: "Shake",
        items: [
          {
            name: "Whey",
            amount: 1,
            unit: "scoop",
            calories: 0,
            protein: 25,
            carbs: 3,
            fat: 1,
            confidence: "medium",
          },
        ],
        total: { calories: 0, protein: 25, carbs: 3, fat: 1 },
      },
      "whey",
    );
    expect(meal.items[0].macros.calories).toBe(atwaterCalories(25, 3, 1));
    expect(meal.totalMacros.calories).toBeGreaterThan(0);
  });

  it("imputes macros when search serving calories are null but P/C/F exist", () => {
    const meal = buildMealFromFood({
      id: "fdc:1",
      name: "Whey",
      kcal_per_serving: null as unknown as number,
      protein_g: 24,
      carbs_g: 3,
      fat_g: 1,
      serving_size_g: 30,
    });
    expect(meal.items[0].macros.calories).toBe(atwaterCalories(24, 3, 1));
  });

  it("does not treat null per_100g calories as zero when macros exist", () => {
    const macros = macrosForPortionGrams(
      {
        id: "fdc:2",
        name: "Chicken",
        per_100g: { calories: null, protein_g: 31, carbs_g: 0, fat_g: 3.6 },
        serving_size_g: 100,
      } as never,
      100,
    );
    expect(macros.calories).toBe(atwaterCalories(31, 0, 3.6));
    expect(macros.protein).toBe(31);
    expect(macros.carbs).toBe(0);
  });

  it("imputeMacros preserves legitimate zero carbs", () => {
    expect(imputeMacros({ calories: 165, protein: 31, carbs: 0, fat: 4 })).toEqual({
      calories: 165,
      protein: 31,
      carbs: 0,
      fat: 4,
    });
  });

  it("turns a reviewed meal into one aggregate nutrition log payload", () => {
    const meal = buildParsedMealFromAiResult(
      {
        meal_name: "Snack plate",
        items: [
          {
            name: "Oikos yogurt",
            brand: "Oikos Triple Zero",
            amount: 2,
            unit: "cups",
            calories: 180,
            protein: 30,
            carbs: 14,
            fat: 0,
            confidence: "medium",
            assumptions: ["Assumed Oikos Triple Zero"],
          },
        ],
        total: { calories: 180, protein: 30, carbs: 14, fat: 0 },
      },
      "2 Oikos",
    );

    const payload = toNutritionLogInput(meal);

    expect(payload).toMatchObject({
      meal_name: "Snack plate",
      food_name: "Oikos yogurt",
      portion_label: "2 cups",
      calories: 180,
      protein_g: 30,
      carbs_g: 14,
      fat_g: 0,
    });
    expect(payload.meal_type).toBeTruthy();
    expect(payload.notes).toContain("Oikos yogurt (2 cups)");
  });

  it("emits one aggregated log row for multi-item meals", () => {
    const meal = buildParsedMealFromAiResult(
      {
        meal_name: "Lunch",
        items: [
          {
            name: "Chicken",
            amount: 150,
            unit: "g",
            calories: 250,
            protein: 45,
            carbs: 0,
            fat: 5,
            confidence: "high",
          },
          {
            name: "Rice",
            amount: 100,
            unit: "g",
            calories: 130,
            protein: 3,
            carbs: 28,
            fat: 0,
            confidence: "high",
          },
        ],
        total: { calories: 380, protein: 48, carbs: 28, fat: 5 },
      },
      "chicken and rice",
    );
    meal.mealType = "lunch";
    const rows = toNutritionLogInputs(meal, { date: "2026-07-10" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      meal_name: "Lunch",
      meal_type: "lunch",
      food_name: "Chicken, Rice",
      portion_label: "2 items",
      calories: 380,
      protein_g: 48,
      carbs_g: 28,
      fat_g: 5,
      date: "2026-07-10",
    });
    expect(rows[0].notes).toContain("Chicken (150 g)");
    expect(rows[0].notes).toContain("Rice (100 g)");
  });

  it("preserves food_id when rebuilding from a log entry", () => {
    const meal = buildMealFromLogEntry({
      id: "log-1",
      meal_name: "Snack",
      meal_type: "snack",
      food_id: "fdc:99",
      food_name: "Apple",
      portion_g: 182,
      calories: 95,
      protein_g: 0,
      carbs_g: 25,
      fat_g: 0,
    });
    expect(meal.mealType).toBe("snack");
    expect(meal.items[0].foodId).toBe("fdc:99");
    expect(toNutritionLogInput(meal).food_id).toBe("fdc:99");
  });

  it("round-trips searched food through log payload and rebuild", () => {
    const original = buildMealFromFood({
      id: "fdc:555",
      name: "Greek yogurt",
      brand: "Oikos",
      kcal_per_serving: 100,
      protein_g: 17,
      carbs_g: 6,
      fat_g: 0,
      serving_size_g: 170,
      verified: true,
    });
    const [payload] = toNutritionLogInputs(original, { date: "2026-07-11", mealType: "breakfast" });
    expect(payload).toMatchObject({
      food_id: "fdc:555",
      portion_g: 170,
      meal_type: "breakfast",
      date: "2026-07-11",
    });
    const rebuilt = buildMealFromLogEntry({
      id: "log-rt",
      ...payload,
      meal_name: payload.meal_name ?? null,
      meal_type: payload.meal_type ?? null,
      food_id: payload.food_id ?? null,
      food_name: payload.food_name ?? null,
      portion_g: payload.portion_g ?? null,
      portion_label: payload.portion_label ?? null,
      calories: payload.calories ?? null,
      protein_g: payload.protein_g ?? null,
      carbs_g: payload.carbs_g ?? null,
      fat_g: payload.fat_g ?? null,
    });
    expect(rebuilt.items[0].foodId).toBe("fdc:555");
    expect(toNutritionLogInput(rebuilt).food_id).toBe("fdc:555");
    expect(toNutritionLogInput(rebuilt).portion_g).toBe(170);
  });

  it("infers meal type from hour of day", () => {
    expect(inferMealTypeFromHour(8)).toBe("breakfast");
    expect(inferMealTypeFromHour(12)).toBe("lunch");
    expect(inferMealTypeFromHour(15)).toBe("snack");
    expect(inferMealTypeFromHour(19)).toBe("dinner");
  });

  it("maps plan slots to meal types", () => {
    expect(mealTypeFromPlanSlot("breakfast")).toBe("breakfast");
    expect(mealTypeFromPlanSlot("pre_workout")).toBe("snack");
    expect(mealTypeFromPlanSlot("post-workout")).toBe("snack");
    expect(mealTypeFromPlanSlot("mystery")).toBeUndefined();
  });

  it("passes food_id and portion_g from searched foods", () => {
    const meal = buildMealFromFood({
      id: "fdc:123",
      name: "Chicken breast",
      kcal_per_serving: 165,
      protein_g: 31,
      carbs_g: 0,
      fat_g: 3.6,
      serving_size_g: 100,
      verified: true,
    });
    const payload = toNutritionLogInput(meal);
    expect(payload.food_id).toBe("fdc:123");
    expect(payload.portion_g).toBe(100);
  });

  it("rescales macros when amount changes", () => {
    const meal = buildMealFromFood({
      id: "staple-rice",
      name: "Rice",
      kcal_per_serving: 200,
      protein_g: 4,
      carbs_g: 44,
      fat_g: 0,
      serving_size_g: 100,
    });
    const item = meal.items[0];
    const scaled = updateMealItem(meal, item.id, patchItemAmount(item, 50));
    expect(scaled.items[0].macros).toEqual({ calories: 100, protein: 2, carbs: 22, fat: 0 });
    expect(scaled.items[0].portionG).toBe(50);
    expect(toNutritionLogInput(scaled).portion_g).toBe(50);
  });

  it("manual macro edit becomes the new baseline for later amount changes", () => {
    const meal = buildMealFromFood({
      id: "staple-rice",
      name: "Rice",
      kcal_per_serving: 200,
      protein_g: 4,
      carbs_g: 44,
      fat_g: 0,
      serving_size_g: 100,
    });
    const item = meal.items[0];
    const edited = updateMealItem(
      meal,
      item.id,
      patchItemMacros(item, { calories: 220, protein: 5, carbs: 48, fat: 1 }),
    );
    const doubled = updateMealItem(edited, item.id, patchItemAmount(edited.items[0], 200));
    expect(doubled.items[0].macros).toEqual({ calories: 440, protein: 10, carbs: 96, fat: 2 });
  });

  it("builds a meal from a plan slot with nutrition macros and meal type", () => {
    const meal = buildMealFromPlanSlot({
      meal_id: "m1",
      slot: "breakfast",
      recipe: { name: "Egg oats bowl" },
      nutrition: { calories: 420, protein_g: 32, carbs_g: 40, fat_g: 14 },
    });
    expect(meal.name).toBe("Egg oats bowl");
    expect(meal.mealType).toBe("breakfast");
    expect(meal.items[0].source).toBe("meal_plan");
    expect(meal.totalMacros).toEqual({ calories: 420, protein: 32, carbs: 40, fat: 14 });
    expect(toNutritionLogInput(meal, { date: "2026-07-10" }).date).toBe("2026-07-10");
    expect(toNutritionLogInput(meal).meal_type).toBe("breakfast");
  });

  it("cloneMealForReuse preserves mealType and food ids", () => {
    const meal = buildMealFromFood({
      id: "fdc:7",
      name: "Eggs",
      kcal_per_serving: 140,
      protein_g: 12,
      carbs_g: 1,
      fat_g: 10,
      serving_size_g: 100,
    });
    meal.mealType = "breakfast";
    const cloned = cloneMealForReuse(meal);
    expect(cloned.id).not.toBe(meal.id);
    expect(cloned.mealType).toBe("breakfast");
    expect(cloned.items[0].foodId).toBe("fdc:7");
    expect(cloned.items[0].source).toBe("recent");
  });

  it("scales portion macros from per-100g nutrients", () => {
    const food = {
      id: "fdc:9",
      name: "Chicken",
      kcal_per_serving: 165,
      protein_g: 31,
      carbs_g: 0,
      fat_g: 3.6,
      serving_size_g: 100,
      per_100g: { calories: 165, protein_g: 31, carbs_g: 0, fat_g: 3.6 },
      portions: [{ label: "150 g", gram_weight: 150 }],
    };
    expect(macrosForPortionGrams(food, 150)).toEqual({
      calories: 248,
      protein: 47,
      carbs: 0,
      fat: 5,
    });
    const meal = buildMealFromFoodDetails(food, { label: "150 g", gram_weight: 150 });
    expect(meal.items[0].foodId).toBe("fdc:9");
    expect(meal.items[0].portionG).toBe(150);
    expect(meal.totalMacros.calories).toBe(248);
  });

  it("serializes and rebuilds saved meals for server sync", () => {
    const meal = buildParsedMealFromAiResult(
      {
        meal_name: "Gym bowl",
        items: [
          {
            name: "Chicken",
            amount: 150,
            unit: "g",
            calories: 250,
            protein: 45,
            carbs: 0,
            fat: 5,
            confidence: "high",
          },
          {
            name: "Rice",
            amount: 100,
            unit: "g",
            calories: 130,
            protein: 3,
            carbs: 28,
            fat: 0,
            confidence: "high",
          },
        ],
        total: { calories: 380, protein: 48, carbs: 28, fat: 5 },
      },
      "chicken rice",
    );
    meal.mealType = "lunch";
    meal.items[0].foodId = "fdc:1";
    const payload = savedMealPayloadFromParsed(meal);
    expect(payload).toMatchObject({
      name: "Gym bowl",
      meal_type: "lunch",
      total_calories: 380,
      total_protein_g: 48,
    });
    expect(payload.items).toHaveLength(2);
    expect(payload.items[0].food_id).toBe("fdc:1");

    const rebuilt = buildMealFromSavedMeal(payload);
    expect(rebuilt.mealType).toBe("lunch");
    expect(rebuilt.items).toHaveLength(2);
    expect(rebuilt.items[0].foodId).toBe("fdc:1");
    expect(rebuilt.totalMacros.calories).toBe(380);
    expect(toNutritionLogInputs(rebuilt)).toHaveLength(1);
    expect(toNutritionLogInputs(rebuilt)[0].calories).toBe(380);
  });

  it("saves recent meals with updated edited macros", async () => {
    const meal = buildParsedMealFromAiResult(
      {
        meal_name: "PB snack",
        items: [
          {
            name: "Peanut butter",
            brand: null,
            amount: 20,
            unit: "g",
            calories: 118,
            protein: 5,
            carbs: 4,
            fat: 10,
            confidence: "medium",
            assumptions: ["Assumed standard peanut butter"],
          },
        ],
        total: { calories: 118, protein: 5, carbs: 4, fat: 10 },
      },
      "20g pb",
    );
    const edited = updateMealItem(meal, meal.items[0].id, {
      macros: { ...meal.items[0].macros, calories: 120 },
    });

    await saveRecentParsedMeal(edited, "client-1");
    const saved = await loadRecentParsedMeals("client-1");

    expect(saved).toHaveLength(1);
    expect(saved[0].totalMacros.calories).toBe(120);
  });

  it("session ticket punch rules match shipping expectations", () => {
    expect(isTargetPunched(0, 0)).toBe(false);
    expect(isTargetPunched(50, 0)).toBe(false);
    expect(isTargetPunched(149, 150)).toBe(false);
    expect(isTargetPunched(150, 150)).toBe(true);
    expect(isTargetPunched(200, 150)).toBe(true);
  });

  it("macro progress ratio is capped 0–1 for the ticket bars", () => {
    expect(macroProgressRatio(0, 150)).toBe(0);
    expect(macroProgressRatio(75, 150)).toBe(0.5);
    expect(macroProgressRatio(150, 150)).toBe(1);
    expect(macroProgressRatio(200, 150)).toBe(1);
    expect(macroProgressRatio(50, 0)).toBe(0);
  });

  it("stress: 20-item meal emits one aggregated log row with stable meal_type and summed macros", () => {
    const meal = buildParsedMealFromAiResult(
      {
        meal_name: "Stress bowl",
        items: Array.from({ length: 20 }, (_, i) => ({
          name: `Item ${i}`,
          amount: 10 + i,
          unit: "g",
          calories: 10 + i,
          protein: 1,
          carbs: 1,
          fat: 1,
          confidence: "high" as const,
        })),
        total: { calories: 0, protein: 0, carbs: 0, fat: 0 },
      },
      "stress",
    );
    meal.mealType = "dinner";
    const rows = toNutritionLogInputs(meal, { date: "2026-07-11" });
    expect(rows).toHaveLength(1);
    expect(rows[0].meal_type).toBe("dinner");
    expect(rows[0].date).toBe("2026-07-11");
    expect(rows[0].portion_label).toBe("20 items");
    expect(rows[0].calories).toBe(meal.totalMacros.calories);
  });

  it("sets meal macros to an absolute value for direct entry", () => {
    const meal = buildQuickAddMeal({ name: "Snack", calories: 10 });
    const updated = setMealMacro(meal, "calories", 1000);
    expect(updated.totalMacros.calories).toBe(1000);
    expect(updated.items[0].macros.calories).toBe(1000);
    expect(updated.totalMacros.carbs).toBe(250);
    expect(updated.totalMacros.protein).toBe(0);
    expect(updated.totalMacros.fat).toBe(0);
  });

  it("nudges meal macros by delta from the review steppers", () => {
    const meal = buildQuickAddMeal({ name: "Snack", calories: 100 });
    const updated = nudgeMealMacro(meal, "calories", 10);
    expect(updated.totalMacros.calories).toBe(112);
    expect(updated.totalMacros.carbs).toBe(28);
  });

  it("recomputes calories when protein/carbs/fat change", () => {
    const meal = buildQuickAddMeal({ name: "Snack" });
    const withProtein = nudgeMealMacro(meal, "protein", 4);
    expect(withProtein.totalMacros).toEqual({
      calories: 16,
      protein: 4,
      carbs: 0,
      fat: 0,
    });

    const withFat = nudgeMealMacro(withProtein, "fat", 2);
    expect(withFat.totalMacros).toEqual({
      calories: 34,
      protein: 4,
      carbs: 0,
      fat: 2,
    });
  });

  it("adjusts carbs when calories change and keeps protein/fat fixed", () => {
    let meal = buildQuickAddMeal({ name: "Snack" });
    meal = setMealMacro(meal, "protein", 20);
    meal = setMealMacro(meal, "fat", 10);
    // protein 20 + fat 10 => 80 + 90 = 170 locked; 400 cal => 230 leftover => 57.5 ≈ 58g carbs
    const updated = setMealMacro(meal, "calories", 400);
    expect(updated.totalMacros.protein).toBe(20);
    expect(updated.totalMacros.fat).toBe(10);
    expect(updated.totalMacros.carbs).toBe(58);
    expect(updated.totalMacros.calories).toBe(atwaterCalories(20, 58, 10));
  });

  it("raises calories to the protein/fat floor when calories are set too low", () => {
    let meal = buildQuickAddMeal({ name: "Snack" });
    meal = setMealMacro(meal, "protein", 10);
    meal = setMealMacro(meal, "fat", 5);
    meal = setMealMacro(meal, "calories", 10);
    expect(meal.totalMacros.protein).toBe(10);
    expect(meal.totalMacros.fat).toBe(5);
    expect(meal.totalMacros.carbs).toBe(0);
    expect(meal.totalMacros.calories).toBe(atwaterCalories(10, 0, 5));
  });

  it("stress: repeated amount edits stay proportional from original baseline", () => {
    const meal = buildMealFromFood({
      id: "fdc:scale",
      name: "Oats",
      kcal_per_serving: 100,
      protein_g: 10,
      carbs_g: 20,
      fat_g: 2,
      serving_size_g: 100,
    });
    let current = meal;
    for (const amount of [50, 25, 200, 100]) {
      const item = current.items[0];
      current = updateMealItem(current, item.id, patchItemAmount(item, amount));
    }
    expect(current.items[0].macros).toEqual({ calories: 100, protein: 10, carbs: 20, fat: 2 });
    expect(current.items[0].portionG).toBe(100);
  });

  it("stress: recent meal storage dedupes identical fingerprints", async () => {
    const meal = buildQuickAddLike();
    await saveRecentParsedMeal(meal, "client-stress");
    await saveRecentParsedMeal(cloneMealForReuse(meal), "client-stress");
    const saved = await loadRecentParsedMeals("client-stress");
    expect(saved).toHaveLength(1);
  });
});

function buildQuickAddLike() {
  return buildParsedMealFromAiResult(
    {
      meal_name: "Quick",
      items: [
        {
          name: "Quick",
          amount: 1,
          unit: "entry",
          calories: 200,
          protein: 20,
          carbs: 10,
          fat: 5,
          confidence: "high",
        },
      ],
      total: { calories: 200, protein: 20, carbs: 10, fat: 5 },
    },
    "quick",
  );
}
