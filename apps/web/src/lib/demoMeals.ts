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
    {
      id: "b4",
      nm: "Tofu scramble & toast",
      kcal: 330,
      p: 28,
      c: 34,
      f: 10,
      tags: ["plant based"],
      ings: [
        { q: "8 oz", it: "firm tofu" },
        { q: "2 slices", it: "sourdough" },
        { q: "1 cup", it: "spinach" },
      ],
      recipe: "Crumble tofu into a hot pan with turmeric, fold in spinach, serve on toast.",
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
    {
      id: "l3",
      nm: "Black bean & quinoa bowl",
      kcal: 530,
      p: 32,
      c: 72,
      f: 12,
      tags: ["plant based", "meal prep"],
      ings: [
        { q: "1 cup", it: "black beans" },
        { q: "1 cup", it: "cooked quinoa" },
        { q: "1/2", it: "avocado" },
      ],
      recipe: "Warm the beans, stack over quinoa, top with avocado and lime.",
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
    {
      id: "d3",
      nm: "Tempeh stir fry & rice",
      kcal: 550,
      p: 36,
      c: 66,
      f: 14,
      tags: ["plant based"],
      ings: [
        { q: "8 oz", it: "tempeh" },
        { q: "1 cup", it: "cooked rice" },
        { q: "2 cups", it: "stir fry vegetables" },
      ],
      recipe: "Sear tempeh, add vegetables and soy sauce, serve over rice.",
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
    {
      id: "s3",
      nm: "Edamame & fruit",
      kcal: 210,
      p: 20,
      c: 24,
      f: 5,
      tags: ["plant based", "no cook"],
      ings: [
        { q: "1.5 cups", it: "shelled edamame" },
        { q: "1", it: "apple" },
      ],
      recipe: "Steam the edamame, salt it, eat with the apple.",
    },
  ],
};

/* ─── Dietary filtering ──────────────────────────────────────────────────── */

/** Ingredient keywords that make a meal incompatible with a rule. */
const RULE_KEYWORDS: Record<string, string[]> = {
  Vegetarian: ["chicken", "turkey", "beef", "salmon", "tuna", "fish"],
  Vegan: ["chicken", "turkey", "beef", "salmon", "tuna", "fish", "yogurt", "whey", "egg", "cottage cheese", "honey"],
  Pescatarian: ["chicken", "turkey", "beef"],
  "Dairy-free": ["yogurt", "whey", "cottage cheese", "milk"],
  "Gluten-free": ["oats", "sourdough", "bread", "pasta"],
  Dairy: ["yogurt", "whey", "cottage cheese", "milk"],
  Eggs: ["egg"],
  Fish: ["salmon", "tuna", "fish"],
  Shellfish: ["shrimp", "prawn", "crab"],
  Soy: ["tofu", "tempeh", "edamame", "soy"],
  Peanuts: ["peanut"],
  "Tree nuts": ["almond", "cashew", "walnut", "pecan"],
};

function mealText(meal: DemoMeal): string {
  return `${meal.nm} ${meal.ings.map((i) => i.it).join(" ")}`.toLowerCase();
}

/**
 * Applies the quiz's food rules to the pools. Allergens and dietary patterns
 * are hard exclusions; dislikes are too, unless removing them would empty a
 * slot, in which case the closest match stays so the member is never left
 * with no plan at all.
 */
export function filterPools(dietary: {
  patterns: string[];
  allergens: string[];
  dislikes: string[];
}): Record<MealSlotKey, DemoMeal[]> {
  const hardRules = [...dietary.patterns, ...dietary.allergens].filter(
    (r) => r !== "No restrictions" && r !== "None",
  );
  const dislikes = dietary.dislikes.filter((d) => d !== "Nothing really");

  const blocked = (meal: DemoMeal, rules: string[]) =>
    rules.some((rule) =>
      (RULE_KEYWORDS[rule] ?? [rule.toLowerCase()]).some((kw) => mealText(meal).includes(kw)),
    );

  const out = {} as Record<MealSlotKey, DemoMeal[]>;
  for (const slot of SLOT_KEYS) {
    const pool = MEAL_DB[slot];
    const safe = pool.filter((m) => !blocked(m, hardRules));
    const preferred = safe.filter((m) => !blocked(m, dislikes));
    out[slot] = preferred.length ? preferred : safe.length ? safe : pool;
  }
  return out;
}

/** Fallback daily targets when the quiz hasn't set personalized ones. */
export const NUTRI_TARGET = { kcal: 2150, p: 185, c: 210, f: 65 };

export type SlotState = { idx: number; logged: boolean };

/**
 * One entry in the food log. The app logs chronologically rather than into
 * fixed meal slots, so every entry carries the clock time it went in and an id
 * the log row can remove and put back.
 */
export type CustomFood = {
  id: string;
  nm: string;
  kcal: number;
  p: number;
  c: number;
  f: number;
  /** Clock label the entry was logged at, e.g. "8:42 AM". */
  at: string;
  /** Which day it belongs to, as an offset from today. 0 or unset is today. */
  day?: number;
  /** Second line under the name, e.g. the serving the food was logged at. */
  detail?: string;
};

/**
 * Consumed totals for one day = macros of that day's logged entries, plus the
 * logged meal-plan slots when the day in view is today (the plan slots the
 * member ticks off are today's).
 */
export function computeConsumed(
  slots: SlotState[],
  custom: CustomFood[],
  pools: Record<MealSlotKey, DemoMeal[]> = MEAL_DB,
  day = 0,
) {
  const base = custom
    .filter((m) => (m.day ?? 0) === day)
    .reduce(
      (a, m) => ({ kcal: a.kcal + m.kcal, p: a.p + m.p, c: a.c + m.c, f: a.f + m.f }),
      { kcal: 0, p: 0, c: 0, f: 0 },
    );
  if (day !== 0) return base;
  return slots.reduce((acc, s, si) => {
    if (!s.logged) return acc;
    const pool = pools[SLOT_KEYS[si]] ?? MEAL_DB[SLOT_KEYS[si]];
    const m = pool[s.idx] ?? pool[0];
    if (!m) return acc;
    return { kcal: acc.kcal + m.kcal, p: acc.p + m.p, c: acc.c + m.c, f: acc.f + m.f };
  }, base);
}
