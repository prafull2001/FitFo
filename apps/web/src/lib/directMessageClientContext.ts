import type { ClientDeepDive, CoachRoomChatMessage, CohortClient } from "./coachingApi";
import { buildClientIntakeSummary } from "./clientIntakeDisplay";

export type ClientQuestionTopic = {
  id: string;
  label: string;
  hint: string;
};

export type ClientMessageHighlight = {
  id: string;
  body: string;
  created_at: string | null;
  topics: ClientQuestionTopic[];
};

const TOPIC_RULES: { id: string; label: string; hint: string; re: RegExp }[] = [
  {
    id: "program",
    label: "Training plan",
    hint: "Wants to know when they can start training or what's programmed.",
    re: /\b(program|plan|ready|get started|workout|week\s*\d|session)\b/i,
  },
  {
    id: "nutrition",
    label: "Meal plan / nutrition",
    hint: "Asking about macros, meal plan, or diet guidance.",
    re: /\b(meal plan|meal|nutrition|macro|calorie|diet|food plan|protein|eating)\b/i,
  },
  {
    id: "checkin",
    label: "Check-in",
    hint: "Weekly check-in, progress update, or how they're feeling.",
    re: /\b(check[\s-]?in|weigh[\s-]?in|progress photo|how did the week)\b/i,
  },
  {
    id: "pain",
    label: "Pain / injury",
    hint: "Mentioning pain, injury, or exercise limitations.",
    re: /\b(pain|hurt|injur|sore|limit|can't do|cannot do)\b/i,
  },
  {
    id: "billing",
    label: "Billing / access",
    hint: "Payment, subscription, or app access question.",
    re: /\b(pay|payment|charge|subscription|billing|access code|login)\b/i,
  },
];

export function topicsForMessageText(text: string): ClientQuestionTopic[] {
  const hits: ClientQuestionTopic[] = [];
  for (const rule of TOPIC_RULES) {
    if (rule.re.test(text)) {
      hits.push({ id: rule.id, label: rule.label, hint: rule.hint });
    }
  }
  return hits;
}

export function analyzeClientMessages(
  messages: CoachRoomChatMessage[],
  meId: string,
): { highlights: ClientMessageHighlight[]; topics: ClientQuestionTopic[] } {
  const fromClient = messages.filter(
    (m) => m.author.id !== meId && !m.author.is_coach,
  );
  const recent = fromClient.slice(-6).reverse();
  const highlights: ClientMessageHighlight[] = recent.map((m) => ({
    id: m.id,
    body: m.content?.trim() || "",
    created_at: m.created_at ?? null,
    topics: topicsForMessageText(m.content || ""),
  }));

  const seen = new Set<string>();
  const topics: ClientQuestionTopic[] = [];
  for (const msg of recent) {
    for (const topic of topicsForMessageText(msg.content || "")) {
      if (seen.has(topic.id)) continue;
      seen.add(topic.id);
      topics.push(topic);
    }
  }

  return { highlights, topics };
}

export type ClientPlanStatus = {
  headline: string;
  detail: string;
  tone: "ok" | "warn" | "muted";
};

export function deriveClientPlanStatus(deep: ClientDeepDive | null): ClientPlanStatus {
  const program = deep?.program;
  if (!program) {
    return {
      headline: "No program assigned",
      detail: "Build or approve a program in Programs.",
      tone: "warn",
    };
  }

  const weeks = Array.isArray(program.weeks) ? program.weeks : [];
  const unlocked = weeks.filter((week) => {
    const w = week as { status?: string; workouts?: unknown[] };
    if (w.status === "locked") return false;
    return (w.workouts?.length ?? 0) > 0 || w.status === "generated";
  }).length;

  if (weeks.length === 0) {
    return {
      headline: "Program shell only",
      detail: "Program record exists but has no weeks yet.",
      tone: "warn",
    };
  }

  if (unlocked === 0) {
    return {
      headline: "Not generated yet",
      detail: "Week 0 is locked — client may need a check-in or your approval.",
      tone: "warn",
    };
  }

  const name = typeof program.name === "string" && program.name.trim() ? program.name.trim() : "Program";
  return {
    headline: name,
    detail: `${unlocked} of ${weeks.length} week${weeks.length === 1 ? "" : "s"} unlocked for training`,
    tone: "ok",
  };
}

export function deriveNutritionStatus(deep: ClientDeepDive | null): string | null {
  const intake = deep?.intake;
  const extra = intake?.extra;
  const support =
    (typeof extra?.nutrition_support === "string" && extra.nutrition_support.trim()) ||
    (typeof extra?.nutrition_approach === "string" && extra.nutrition_approach.trim()) ||
    null;
  if (support) return support.replace(/_/g, " ");
  const approach =
    typeof deep?.program?.nutrition_approach === "string"
      ? deep.program.nutrition_approach.trim()
      : null;
  return approach ? approach.replace(/_/g, " ") : null;
}

/** Adult height band used for display + Mifflin inputs (matches API clamps). */
const MIN_HEIGHT_INCHES = 36;
const MAX_HEIGHT_INCHES = 96;

function plausibleHeightInches(value: string | number | null | undefined): number | null {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const inches = Math.round(n);
  if (inches < MIN_HEIGHT_INCHES || inches > MAX_HEIGHT_INCHES) return null;
  return inches;
}

export function formatHeightInches(value: string | number | null | undefined): string | null {
  if (value == null || String(value).trim() === "") return null;
  const raw = String(value).trim();
  // Already-formatted heights like 5'10" — keep as display text.
  if (/^\d{1,2}'\d{1,2}"?$/.test(raw)) {
    return raw.endsWith('"') ? raw : `${raw}"`;
  }
  const inches = plausibleHeightInches(value);
  if (inches == null) return null;
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
}

function statAge(deep: ClientDeepDive | null): string | null {
  const bodyData = deep?.intake?.extra?.body_data;
  const fromIntake = bodyData?.age;
  if (fromIntake != null && String(fromIntake).trim()) return String(fromIntake).trim();
  const fromMobile = deep?.mobile?.onboarding?.age;
  if (typeof fromMobile === "number" && Number.isFinite(fromMobile)) return String(fromMobile);
  return null;
}

function statHeight(deep: ClientDeepDive | null): string | null {
  const bodyData = deep?.intake?.extra?.body_data;
  return (
    formatHeightInches(bodyData?.height_inches) ??
    formatHeightInches(deep?.mobile?.onboarding?.height_inches)
  );
}

export function buildDirectMessageProfileSummary(
  deep: ClientDeepDive | null,
  cohort: CohortClient | null,
) {
  const intake = deep?.intake ?? null;
  const mobile = deep?.mobile ?? null;
  const summary = buildClientIntakeSummary(intake, mobile, deep?.weight);
  const client = deep?.client ?? null;

  const weightToday = cohort?.weight_today?.weight_lbs ?? null;

  return {
    age: statAge(deep),
    height: statHeight(deep),
    weight: weightToday != null ? `${Math.round(weightToday)} lb` : summary.currentBodyweight,
    gender: clientGenderLabel(deep),
    summary,
    displayName:
      cohort?.preferred_name?.trim() ||
      cohort?.name?.trim() ||
      (typeof client?.preferred_name === "string" ? client.preferred_name : null) ||
      (typeof client?.name === "string" ? client.name : null) ||
      "Client",
    email: cohort?.email?.trim() || null,
    phone: cohort?.phone?.trim() || null,
    status: cohort?.status?.replace(/_/g, " ") || null,
    tier: cohort?.tier?.replace(/_/g, " ") || null,
    workoutsThisWeek: cohort?.workouts_this_week ?? null,
    lastActivityAt: cohort?.last_activity_at ?? null,
    weightToday: cohort?.weight_today?.weight_lbs ?? null,
    adherencePct: cohort?.adherence?.workout_adherence_pct ?? null,
  };
}

// ─── Maintenance calories & macro targets ──────────────────────────────────
// Mirrors the backend Mifflin-St Jeor math in
// apps/api/app/services/coaching_nutrition.py so the coach sees a consistent
// number, then applies the coach's own macro split (1 g/lb protein,
// 0.3 g/lb fat, remaining calories as carbs).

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

/** Always moderate (≈10k steps / TDEEcalculator.net Moderate). daysPerWeek ignored. */
export function activityMultiplier(_daysPerWeek?: number | null): number {
  return 1.55;
}

export function numericWeightLbs(
  deep: ClientDeepDive | null,
  cohort: CohortClient | null,
): number | null {
  const today = cohort?.weight_today?.weight_lbs;
  if (today != null && Number.isFinite(today) && today > 0) return today;
  const bodyData = deep?.intake?.extra?.body_data;
  const fromIntake = toNumber(bodyData?.weight_lbs);
  if (fromIntake != null) return fromIntake;
  const trend = deep?.weight?.filter((w) => w.weight_lbs != null) ?? [];
  const last = trend.length ? trend[trend.length - 1]?.weight_lbs : null;
  if (last != null && Number.isFinite(last) && last > 0) return last;
  return toNumber(deep?.mobile?.onboarding?.weight_lbs);
}

export function numericHeightInches(deep: ClientDeepDive | null): number | null {
  return (
    plausibleHeightInches(deep?.intake?.extra?.body_data?.height_inches) ??
    plausibleHeightInches(deep?.mobile?.onboarding?.height_inches)
  );
}

export function numericAge(deep: ClientDeepDive | null): number | null {
  return (
    toNumber(deep?.intake?.extra?.body_data?.age) ??
    toNumber(deep?.mobile?.onboarding?.age)
  );
}

function rawClientSex(deep: ClientDeepDive | null): string | null {
  const intake = deep?.intake as { sex?: unknown; extra?: Record<string, unknown> | null } | null | undefined;
  const candidates = [
    intake?.sex,
    intake?.extra?.sex,
    intake?.extra?.biological_sex,
    intake?.extra?.gender,
    deep?.mobile?.onboarding?.sex,
  ];
  for (const candidate of candidates) {
    const raw = String(candidate ?? "").trim().toLowerCase();
    if (raw) return raw;
  }
  return null;
}

/** Sex used for Mifflin-St Jeor (male/female only). */
export function clientSex(deep: ClientDeepDive | null): "male" | "female" | null {
  const raw = rawClientSex(deep);
  if (raw === "male" || raw === "m" || raw === "man") return "male";
  if (raw === "female" || raw === "f" || raw === "woman" || raw === "women") return "female";
  return null;
}

/** Display label for the Gender stat tile. */
export function clientGenderLabel(deep: ClientDeepDive | null): string | null {
  const raw = rawClientSex(deep);
  if (!raw) return null;
  if (raw === "male" || raw === "m" || raw === "man") return "Male";
  if (raw === "female" || raw === "f" || raw === "woman" || raw === "women") return "Female";
  // Short label — StatTile truncates in a 4-col grid.
  if (raw === "prefer_not_to_say" || raw === "prefer not to say") return "Unspecified";
  if (raw === "other") return "Other";
  return raw.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function numericDaysPerWeek(
  deep: ClientDeepDive | null,
  summaryDaysPerWeek: string | null,
): number | null {
  const fromMobile = toNumber(deep?.mobile?.onboarding?.days_per_week);
  if (fromMobile != null) return Math.round(fromMobile);
  const fromSessions = toNumber(deep?.intake?.sessions_per_week);
  if (fromSessions != null) return Math.round(fromSessions);
  const parsed = summaryDaysPerWeek ? Number.parseInt(summaryDaysPerWeek, 10) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export type NutritionTargets = {
  bmr: number;
  maintenance: number;
  /** Body weight used for the macro split — needed to recompute per calorie mode. */
  weightLbs: number;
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
    weightLbs,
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

/** Convenience: resolve inputs from the deep-dive payload and compute targets. */
export function buildDmNutritionTargets(
  deep: ClientDeepDive | null,
  cohort: CohortClient | null,
  summaryDaysPerWeek: string | null,
): NutritionTargets | null {
  return computeNutritionTargets({
    weightLbs: numericWeightLbs(deep, cohort),
    heightInches: numericHeightInches(deep),
    age: numericAge(deep),
    sex: clientSex(deep),
    daysPerWeek: numericDaysPerWeek(deep, summaryDaysPerWeek),
  });
}

// ─── Calorie-target modes (Cut → Bulk) ───────────────────────────────────────
// The coach can shift the client's daily target off maintenance by a fixed
// calorie offset (never a percentage). Protein (1 g/lb) and fat (0.3 g/lb) stay
// fixed; carbs absorb the surplus/deficit.

export type CalorieTargetMode =
  | "hard_cut"
  | "light_cut"
  | "maintain"
  | "lean_bulk"
  | "hard_bulk";

export const CALORIE_OFFSETS: Record<CalorieTargetMode, number> = {
  hard_cut: -500,
  light_cut: -250,
  maintain: 0,
  lean_bulk: 250,
  hard_bulk: 500,
};

/** Left-to-right order for the segmented control. */
export const CALORIE_MODE_ORDER: CalorieTargetMode[] = [
  "hard_cut",
  "light_cut",
  "maintain",
  "lean_bulk",
  "hard_bulk",
];

/** Short labels for the segmented control (rendered on two lines when needed). */
export const CALORIE_MODE_LABELS: Record<CalorieTargetMode, string> = {
  hard_cut: "Cut",
  light_cut: "Light Cut",
  maintain: "Maintain",
  lean_bulk: "Light Bulk",
  hard_bulk: "Bulk",
};

/** Uppercase heading shown above the calorie number. */
export const CALORIE_MODE_HEADINGS: Record<CalorieTargetMode, string> = {
  hard_cut: "CUT",
  light_cut: "LIGHT CUT",
  maintain: "MAINTAIN",
  lean_bulk: "LIGHT BULK",
  hard_bulk: "BULK",
};

/** "500 kcal deficit" / "Maintenance target" / "250 kcal surplus" etc. */
export function calorieModeDifferenceLabel(mode: CalorieTargetMode): string {
  const offset = CALORIE_OFFSETS[mode];
  if (offset === 0) return "Maintenance target";
  const magnitude = Math.abs(offset);
  return offset < 0 ? `${magnitude} kcal deficit` : `${magnitude} kcal surplus`;
}

export type TargetMacros = {
  targetCalories: number;
  proteinGrams: number;
  carbGrams: number;
  fatGrams: number;
};

/**
 * Pure macro calculator for a calorie-target mode. Protein is fixed at 1 g/lb,
 * fat at 0.3 g/lb, and carbs receive every remaining calorie (never negative).
 */
export function calculateTargetMacros({
  maintenanceCalories,
  weightLb,
  mode,
}: {
  maintenanceCalories: number;
  weightLb: number;
  mode: CalorieTargetMode;
}): TargetMacros {
  const targetCalories = maintenanceCalories + CALORIE_OFFSETS[mode];

  const proteinGrams = Math.round(weightLb);
  const fatGrams = Math.round(weightLb * 0.3);

  const proteinCalories = proteinGrams * 4;
  const fatCalories = fatGrams * 9;

  const carbGrams = Math.max(
    0,
    Math.round((targetCalories - proteinCalories - fatCalories) / 4),
  );

  return {
    targetCalories,
    proteinGrams,
    carbGrams,
    fatGrams,
  };
}

/** Map a client's intake goal token/text onto a sensible default calorie mode. */
export function defaultCalorieModeFromGoal(
  goal: string | null | undefined,
): CalorieTargetMode {
  const raw = String(goal ?? "").trim().toLowerCase();
  if (!raw) return "maintain";
  // Explicit intake tokens first (see INTAKE_GOAL_LABELS).
  if (raw === "lose_fat_keep_muscle") return "light_cut";
  if (raw === "build_muscle") return "lean_bulk";
  // Free-text / other tokens: fall back to keyword matching.
  if (/\b(cut|fat[\s_-]?loss|lose|shred|lean[\s_-]?out|deficit|weight[\s_-]?loss)\b/.test(raw)) {
    return "light_cut";
  }
  if (/\b(bulk|gain|build|muscle|mass|surplus|size)\b/.test(raw)) {
    return "lean_bulk";
  }
  return "maintain";
}

/** Resolve the default calorie mode from a deep-dive payload's intake goal. */
export function deriveDefaultCalorieMode(deep: ClientDeepDive | null): CalorieTargetMode {
  const goal =
    (typeof deep?.intake?.primary_goal === "string" ? deep.intake.primary_goal : null) ??
    (typeof deep?.client?.goal_statement === "string" ? deep.client.goal_statement : null);
  return defaultCalorieModeFromGoal(goal);
}

export function isCalorieTargetMode(value: unknown): value is CalorieTargetMode {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(CALORIE_OFFSETS, value)
  );
}

export function fmtMessageTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
