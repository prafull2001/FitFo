export type MeasurementUnitSystem = "imperial" | "metric";
export type WeightUnit = "lb" | "kg";

const LBS_PER_KG = 2.2046226218;
const INCHES_PER_METER = 39.3700787402;

export function kgToLbs(kg: number): number {
  return kg * LBS_PER_KG;
}

export function lbsToKg(lbs: number): number {
  return lbs / LBS_PER_KG;
}

export function metersToInches(meters: number): number {
  return meters * INCHES_PER_METER;
}

export function inchesToMeters(inches: number): number {
  return inches / INCHES_PER_METER;
}

export function cmToInches(centimeters: number): number {
  return metersToInches(centimeters / 100);
}

export function inchesToCm(inches: number): number {
  return inchesToMeters(inches) * 100;
}

export function feetInchesToTotalInches(feet: number, inches: number): number {
  return feet * 12 + inches;
}

export function totalInchesToFeetInches(totalInches: number): {
  feet: number;
  inches: number;
} {
  const safeTotal = Math.max(0, Math.round(totalInches));
  const feet = Math.floor(safeTotal / 12);
  const inches = safeTotal % 12;
  return { feet, inches };
}

/** Whole-year age from a calendar birth date (local timezone). */
export function computeAgeFromBirthDate(
  year: number,
  month: number,
  day: number,
): number | null {
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    year < 1900
  ) {
    return null;
  }
  const birth = new Date(year, month - 1, day);
  if (
    birth.getFullYear() !== year ||
    birth.getMonth() !== month - 1 ||
    birth.getDate() !== day
  ) {
    return null;
  }
  const today = new Date();
  if (birth > today) {
    return null;
  }
  let age = today.getFullYear() - year;
  const hadBirthdayThisYear =
    today.getMonth() > birth.getMonth() ||
    (today.getMonth() === birth.getMonth() && today.getDate() >= birth.getDate());
  if (!hadBirthdayThisYear) {
    age -= 1;
  }
  return age;
}

export function formatBirthDateIso(
  year: number,
  month: number,
  day: number,
): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function formatMetricNumber(value: number, maxDecimals = 2): string {
  const rounded = Number(value.toFixed(maxDecimals));
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

export function weightUnitForSystem(system: MeasurementUnitSystem): WeightUnit {
  return system === "metric" ? "kg" : "lb";
}

export function measurementSystemForWeightUnit(
  unit: WeightUnit,
): MeasurementUnitSystem {
  return unit === "kg" ? "metric" : "imperial";
}

/** Normalize persisted set unit fields (`weightUnit`, `weight_unit`, legacy variants). */
export function normalizeWeightUnit(value: unknown): WeightUnit | undefined {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (raw === "kg" || raw === "kilogram" || raw === "kilograms") {
    return "kg";
  }
  if (raw === "lb" || raw === "lbs" || raw === "pound" || raw === "pounds") {
    return "lb";
  }
  return undefined;
}

export function convertWeightValue(
  value: number,
  from: WeightUnit,
  to: WeightUnit,
): number {
  if (from === to) {
    return value;
  }
  return from === "kg" ? kgToLbs(value) : lbsToKg(value);
}

export function formatLoggedWeightForUnit(value: number, unit: WeightUnit): string {
  if (unit === "kg") {
    return formatMetricNumber(value, 1);
  }
  return String(Math.round(value));
}

/** Convert a pounds-stored analytics value into the athlete's preferred unit for UI. */
export function displayWeightFromLbs(lbs: number, unit: WeightUnit): number {
  if (unit === "kg") {
    return Number(lbsToKg(lbs).toFixed(1));
  }
  return Math.round(lbs * 10) / 10;
}

export function weightUnitLabel(unit: WeightUnit, plural = false): string {
  if (unit === "kg") {
    return "kg";
  }
  return plural ? "lbs" : "lb";
}

/** Converts a typed weight string between lb and kg, preserving empty/invalid input. */
export function convertLoggedWeightString(
  raw: string,
  from: WeightUnit,
  to: WeightUnit,
): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return trimmed;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return trimmed;
  }
  return formatLoggedWeightForUnit(convertWeightValue(parsed, from, to), to);
}
