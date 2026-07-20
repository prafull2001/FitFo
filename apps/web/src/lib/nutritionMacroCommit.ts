export const NUTRITION_MACRO_LIMITS = {
  calories: { min: 500, max: 20_000, label: "Calories" },
  protein_g: { min: 0, max: 1_000, label: "Protein" },
  carbs_g: { min: 0, max: 2_000, label: "Carbs" },
  fat_g: { min: 0, max: 500, label: "Fat" },
} as const;

export type NutritionMacroKey = keyof typeof NUTRITION_MACRO_LIMITS;

export type NutritionMacroEdit = {
  key: NutritionMacroKey;
  value: number;
  nutritionPlan: Record<string, unknown>;
};

export function parseNutritionMacroDraft(key: NutritionMacroKey, raw: string): number {
  const digits = raw.replace(/\D/g, "");
  const value = digits ? Number.parseInt(digits, 10) : Number.NaN;
  const { min, max, label } = NUTRITION_MACRO_LIMITS[key];
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} must be between ${min.toLocaleString()} and ${max.toLocaleString()}.`);
  }
  return value;
}

/**
 * Persist a manual macro edit before exposing its dirty recipe state to React.
 * This ordering keeps polling/generation from reading the previous server value.
 */
export async function commitNutritionMacroChange<T>({
  key,
  raw,
  currentPlan,
  persist,
  apply,
}: {
  key: NutritionMacroKey;
  raw: string;
  currentPlan: Record<string, unknown> | null | undefined;
  persist: (edit: NutritionMacroEdit) => Promise<T>;
  apply: (result: T) => void;
}): Promise<number> {
  const value = parseNutritionMacroDraft(key, raw);
  const nutritionPlan = { ...(currentPlan ?? {}), [key]: value };
  const result = await persist({ key, value, nutritionPlan });
  apply(result);
  return value;
}
