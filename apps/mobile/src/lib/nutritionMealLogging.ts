import AsyncStorage from "@react-native-async-storage/async-storage";

import type { NutritionAiParseResult, NutritionFoodItem } from "../types";
import type { NutritionLogInput } from "./api";

export type MacroEstimate = {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
};

export type ParsedFoodItem = {
  id: string;
  name: string;
  brand?: string;
  amount: number;
  unit: string;
  macros: MacroEstimate;
  confidence: "high" | "medium" | "low";
  assumptions?: string[];
  source: "ai_parse" | "manual_search" | "quick_add" | "recent";
};

export type ParsedMeal = {
  id: string;
  name?: string;
  rawInput?: string;
  items: ParsedFoodItem[];
  totalMacros: MacroEstimate;
  createdAt: string;
};

const RECENT_MEAL_LIMIT = 8;
const STORAGE_PREFIX = "fitfo:nutrition:recentMeals";

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function roundMacro(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

export function sumMacros(items: ParsedFoodItem[]): MacroEstimate {
  return items.reduce(
    (total, item) => ({
      calories: total.calories + roundMacro(item.macros.calories),
      protein: total.protein + roundMacro(item.macros.protein),
      carbs: total.carbs + roundMacro(item.macros.carbs),
      fat: total.fat + roundMacro(item.macros.fat),
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 },
  );
}

export function withMealTotals(meal: ParsedMeal): ParsedMeal {
  const items = meal.items.map((item) => ({
    ...item,
    amount: Number.isFinite(item.amount) ? Math.max(0, item.amount) : 0,
    macros: {
      calories: roundMacro(item.macros.calories),
      protein: roundMacro(item.macros.protein),
      carbs: roundMacro(item.macros.carbs),
      fat: roundMacro(item.macros.fat),
    },
  }));
  return {
    ...meal,
    items,
    totalMacros: sumMacros(items),
  };
}

export function buildParsedMealFromAiResult(
  result: NutritionAiParseResult,
  rawInput: string,
): ParsedMeal {
  const items = (result.items ?? []).map((item): ParsedFoodItem => ({
    id: makeId("ai-food"),
    name: String(item.name || "Food").trim() || "Food",
    brand: item.brand ? String(item.brand).trim() : undefined,
    amount: Number.isFinite(Number(item.amount)) ? Number(item.amount) : 1,
    unit: String(item.unit || "serving").trim() || "serving",
    macros: {
      calories: roundMacro(item.calories),
      protein: roundMacro(item.protein),
      carbs: roundMacro(item.carbs),
      fat: roundMacro(item.fat),
    },
    confidence: item.confidence === "high" || item.confidence === "low" ? item.confidence : "medium",
    assumptions: Array.isArray(item.assumptions)
      ? item.assumptions.map((assumption) => String(assumption).trim()).filter(Boolean).slice(0, 4)
      : [],
    source: "ai_parse",
  }));

  return withMealTotals({
    id: makeId("meal"),
    name: result.meal_name?.trim() || undefined,
    rawInput,
    items,
    totalMacros: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    createdAt: new Date().toISOString(),
  });
}

export function buildMealFromFood(food: NutritionFoodItem): ParsedMeal {
  const amount = food.serving_size_g != null ? Number(food.serving_size_g) : 1;
  const unit = food.serving_size_g != null ? "g" : food.serving_size_label || "serving";
  return withMealTotals({
    id: makeId("meal"),
    name: food.name,
    items: [
      {
        id: makeId("manual-food"),
        name: food.name || "Food",
        brand: food.brand || undefined,
        amount: Number.isFinite(amount) ? amount : 1,
        unit: String(unit || "serving"),
        macros: {
          calories: roundMacro(food.kcal_per_serving),
          protein: roundMacro(food.protein_g),
          carbs: roundMacro(food.carbs_g),
          fat: roundMacro(food.fat_g),
        },
        confidence: food.verified ? "high" : "medium",
        assumptions: food.serving_size_label ? [food.serving_size_label] : [],
        source: "manual_search",
      },
    ],
    totalMacros: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    createdAt: new Date().toISOString(),
  });
}

export function buildQuickAddMeal(input: {
  name?: string;
  calories?: string | number;
  protein?: string | number;
  carbs?: string | number;
  fat?: string | number;
}): ParsedMeal {
  const name = input.name?.trim() || "Quick add";
  return withMealTotals({
    id: makeId("meal"),
    name,
    items: [
      {
        id: makeId("quick-food"),
        name,
        amount: 1,
        unit: "entry",
        macros: {
          calories: roundMacro(input.calories),
          protein: roundMacro(input.protein),
          carbs: roundMacro(input.carbs),
          fat: roundMacro(input.fat),
        },
        confidence: "high",
        assumptions: [],
        source: "quick_add",
      },
    ],
    totalMacros: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    createdAt: new Date().toISOString(),
  });
}

export function cloneMealForReuse(meal: ParsedMeal): ParsedMeal {
  return withMealTotals({
    ...meal,
    id: makeId("meal"),
    createdAt: new Date().toISOString(),
    items: meal.items.map((item) => ({
      ...item,
      id: makeId("recent-food"),
      source: "recent",
    })),
  });
}

export function updateMealItem(
  meal: ParsedMeal,
  itemId: string,
  patch: Partial<ParsedFoodItem>,
): ParsedMeal {
  return withMealTotals({
    ...meal,
    items: meal.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
  });
}

export function removeMealItem(meal: ParsedMeal, itemId: string): ParsedMeal {
  return withMealTotals({
    ...meal,
    items: meal.items.filter((item) => item.id !== itemId),
  });
}

export function toNutritionLogInput(meal: ParsedMeal): NutritionLogInput {
  const total = meal.totalMacros;
  const first = meal.items[0];
  return {
    meal_name: meal.name?.trim() || meal.rawInput?.trim() || "Meal",
    food_name: first?.name,
    portion_label: meal.items.length === 1 && first ? `${formatAmount(first.amount)} ${first.unit}` : `${meal.items.length} items`,
    calories: roundMacro(total.calories),
    protein_g: roundMacro(total.protein),
    carbs_g: roundMacro(total.carbs),
    fat_g: roundMacro(total.fat),
    notes: buildMealNotes(meal),
  };
}

export function buildMealNotes(meal: ParsedMeal): string {
  const itemText = meal.items
    .map((item) => `${item.name} (${formatAmount(item.amount)} ${item.unit})`)
    .join(", ");
  const sourceText = meal.rawInput ? `Input: ${meal.rawInput}. ` : "";
  return `${sourceText}Items: ${itemText}`.slice(0, 500);
}

export function formatMacroSummary(macros: MacroEstimate): string {
  return `${roundMacro(macros.calories).toLocaleString()} cal · ${roundMacro(macros.protein)}g protein · ${roundMacro(macros.carbs)}g carbs · ${roundMacro(macros.fat)}g fat`;
}

export function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, "");
}

function recentMealStorageKey(clientId?: string | null): string {
  return `${STORAGE_PREFIX}:${clientId || "default"}`;
}

function parseStoredMeals(raw: string | null): ParsedMeal[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((meal): meal is ParsedMeal => Boolean(meal && typeof meal === "object" && Array.isArray(meal.items)))
      .map((meal) => withMealTotals(meal))
      .filter((meal) => meal.items.length > 0)
      .slice(0, RECENT_MEAL_LIMIT);
  } catch {
    return [];
  }
}

export async function loadRecentParsedMeals(clientId?: string | null): Promise<ParsedMeal[]> {
  return parseStoredMeals(await AsyncStorage.getItem(recentMealStorageKey(clientId)));
}

export async function saveRecentParsedMeal(
  meal: ParsedMeal,
  clientId?: string | null,
): Promise<ParsedMeal[]> {
  const current = await loadRecentParsedMeals(clientId);
  const normalized = withMealTotals({
    ...meal,
    name: meal.name?.trim() || meal.rawInput?.trim() || "Saved meal",
    createdAt: new Date().toISOString(),
  });
  const fingerprint = JSON.stringify({
    name: normalized.name?.toLowerCase(),
    items: normalized.items.map((item) => [item.name.toLowerCase(), item.amount, item.unit]),
  });
  const next = [
    normalized,
    ...current.filter((stored) => {
      const storedFingerprint = JSON.stringify({
        name: stored.name?.toLowerCase(),
        items: stored.items.map((item) => [item.name.toLowerCase(), item.amount, item.unit]),
      });
      return storedFingerprint !== fingerprint;
    }),
  ].slice(0, RECENT_MEAL_LIMIT);
  await AsyncStorage.setItem(recentMealStorageKey(clientId), JSON.stringify(next));
  return next;
}
