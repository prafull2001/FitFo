import AsyncStorage from "@react-native-async-storage/async-storage";

import type {
  NutritionAiParseResult,
  NutritionFoodDetails,
  NutritionFoodItem,
  NutritionFoodPortion,
  NutritionLogEntry,
  NutritionMealPlanMeal,
} from "../types";
import type { NutritionLogInput } from "./api";

export type MealType = "breakfast" | "lunch" | "dinner" | "snack";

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
  /** Amount at which `baseMacros` were estimated — used to rescale on amount edit. */
  baseAmount: number;
  baseMacros: MacroEstimate;
  foodId?: string;
  portionG?: number;
  confidence: "high" | "medium" | "low";
  assumptions?: string[];
  source: "ai_parse" | "manual_search" | "quick_add" | "recent" | "meal_plan";
};

export type ParsedMeal = {
  id: string;
  name?: string;
  rawInput?: string;
  mealType?: MealType;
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

/** Atwater kcal from macros — used when calories are missing/incomplete. */
export function atwaterCalories(protein: number, carbs: number, fat: number): number {
  return Math.max(0, Math.round(protein * 4 + carbs * 4 + fat * 9));
}

/**
 * Prefer a good guess over all-zeros / incomplete calories.
 * Legitimate single-macro zeros (e.g. chicken carbs:0) are preserved.
 */
export function imputeMacros(macros: Partial<MacroEstimate> | null | undefined): MacroEstimate {
  const protein = roundMacro(macros?.protein);
  const carbs = roundMacro(macros?.carbs);
  const fat = roundMacro(macros?.fat);
  let calories = roundMacro(macros?.calories);
  const fromMacros = atwaterCalories(protein, carbs, fat);
  const caloriesMissing =
    macros?.calories == null || !Number.isFinite(Number(macros.calories));
  if ((caloriesMissing || calories === 0) && fromMacros > 0) {
    calories = fromMacros;
  } else if (fromMacros > 0 && calories < fromMacros * 0.5) {
    calories = fromMacros;
  }
  return { calories, protein, carbs, fat };
}

function roundMacrosOnly(macros: MacroEstimate): MacroEstimate {
  return {
    calories: roundMacro(macros.calories),
    protein: roundMacro(macros.protein),
    carbs: roundMacro(macros.carbs),
    fat: roundMacro(macros.fat),
  };
}

function normalizeMacros(macros: MacroEstimate): MacroEstimate {
  return imputeMacros(macros);
}

function scaleMacros(macros: MacroEstimate, scale: number): MacroEstimate {
  return normalizeMacros({
    calories: macros.calories * scale,
    protein: macros.protein * scale,
    carbs: macros.carbs * scale,
    fat: macros.fat * scale,
  });
}

function isGramUnit(unit: string): boolean {
  const u = unit.trim().toLowerCase();
  return u === "g" || u === "gram" || u === "grams" || u.startsWith("g ");
}

function withBaseline(item: Omit<ParsedFoodItem, "baseAmount" | "baseMacros"> & {
  baseAmount?: number;
  baseMacros?: MacroEstimate;
}): ParsedFoodItem {
  const macros = normalizeMacros(item.macros);
  const amount = Number.isFinite(item.amount) ? Math.max(0, item.amount) : 0;
  return {
    ...item,
    amount,
    macros,
    baseAmount: item.baseAmount != null && item.baseAmount > 0 ? item.baseAmount : amount > 0 ? amount : 1,
    baseMacros: item.baseMacros ? normalizeMacros(item.baseMacros) : macros,
  };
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
  const items = meal.items.map((item) => withBaseline(item));
  return {
    ...meal,
    items,
    totalMacros: sumMacros(items),
  };
}

/** Rescale macros from the item's baseline when the user changes amount. */
export function patchItemAmount(item: ParsedFoodItem, newAmount: number): Partial<ParsedFoodItem> {
  const amount = Number.isFinite(newAmount) ? Math.max(0, newAmount) : 0;
  const base = item.baseAmount > 0 ? item.baseAmount : 1;
  const scale = amount / base;
  const portionG =
    isGramUnit(item.unit) ? amount : item.portionG != null ? roundMacro(item.portionG * scale) : undefined;
  return {
    amount,
    macros: scaleMacros(item.baseMacros, scale),
    ...(portionG != null ? { portionG } : {}),
  };
}

/**
 * Keep review-screen macros and calories linked:
 * - protein / carbs / fat edits recompute calories (4 / 4 / 9)
 * - calorie edits adjust carbs, holding protein and fat fixed
 */
export function syncLinkedMacros(
  macros: MacroEstimate,
  changed: keyof MacroEstimate,
): MacroEstimate {
  const protein = Math.max(0, roundMacro(macros.protein));
  const fat = Math.max(0, roundMacro(macros.fat));
  let carbs = Math.max(0, roundMacro(macros.carbs));
  let calories = Math.max(0, roundMacro(macros.calories));

  if (changed === "calories") {
    const locked = atwaterCalories(protein, 0, fat);
    const target = Math.max(locked, calories);
    carbs = Math.max(0, Math.round((target - locked) / 4));
    calories = atwaterCalories(protein, carbs, fat);
  } else {
    calories = atwaterCalories(protein, carbs, fat);
  }

  return { calories, protein, carbs, fat };
}

/**
 * Meal-level macro nudge for the elegant review screen. Applies the delta to
 * the first item, syncs calories/macros, and rebaselines so totals stay the
 * live sum of items.
 */
export function nudgeMealMacro(
  meal: ParsedMeal,
  key: keyof MacroEstimate,
  delta: number,
): ParsedMeal {
  if (!meal.items.length) return meal;
  const items = meal.items.map((item, index) => {
    if (index !== 0) return item;
    const next = Math.max(0, roundMacro(item.macros[key]) + delta);
    const macros = syncLinkedMacros({ ...item.macros, [key]: next }, key);
    return {
      ...item,
      macros,
      baseMacros: macros,
      baseAmount: item.amount > 0 ? item.amount : 1,
    };
  });
  return { ...meal, items, totalMacros: sumMacros(items) };
}

/** Set a meal-level macro to an absolute value (review screen direct entry). */
export function setMealMacro(
  meal: ParsedMeal,
  key: keyof MacroEstimate,
  value: number,
): ParsedMeal {
  if (!meal.items.length) return meal;
  const items = meal.items.map((item, index) => {
    if (index !== 0) return item;
    const next = Math.max(0, roundMacro(value));
    const macros = syncLinkedMacros({ ...item.macros, [key]: next }, key);
    return {
      ...item,
      macros,
      baseMacros: macros,
      baseAmount: item.amount > 0 ? item.amount : 1,
    };
  });
  return { ...meal, items, totalMacros: sumMacros(items) };
}

/** Manual macro edit becomes the new baseline at the current amount. */
export function patchItemMacros(item: ParsedFoodItem, macros: MacroEstimate): Partial<ParsedFoodItem> {
  const next = normalizeMacros(macros);
  return {
    macros: next,
    baseMacros: next,
    baseAmount: item.amount > 0 ? item.amount : 1,
  };
}

export function buildParsedMealFromAiResult(
  result: NutritionAiParseResult,
  rawInput: string,
): ParsedMeal {
  const items = (result.items ?? []).map((item): ParsedFoodItem => {
    const amount = Number.isFinite(Number(item.amount)) ? Number(item.amount) : 1;
    const unit = String(item.unit || "serving").trim() || "serving";
    const macros = imputeMacros({
      calories: item.calories,
      protein: item.protein,
      carbs: item.carbs,
      fat: item.fat,
    });
    const rawSum =
      roundMacro(item.calories) + roundMacro(item.protein) + roundMacro(item.carbs) + roundMacro(item.fat);
    const confidence =
      rawSum === 0
        ? "low"
        : item.confidence === "high" || item.confidence === "low"
          ? item.confidence
          : "medium";
    const assumptions = Array.isArray(item.assumptions)
      ? item.assumptions.map((assumption) => String(assumption).trim()).filter(Boolean).slice(0, 4)
      : [];
    if (rawSum === 0 && macros.calories > 0) {
      assumptions.push("Calories estimated from macros");
    }
    return withBaseline({
      id: makeId("ai-food"),
      name: String(item.name || "Food").trim() || "Food",
      brand: item.brand ? String(item.brand).trim() : undefined,
      amount,
      unit,
      macros,
      portionG: isGramUnit(unit) ? amount : undefined,
      confidence,
      assumptions: assumptions.slice(0, 4),
      source: "ai_parse",
    });
  });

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
  const unit = food.serving_size_g != null ? "g" : food.serving_size_label || food.portion_label || "serving";
  const macros = imputeMacros({
    calories: food.kcal_per_serving ?? (food as { calories?: number }).calories,
    protein: food.protein_g,
    carbs: food.carbs_g,
    fat: food.fat_g,
  });
  const safeAmount = Number.isFinite(amount) ? amount : 1;
  return withMealTotals({
    id: makeId("meal"),
    name: food.name,
    items: [
      withBaseline({
        id: makeId("manual-food"),
        name: food.name || "Food",
        brand: food.brand || undefined,
        amount: safeAmount,
        unit: String(unit || "serving"),
        macros,
        foodId: food.id || undefined,
        portionG: food.serving_size_g != null ? Number(food.serving_size_g) : isGramUnit(String(unit)) ? safeAmount : undefined,
        confidence: food.verified ? "high" : "medium",
        assumptions: food.serving_size_label ? [food.serving_size_label] : [],
        source: "manual_search",
      }),
    ],
    totalMacros: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    createdAt: new Date().toISOString(),
  });
}

/** Macros for a gram portion using per-100g nutrients, else scale from serving card. */
export function macrosForPortionGrams(
  food: NutritionFoodDetails | NutritionFoodItem,
  portionGrams: number,
): MacroEstimate {
  const grams = Math.max(0, portionGrams);
  const details = food as NutritionFoodDetails;
  const per100 = details.per_100g;
  if (
    per100 &&
    (per100.calories != null || per100.protein_g != null || per100.carbs_g != null || per100.fat_g != null)
  ) {
    const scale = grams / 100;
    const protein = Number(per100.protein_g);
    const carbs = Number(per100.carbs_g);
    const fat = Number(per100.fat_g);
    const p = Number.isFinite(protein) ? protein : 0;
    const c = Number.isFinite(carbs) ? carbs : 0;
    const f = Number.isFinite(fat) ? fat : 0;
    let calories =
      per100.calories != null && Number.isFinite(Number(per100.calories)) ? Number(per100.calories) : 0;
    const fromMacros = p * 4 + c * 4 + f * 9;
    if ((per100.calories == null || calories === 0) && fromMacros > 0) {
      calories = fromMacros;
    } else if (fromMacros > 0 && calories < fromMacros * 0.5) {
      calories = fromMacros;
    }
    // Scale floats first, round once — avoids fat 3.6→4 drift before portioning.
    return roundMacrosOnly({
      calories: calories * scale,
      protein: p * scale,
      carbs: c * scale,
      fat: f * scale,
    });
  }
  const servingG = food.serving_size_g != null && food.serving_size_g > 0 ? Number(food.serving_size_g) : 100;
  const scale = grams / servingG;
  return scaleMacros(
    imputeMacros({
      calories: food.kcal_per_serving ?? (food as { calories?: number }).calories,
      protein: food.protein_g,
      carbs: food.carbs_g,
      fat: food.fat_g,
    }),
    scale,
  );
}

export function buildMealFromFoodDetails(
  food: NutritionFoodDetails,
  portion: NutritionFoodPortion | { label: string; gram_weight: number },
): ParsedMeal {
  const grams = Math.max(0, Number(portion.gram_weight) || 0);
  const macros = macrosForPortionGrams(food, grams > 0 ? grams : 100);
  const amount = grams > 0 ? grams : 1;
  return withMealTotals({
    id: makeId("meal"),
    name: food.name,
    items: [
      withBaseline({
        id: makeId("manual-food"),
        name: food.name || "Food",
        brand: food.brand || undefined,
        amount,
        unit: "g",
        macros,
        foodId: food.id || undefined,
        portionG: amount,
        confidence: food.verified ? "high" : "medium",
        assumptions: [portion.label],
        source: "manual_search",
      }),
    ],
    totalMacros: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    createdAt: new Date().toISOString(),
  });
}

export function buildMealFromPlanSlot(meal: NutritionMealPlanMeal): ParsedMeal {
  const name = meal.recipe?.name?.trim() || titleCaseSlot(meal.slot) || "Meal";
  const macros = imputeMacros({
    calories: meal.nutrition?.calories,
    protein: meal.nutrition?.protein_g,
    carbs: meal.nutrition?.carbs_g,
    fat: meal.nutrition?.fat_g,
  });
  return withMealTotals({
    id: makeId("meal"),
    name,
    mealType: mealTypeFromPlanSlot(meal.slot),
    items: [
      withBaseline({
        id: makeId("plan-food"),
        name,
        amount: 1,
        unit: "serving",
        macros,
        confidence: "high",
        assumptions: meal.slot ? [`From ${titleCaseSlot(meal.slot)}`] : [],
        source: "meal_plan",
      }),
    ],
    totalMacros: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    createdAt: new Date().toISOString(),
  });
}

function titleCaseSlot(slot: string): string {
  return String(slot || "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function inferMealTypeFromHour(hour = new Date().getHours()): MealType {
  if (hour < 10) return "breakfast";
  if (hour < 14) return "lunch";
  if (hour < 17) return "snack";
  return "dinner";
}

/** Session Ticket punch: filled only when target is set and met. */
export function isTargetPunched(value: number, target: number): boolean {
  return target > 0 && value >= target;
}

/** 0–1 progress toward a macro target (capped; overage still shows in the numbers). */
export function macroProgressRatio(logged: number, target: number): number {
  if (!(target > 0) || !Number.isFinite(logged) || !Number.isFinite(target)) return 0;
  return Math.min(1, Math.max(0, logged / target));
}

export function mealTypeFromPlanSlot(slot: string): MealType | undefined {
  const s = String(slot || "")
    .toLowerCase()
    .replace(/-/g, "_");
  if (s === "breakfast" || s === "lunch" || s === "dinner" || s === "snack") return s;
  if (s.includes("pre") || s.includes("post") || s.includes("snack")) return "snack";
  return undefined;
}

/** Best-effort rebuild of a ParsedMeal from a persisted log row (copy yesterday). */
export function buildMealFromLogEntry(log: NutritionLogEntry): ParsedMeal {
  const name = (log.meal_name || log.food_name || "Meal").trim() || "Meal";
  const amount = log.portion_g != null && log.portion_g > 0 ? Number(log.portion_g) : 1;
  const unit = log.portion_g != null && log.portion_g > 0 ? "g" : log.portion_label || "serving";
  const macros = {
    calories: roundMacro(log.calories),
    protein: roundMacro(log.protein_g),
    carbs: roundMacro(log.carbs_g),
    fat: roundMacro(log.fat_g),
  };
  const mealType =
    log.meal_type === "breakfast" ||
    log.meal_type === "lunch" ||
    log.meal_type === "dinner" ||
    log.meal_type === "snack"
      ? log.meal_type
      : undefined;
  return withMealTotals({
    id: makeId("meal"),
    name,
    mealType,
    items: [
      withBaseline({
        id: makeId("log-food"),
        name: log.food_name || name,
        amount,
        unit: String(unit),
        macros,
        foodId: log.food_id || undefined,
        portionG: log.portion_g != null ? Number(log.portion_g) : undefined,
        confidence: "medium",
        assumptions: [],
        source: "recent",
      }),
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
  const macros = {
    calories: roundMacro(input.calories),
    protein: roundMacro(input.protein),
    carbs: roundMacro(input.carbs),
    fat: roundMacro(input.fat),
  };
  return withMealTotals({
    id: makeId("meal"),
    name,
    items: [
      withBaseline({
        id: makeId("quick-food"),
        name,
        amount: 1,
        unit: "entry",
        macros,
        confidence: "high",
        assumptions: [],
        source: "quick_add",
      }),
    ],
    totalMacros: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    createdAt: new Date().toISOString(),
  });
}

export function cloneMealForReuse(meal: ParsedMeal): ParsedMeal {
  return withMealTotals({
    ...meal,
    id: makeId("meal"),
    mealType: meal.mealType,
    createdAt: new Date().toISOString(),
    items: meal.items.map((item) =>
      withBaseline({
        ...item,
        id: makeId("recent-food"),
        source: "recent",
      }),
    ),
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

/** Empty draft for the create-saved-meal composer. */
export function buildEmptyMealDraft(name = ""): ParsedMeal {
  return withMealTotals({
    id: makeId("meal"),
    name: name.trim(),
    items: [],
    totalMacros: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    createdAt: new Date().toISOString(),
  });
}

function itemHasMacros(item: ParsedFoodItem): boolean {
  const m = item.macros;
  return m.calories > 0 || m.protein > 0 || m.carbs > 0 || m.fat > 0;
}

/** Append foods from a composed logging meal into a saved-meal draft. */
export function mergeMealDraft(draft: ParsedMeal, added: ParsedMeal): ParsedMeal {
  const incoming = cloneMealForReuse(added).items;
  const existing = draft.items.filter(itemHasMacros);
  const nextItems = existing.length ? [...existing, ...incoming] : incoming;
  return withMealTotals({
    ...draft,
    name: draft.name.trim() || added.name.trim() || draft.name,
    items: nextItems,
  });
}

/**
 * One DB / UI card per meal. Multi-item meals are aggregated (item breakdown in notes)
 * so logging chicken + rice + coffee does not create three "Breakfast" cards.
 */
export function toNutritionLogInputs(
  meal: ParsedMeal,
  opts?: { date?: string; mealType?: MealType },
): NutritionLogInput[] {
  return [toNutritionLogInput(meal, opts)];
}

/** Single-row payload for the whole meal (aggregated when multiple items). */
export function toNutritionLogInput(meal: ParsedMeal, opts?: { date?: string; mealType?: MealType }): NutritionLogInput {
  const mealType = opts?.mealType ?? meal.mealType ?? inferMealTypeFromHour();
  const mealName = meal.name?.trim() || meal.rawInput?.trim() || "Meal";
  const notes =
    meal.items.length > 1 || meal.rawInput ? buildMealNotes(meal) : undefined;

  if (meal.items.length === 1) {
    const item = meal.items[0];
    const portionG =
      item.portionG != null
        ? item.portionG
        : isGramUnit(item.unit)
          ? item.amount
          : undefined;
    return {
      date: opts?.date,
      meal_name: mealName,
      meal_type: mealType,
      food_name: item.name,
      food_id: item.foodId,
      portion_g: portionG != null && Number.isFinite(portionG) ? Math.max(0, portionG) : undefined,
      portion_label: `${formatAmount(item.amount)} ${item.unit}`,
      calories: roundMacro(item.macros.calories),
      protein_g: roundMacro(item.macros.protein),
      carbs_g: roundMacro(item.macros.carbs),
      fat_g: roundMacro(item.macros.fat),
      notes,
    };
  }

  const total = meal.totalMacros;
  const foodSummary = meal.items
    .map((item) => item.name?.trim())
    .filter(Boolean)
    .join(", ");
  return {
    date: opts?.date,
    meal_name: mealName,
    meal_type: mealType,
    food_name: foodSummary || mealName,
    portion_label: `${meal.items.length} items`,
    calories: roundMacro(total.calories),
    protein_g: roundMacro(total.protein),
    carbs_g: roundMacro(total.carbs),
    fat_g: roundMacro(total.fat),
    notes: buildMealNotes(meal),
  };
}

export function savedMealPayloadFromParsed(meal: ParsedMeal): {
  name: string;
  meal_type?: MealType;
  items: Array<Record<string, unknown>>;
  total_calories: number;
  total_protein_g: number;
  total_carbs_g: number;
  total_fat_g: number;
} {
  const normalized = withMealTotals(meal);
  return {
    name: normalized.name?.trim() || normalized.rawInput?.trim() || "Saved meal",
    meal_type: normalized.mealType,
    items: normalized.items.map((item) => ({
      food_id: item.foodId ?? null,
      food_name: item.name,
      portion_g: item.portionG ?? (isGramUnit(item.unit) ? item.amount : null),
      portion_label: `${formatAmount(item.amount)} ${item.unit}`,
      calories: roundMacro(item.macros.calories),
      protein_g: roundMacro(item.macros.protein),
      carbs_g: roundMacro(item.macros.carbs),
      fat_g: roundMacro(item.macros.fat),
    })),
    total_calories: roundMacro(normalized.totalMacros.calories),
    total_protein_g: roundMacro(normalized.totalMacros.protein),
    total_carbs_g: roundMacro(normalized.totalMacros.carbs),
    total_fat_g: roundMacro(normalized.totalMacros.fat),
  };
}

export function buildMealFromSavedMeal(saved: {
  name: string;
  meal_type?: string | null;
  items?: Array<{
    food_id?: string | null;
    food_name?: string | null;
    portion_g?: number | null;
    portion_label?: string | null;
    protein_g?: number | null;
    carbs_g?: number | null;
    fat_g?: number | null;
    calories?: number | null;
  }>;
}): ParsedMeal {
  const mealType =
    saved.meal_type === "breakfast" ||
    saved.meal_type === "lunch" ||
    saved.meal_type === "dinner" ||
    saved.meal_type === "snack"
      ? saved.meal_type
      : undefined;
  const items = (saved.items ?? []).map((item) => {
    const amount = item.portion_g != null && item.portion_g > 0 ? Number(item.portion_g) : 1;
    const unit = item.portion_g != null && item.portion_g > 0 ? "g" : "serving";
    return withBaseline({
      id: makeId("saved-food"),
      name: item.food_name || saved.name || "Food",
      amount,
      unit,
      macros: {
        calories: roundMacro(item.calories),
        protein: roundMacro(item.protein_g),
        carbs: roundMacro(item.carbs_g),
        fat: roundMacro(item.fat_g),
      },
      foodId: item.food_id || undefined,
      portionG: item.portion_g != null ? Number(item.portion_g) : undefined,
      confidence: "high" as const,
      assumptions: item.portion_label ? [item.portion_label] : [],
      source: "recent" as const,
    });
  });
  return withMealTotals({
    id: makeId("meal"),
    name: saved.name,
    mealType,
    items: items.length
      ? items
      : [
          withBaseline({
            id: makeId("saved-food"),
            name: saved.name || "Saved meal",
            amount: 1,
            unit: "serving",
            macros: { calories: 0, protein: 0, carbs: 0, fat: 0 },
            confidence: "medium",
            source: "recent",
          }),
        ],
    totalMacros: { calories: 0, protein: 0, carbs: 0, fat: 0 },
    createdAt: new Date().toISOString(),
  });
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
