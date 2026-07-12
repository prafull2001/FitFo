/**
 * Coach-facing maintenance calories + macro estimate for a client (mobile).
 *
 * Mirrors the backend Mifflin-St Jeor math in
 * apps/api/app/services/coaching_nutrition.py so the coach sees a consistent
 * number, then applies the coach's own macro split:
 * 1 g/lb protein, 0.3 g/lb fat, remaining calories as carbs.
 *
 * Pure functions, no I/O — safe to unit test.
 */

type Row = Record<string, unknown> | null | undefined;

const LB_PER_KG = 2.205;
const INCH_TO_CM = 2.54;
const CAL_PER_G = { protein: 4, carbs: 4, fat: 9 } as const;
const SEX_TERM = { male: 5, female: -161 } as const;
const SEX_TERM_UNKNOWN = -78;
const PROTEIN_G_PER_LB = 1.0;
const FAT_G_PER_LB = 0.3;

function toNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function roundTo25(value: number): number {
  return Math.round(value / 25) * 25;
}

function asRow(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function onboarding(deep: { mobile?: Row } | null): Record<string, unknown> | null {
  return asRow(deep?.mobile?.["onboarding"]);
}

function bodyData(deep: { intake?: Row } | null): Record<string, unknown> | null {
  return asRow(asRow(deep?.intake?.["extra"])?.["body_data"]);
}

/** Format a height in inches as e.g. `5'10"`; passes through non-numeric input. */
export function formatHeightInches(value: unknown): string | null {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value).trim();
  if (n <= 0) return null;
  const inches = Math.round(n);
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
}

/** TDEE activity multiplier from weekly training frequency (backend parity). */
export function activityMultiplier(daysPerWeek: number | null): number {
  const days = daysPerWeek ?? 3;
  if (days >= 6) return 1.65;
  if (days === 5) return 1.55;
  if (days === 4) return 1.45;
  if (days === 3) return 1.375;
  return 1.3;
}

export function numericWeightLbs(
  deep: { intake?: Row; weight?: Row[] } | null,
  weightTodayLbs: number | null | undefined,
): number | null {
  if (weightTodayLbs != null && Number.isFinite(weightTodayLbs) && weightTodayLbs > 0) {
    return weightTodayLbs;
  }
  const fromIntake = toNumber(bodyData(deep)?.["weight_lbs"]);
  if (fromIntake != null) return fromIntake;
  const trend = deep?.weight ?? [];
  const last = trend.length ? toNumber(asRow(trend[trend.length - 1])?.["weight_lbs"]) : null;
  if (last != null) return last;
  return toNumber(onboarding(deep)?.["weight_lbs"]);
}

export function numericHeightInches(deep: { intake?: Row; mobile?: Row } | null): number | null {
  return (
    toNumber(bodyData(deep)?.["height_inches"]) ??
    toNumber(onboarding(deep)?.["height_inches"])
  );
}

export function numericAge(deep: { intake?: Row; mobile?: Row } | null): number | null {
  return toNumber(bodyData(deep)?.["age"]) ?? toNumber(onboarding(deep)?.["age"]);
}

export function clientSex(deep: { mobile?: Row } | null): "male" | "female" | null {
  const raw = String(onboarding(deep)?.["sex"] ?? "").trim().toLowerCase();
  if (raw === "male" || raw === "female") return raw;
  return null;
}

export function numericDaysPerWeek(deep: { intake?: Row; mobile?: Row } | null): number | null {
  const fromMobile = toNumber(onboarding(deep)?.["days_per_week"]);
  if (fromMobile != null) return Math.round(fromMobile);
  const fromSessions = toNumber(deep?.intake?.["sessions_per_week"]);
  if (fromSessions != null) return Math.round(fromSessions);
  const explicit = toNumber(asRow(deep?.intake?.["extra"])?.["days_per_week"]);
  return explicit != null ? Math.round(explicit) : null;
}

export type NutritionTargets = {
  bmr: number;
  maintenance: number;
  activityMult: number;
  daysPerWeek: number | null;
  sexKnown: boolean;
  protein: number;
  fat: number;
  carbs: number;
  proteinKcal: number;
  fatKcal: number;
  carbsKcal: number;
};

/**
 * Estimate maintenance calories (Mifflin-St Jeor × activity) and a macro split
 * anchored at maintenance. Returns null when weight, height, or age is missing.
 */
export function computeNutritionTargets(input: {
  weightLbs: number | null;
  heightInches: number | null;
  age: number | null;
  sex: "male" | "female" | null;
  daysPerWeek: number | null;
}): NutritionTargets | null {
  const { weightLbs, heightInches, age, sex, daysPerWeek } = input;
  if (!weightLbs || !heightInches || !age) return null;

  const weightKg = weightLbs / LB_PER_KG;
  const heightCm = heightInches * INCH_TO_CM;
  const sexTerm = sex ? SEX_TERM[sex] : SEX_TERM_UNKNOWN;
  const bmr = 10 * weightKg + 6.25 * heightCm - 5 * age + sexTerm;

  const activityMult = activityMultiplier(daysPerWeek);
  const maintenance = roundTo25(bmr * activityMult);

  const protein = Math.round(weightLbs * PROTEIN_G_PER_LB);
  const fat = Math.round(weightLbs * FAT_G_PER_LB);
  const proteinKcal = protein * CAL_PER_G.protein;
  const fatKcal = fat * CAL_PER_G.fat;
  const carbs = Math.max(0, Math.round((maintenance - proteinKcal - fatKcal) / CAL_PER_G.carbs));
  const carbsKcal = carbs * CAL_PER_G.carbs;

  return {
    bmr: Math.round(bmr),
    maintenance,
    activityMult,
    daysPerWeek,
    sexKnown: sex != null,
    protein,
    fat,
    carbs,
    proteinKcal,
    fatKcal,
    carbsKcal,
  };
}

export type ClientVitals = {
  age: string | null;
  height: string | null;
  weight: string | null;
  targets: NutritionTargets | null;
};

/** Resolve display stats + nutrition targets from a deep-dive payload. */
export function buildClientVitals(
  deep: { intake?: Row; mobile?: Row; weight?: Row[] } | null,
  weightTodayLbs: number | null | undefined,
): ClientVitals {
  const age = numericAge(deep);
  const height = numericHeightInches(deep);
  const weightLbs = numericWeightLbs(deep, weightTodayLbs);
  return {
    age: age != null ? String(age) : null,
    height: formatHeightInches(height),
    weight: weightLbs != null ? `${Math.round(weightLbs)} lb` : null,
    targets: computeNutritionTargets({
      weightLbs,
      heightInches: height,
      age,
      sex: clientSex(deep),
      daysPerWeek: numericDaysPerWeek(deep),
    }),
  };
}
