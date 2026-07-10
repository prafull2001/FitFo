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
  buildParsedMealFromAiResult,
  loadRecentParsedMeals,
  saveRecentParsedMeal,
  toNutritionLogInput,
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
    expect(payload.notes).toContain("Oikos yogurt (2 cups)");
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
});
