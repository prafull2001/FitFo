import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  DEFAULT_WARMUP_FORMULA,
  type WarmUpFormulaStep,
} from "./warmUpCalculator";

const STORAGE_KEY = "@fitfo:warmup-calculator-formula:v1";

function normalizeFormula(raw: unknown): WarmUpFormulaStep[] | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  const steps = raw
    .map((item, index) => {
      if (!item || typeof item !== "object") {
        return null;
      }
      const record = item as Partial<WarmUpFormulaStep>;
      const percent = Number(record.percent);
      const reps = Number(record.reps);
      if (!Number.isFinite(percent) || !Number.isFinite(reps) || reps <= 0) {
        return null;
      }
      if (percent < 0 || percent > 100) {
        return null;
      }
      return {
        id: typeof record.id === "string" ? record.id : `wu-${index + 1}`,
        percent,
        reps: Math.round(reps),
        useBar: record.useBar === true,
      };
    })
    .filter((step): step is WarmUpFormulaStep => step != null);

  return steps.length > 0 ? steps : null;
}

export async function getWarmUpFormula(userId?: string | null): Promise<WarmUpFormulaStep[]> {
  const key = userId ? `${STORAGE_KEY}:${userId}` : STORAGE_KEY;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) {
      return [...DEFAULT_WARMUP_FORMULA];
    }
    const parsed = normalizeFormula(JSON.parse(raw));
    return parsed ?? [...DEFAULT_WARMUP_FORMULA];
  } catch {
    return [...DEFAULT_WARMUP_FORMULA];
  }
}

export async function saveWarmUpFormula(
  formula: readonly WarmUpFormulaStep[],
  userId?: string | null,
): Promise<void> {
  const key = userId ? `${STORAGE_KEY}:${userId}` : STORAGE_KEY;
  await AsyncStorage.setItem(key, JSON.stringify(formula));
}

export async function resetWarmUpFormula(userId?: string | null): Promise<void> {
  await saveWarmUpFormula(DEFAULT_WARMUP_FORMULA, userId);
}
