/**
 * Meal database + slot model, ported verbatim from the FitFo meal-swapping
 * system (meal-swapping-logic/meal-swapping.jsx on main). One planned meal per
 * slot per day; each slot has a pool the member can swap through, a
 * choose-your-own list, and editable ingredients. Macros always come from the
 * pool meal, so swapping after logging must un-log the slot.
 */

export type MealIngredient = { q: string; it: string };

export type DemoMeal = {
  id: string;
  nm: string;
  kcal: number;
  p: number;
  c: number;
  f: number;
  tags: string[];
  ings: MealIngredient[];
  recipe: string;
};

export type MealSlotKey = "breakfast" | "lunch" | "dinner" | "snack";

export const SLOT_KEYS: MealSlotKey[] = ["breakfast", "lunch", "dinner", "snack"];

export const SLOT_META: Record<MealSlotKey, { label: string; ic: string }> = {
  breakfast: { label: "Breakfast", ic: "🍳" },
  lunch: { label: "Lunch", ic: "🥗" },
  dinner: { label: "Dinner", ic: "🍽️" },
  snack: { label: "Snack", ic: "🥤" },
};

/** Seed pools from the FitFo repo — replaced by the live meal library later. */
export const MEAL_DB: Record<MealSlotKey, DemoMeal[]> = {
  breakfast: [
    {
      id: "b1",
      nm: "Greek yogurt & berry bowl",
      kcal: 320,
      p: 31,
      c: 38,
      f: 4,
      tags: ["high protein", "no cook"],
      ings: [
        { q: "1.25 cup", it: "nonfat Greek yogurt" },
        { q: "1 cup", it: "mixed berries" },
        { q: "1 tbsp", it: "honey" },
      ],
      recipe: "Spoon yogurt into a bowl, top with berries, drizzle honey.",
    },
    {
      id: "b2",
      nm: "Egg & spinach scramble",
      kcal: 300,
      p: 30,
      c: 18,
      f: 12,
      tags: ["low carb"],
      ings: [
        { q: "2", it: "whole eggs" },
        { q: "3", it: "egg whites" },
        { q: "1 cup", it: "spinach" },
      ],
      recipe: "Scramble everything over medium heat until just set.",
    },
    {
      id: "b3",
      nm: "Protein oats",
      kcal: 340,
      p: 29,
      c: 45,
      f: 6,
      tags: ["quick"],
      ings: [
        { q: "1/2 cup", it: "dry oats" },
        { q: "1 scoop", it: "whey" },
        { q: "1", it: "banana" },
      ],
      recipe: "Cook oats, stir in whey off heat, slice banana on top.",
    },
  ],
  lunch: [
    {
      id: "l1",
      nm: "Chicken, rice & greens",
      kcal: 540,
      p: 45,
      c: 55,
      f: 12,
      tags: ["meal prep"],
      ings: [
        { q: "6 oz", it: "chicken breast" },
        { q: "1 cup", it: "cooked jasmine rice" },
        { q: "2 cups", it: "mixed greens" },
      ],
      recipe: "Grill chicken, serve over rice with greens and a squeeze of lime.",
    },
    {
      id: "l2",
      nm: "Turkey & sweet potato",
      kcal: 520,
      p: 44,
      c: 50,
      f: 13,
      tags: ["gluten free"],
      ings: [
        { q: "6 oz", it: "93% lean ground turkey" },
        { q: "1 medium", it: "roasted sweet potato" },
        { q: "1 cup", it: "green beans" },
      ],
      recipe: "Brown turkey with taco seasoning, plate with potato and beans.",
    },
  ],
  dinner: [
    {
      id: "d1",
      nm: "Salmon, quinoa & asparagus",
      kcal: 560,
      p: 42,
      c: 40,
      f: 22,
      tags: ["omega-3"],
      ings: [
        { q: "6 oz", it: "salmon fillet" },
        { q: "3/4 cup", it: "cooked quinoa" },
        { q: "8 spears", it: "asparagus" },
      ],
      recipe: "Roast salmon and asparagus at 400°F for 12 min, serve over quinoa.",
    },
    {
      id: "d2",
      nm: "Lean beef & potato bowl",
      kcal: 580,
      p: 46,
      c: 48,
      f: 20,
      tags: ["high protein"],
      ings: [
        { q: "6 oz", it: "93% lean ground beef" },
        { q: "8 oz", it: "yukon potatoes" },
        { q: "1 cup", it: "broccoli" },
      ],
      recipe: "Sear beef, air-fry potatoes, steam broccoli, stack the bowl.",
    },
  ],
  snack: [
    {
      id: "s1",
      nm: "Whey shake",
      kcal: 160,
      p: 30,
      c: 6,
      f: 2,
      tags: ["quick"],
      ings: [
        { q: "1 scoop", it: "whey" },
        { q: "10 oz", it: "water or almond milk" },
      ],
      recipe: "Shake and drink.",
    },
    {
      id: "s2",
      nm: "Cottage cheese & pineapple",
      kcal: 200,
      p: 24,
      c: 18,
      f: 4,
      tags: ["no cook"],
      ings: [
        { q: "1 cup", it: "lowfat cottage cheese" },
        { q: "1/2 cup", it: "pineapple chunks" },
      ],
      recipe: "Combine and eat cold.",
    },
  ],
};

/** Fallback daily targets when the quiz hasn't set personalized ones. */
export const NUTRI_TARGET = { kcal: 2150, p: 185, c: 210, f: 65 };

export type SlotState = { idx: number; logged: boolean };
export type CustomFood = { nm: string; kcal: number; p: number; c: number; f: number };

/** Consumed totals = macros of logged slots' current meal + all custom foods. */
export function computeConsumed(slots: SlotState[], custom: CustomFood[]) {
  const base = custom.reduce(
    (a, m) => ({ kcal: a.kcal + m.kcal, p: a.p + m.p, c: a.c + m.c, f: a.f + m.f }),
    { kcal: 0, p: 0, c: 0, f: 0 },
  );
  return slots.reduce((acc, s, si) => {
    if (!s.logged) return acc;
    const m = MEAL_DB[SLOT_KEYS[si]][s.idx];
    return { kcal: acc.kcal + m.kcal, p: acc.p + m.p, c: acc.c + m.c, f: acc.f + m.f };
  }, base);
}
