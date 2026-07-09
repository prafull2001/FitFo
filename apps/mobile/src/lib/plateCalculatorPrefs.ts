import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  getDefaultBarWeight,
  type PlateUnit,
} from "./plateCalculator";

const STORAGE_PREFIX = "@fitfo:plate-calculator-bar-weight:v1";

function storageKey(unit: PlateUnit, userId?: string | null): string {
  return `${STORAGE_PREFIX}:${userId ?? "anonymous"}:${unit}`;
}

export async function getSavedBarWeight(
  unit: PlateUnit,
  userId?: string | null,
): Promise<number> {
  try {
    const raw = await AsyncStorage.getItem(storageKey(unit, userId));
    const parsed = raw != null ? Number.parseFloat(raw) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  } catch {
    // Fall through to default.
  }
  return getDefaultBarWeight(unit);
}

export async function saveBarWeight(
  unit: PlateUnit,
  barWeight: number,
  userId?: string | null,
): Promise<void> {
  await AsyncStorage.setItem(storageKey(unit, userId), String(barWeight));
}
