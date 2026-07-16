/** Coach-facing labels and extraction for client intake answers. */

import type { ClientIntakeResponse, ClientMobileProfile } from "@/lib/coachingApi";

export const INTAKE_GOAL_LABELS: Record<string, string> = {
  build_muscle: "Bulk",
  lose_fat_keep_muscle: "Cut",
  recomp: "Recomp",
  get_stronger: "Strength",
  strength_and_size: "Strength + size",
  athletic_performance: "Athleticism",
  weak_point: "Weak point focus",
  limited_time: "Limited time",
};

const EXPERIENCE_LABELS: Record<string, string> = {
  zero_to_three_months: "New (0-3 months)",
  three_to_twelve_months: "Beginner (3-12 months)",
  one_to_three_years: "Intermediate (1-3 years)",
  three_plus_years: "Advanced (3+ years)",
  returning_after_layoff: "Returning after a break",
};

export const NUTRITION_SUPPORT_LABELS: Record<string, string> = {
  no_nutrition_guidance: "No nutrition guidance",
  nutrition_plan: "Meal plan + macros",
  macros_only: "Macros only",
  macro_targets: "Macro targets",
  general_guidance: "General guidance",
  full_nutrition_coaching: "Full nutrition coaching",
};

export const TRAINING_SPLIT_LABELS: Record<string, string> = {
  ppl: "Push / pull / legs",
  upper_lower: "Upper / lower",
  bro_split: "Bro split",
  full_body: "Full body",
  five_three_one: "5/3/1",
  arnold_split: "Arnold split",
  custom: "Custom split",
};

export const PAIN_FLAG_LABELS: Record<string, string> = {
  shoulder: "Shoulder",
  elbow: "Elbow",
  wrist: "Wrist",
  lower_back: "Lower back",
  hip: "Hip",
  knee: "Knee",
  ankle: "Ankle",
  neck: "Neck",
};

const SESSION_LENGTH_LABELS: Record<string, string> = {
  under_45: "Under 45 min",
  fortyfive_to_60: "45-60 min",
  sixty_to_75: "60-75 min",
  seventyfive_to_90: "75-90 min",
};

const EQUIPMENT_LABELS: Record<string, string> = {
  full_commercial_gym: "Full commercial gym",
  barbell: "Barbell",
  dumbbells: "Dumbbells",
  adjustable_dumbbells: "Adjustable dumbbells",
  machines: "Machines",
  cables: "Cables",
  bench: "Bench",
  pullup_bar: "Pull-up bar",
  bands: "Bands",
  bodyweight_only: "Bodyweight only",
};

const DAY_LABELS: Record<string, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

export type IntakePhoto = {
  url: string;
  label: string;
};

export type ClientIntakeSummary = {
  hasIntake: boolean;
  submittedAt: string | null;
  goal: string | null;
  trainingExperience: string | null;
  daysPerWeek: string | null;
  trainingDays: string | null;
  injuriesLimitations: string | null;
  gymAccess: string | null;
  currentBodyweight: string | null;
  mainStruggle: string | null;
  weakPoints: string[];
  sessionLength: string | null;
};

function prettify(value: string): string {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatIntakeChoice(
  map: Record<string, string>,
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  return map[lower] ?? map[trimmed] ?? prettify(trimmed);
}

export function formatIntakeGoal(value: string | null | undefined): string | null {
  return formatIntakeChoice(INTAKE_GOAL_LABELS, value);
}

export function formatIntakeExperience(value: string | null | undefined): string | null {
  return formatIntakeChoice(EXPERIENCE_LABELS, value);
}

export function formatIntakeNutritionSupport(value: string | null | undefined): string | null {
  return formatIntakeChoice(NUTRITION_SUPPORT_LABELS, value);
}

export function formatIntakeEquipment(value: string): string {
  return formatIntakeChoice(EQUIPMENT_LABELS, value) ?? prettify(value);
}

export function formatIntakeTrainingDay(value: string): string {
  return formatIntakeChoice(DAY_LABELS, value) ?? prettify(value);
}

export function formatIntakeSessionLength(value: string | number | null | undefined): string | null {
  if (value == null || value === "") return null;
  const text = String(value).trim();
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    if (Number.isFinite(n) && n > 0) return `${Math.round(n)} min`;
  }
  return formatIntakeChoice(SESSION_LENGTH_LABELS, text);
}

export function formatIntakeDaysPerWeek(value: string | number | null | undefined): string | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  if (Number.isFinite(n) && n > 0) {
    return n === 1 ? "1 day / week" : `${Math.round(n)} days / week`;
  }
  return prettify(String(value));
}

function labelFrom(map: Record<string, string>, value: string | null | undefined): string | null {
  if (!value) return null;
  return map[value] ?? prettify(value);
}

function listValues(value: string[] | string | null | undefined): string[] {
  const raw = Array.isArray(value) ? value : value ? [value] : [];
  return raw.map((item) => String(item).trim()).filter(Boolean);
}

function extraDict(intake: ClientIntakeResponse | null | undefined): Record<string, unknown> {
  return intake?.extra && typeof intake.extra === "object" ? intake.extra : {};
}

function bodyWeightLbs(
  intake: ClientIntakeResponse | null | undefined,
  mobile: ClientMobileProfile | null | undefined,
  weightTrend: { weight_lbs?: number | null }[] | undefined,
): string | null {
  const extra = extraDict(intake);
  const bodyData =
    extra.body_data && typeof extra.body_data === "object"
      ? (extra.body_data as Record<string, unknown>)
      : null;
  const fromIntake = bodyData?.weight_lbs;
  if (fromIntake != null && String(fromIntake).trim()) {
    const n = Number(fromIntake);
    if (Number.isFinite(n) && n > 0) return `${Math.round(n)} lb`;
    return `${String(fromIntake).trim()} lb`;
  }
  const fromTrend = weightTrend?.[0]?.weight_lbs;
  if (typeof fromTrend === "number" && Number.isFinite(fromTrend)) {
    return `${Math.round(fromTrend)} lb`;
  }
  const fromMobile = mobile?.onboarding?.weight_lbs;
  if (typeof fromMobile === "number" && Number.isFinite(fromMobile)) {
    return `${Math.round(fromMobile)} lb`;
  }
  return null;
}

function daysPerWeek(intake: ClientIntakeResponse | null | undefined): string | null {
  const extra = extraDict(intake);
  const explicit = extra.days_per_week;
  if (explicit != null && String(explicit).trim()) {
    return `${String(explicit).trim()} days / week`;
  }
  if (intake?.sessions_per_week) {
    return `${intake.sessions_per_week} days / week`;
  }
  const trainingDays = listValues(extra.training_days as string[] | undefined);
  if (trainingDays.length) {
    return `${trainingDays.length} days / week`;
  }
  return null;
}

function injuriesLimitations(intake: ClientIntakeResponse | null | undefined): string | null {
  const extra = extraDict(intake);
  const parts: string[] = [];
  const painFlags = listValues(extra.pain_flags as string[] | undefined).filter((f) => f !== "none");
  if (painFlags.length) {
    parts.push(
      `Pain: ${painFlags.map((f) => formatIntakeChoice(PAIN_FLAG_LABELS, f) ?? prettify(f)).join(", ")}`,
    );
  }
  const avoid = listValues(extra.avoid_exercises as string[] | undefined).filter((f) => f !== "none");
  if (avoid.length) {
    parts.push(`Avoid: ${avoid.map((f) => prettify(f)).join(", ")}`);
  }
  const painNotes = typeof extra.pain_notes === "string" ? extra.pain_notes.trim() : "";
  if (painNotes) parts.push(painNotes);
  const injuries = intake?.injuries?.trim();
  if (injuries && !parts.some((p) => p.includes(injuries))) parts.push(injuries);
  return parts.length ? parts.join("\n") : null;
}

function mainStruggle(intake: ClientIntakeResponse | null | undefined): string | null {
  const extra = extraDict(intake);
  const detail =
    (typeof extra.goal_detail === "string" && extra.goal_detail.trim()) ||
    intake?.motivation?.trim() ||
    null;
  return detail;
}

export function buildClientIntakeSummary(
  intake: ClientIntakeResponse | null | undefined,
  mobile: ClientMobileProfile | null | undefined,
  weightTrend: { weight_lbs?: number | null }[] | undefined,
): ClientIntakeSummary {
  const extra = extraDict(intake);
  const weakPoints = listValues(extra.weak_points as string[] | undefined);
  const equipment = listValues(intake?.equipment).map(formatIntakeEquipment);
  const trainingDays = listValues(extra.training_days as string[] | undefined).map(
    formatIntakeTrainingDay,
  );
  const sessionKey =
    typeof extra.session_length === "string" ? extra.session_length : null;
  const sessionLength =
    formatIntakeSessionLength(sessionKey) ??
    formatIntakeSessionLength(intake?.time_per_session ?? null);

  return {
    hasIntake: Boolean(intake),
    submittedAt: intake?.completed_at ?? null,
    goal: formatIntakeGoal(intake?.primary_goal ?? null),
    trainingExperience: formatIntakeExperience(intake?.experience_level ?? null),
    daysPerWeek: daysPerWeek(intake ?? null),
    trainingDays: trainingDays.length ? trainingDays.join(", ") : null,
    injuriesLimitations: injuriesLimitations(intake ?? null),
    gymAccess: equipment.length ? equipment.join(" · ") : null,
    currentBodyweight: bodyWeightLbs(intake ?? null, mobile ?? null, weightTrend),
    mainStruggle: mainStruggle(intake ?? null),
    weakPoints: weakPoints.map((wp) => prettify(wp)),
    sessionLength,
  };
}

export function collectIntakePhotos(
  weeklyCheckIns: Record<string, unknown>[] | undefined,
  progressPhotos: { url?: string | null; angle?: string | null; taken_at?: string | null; source?: string | null }[] | undefined,
): IntakePhoto[] {
  const seen = new Set<string>();
  const out: IntakePhoto[] = [];

  const push = (url: unknown, label: string) => {
    if (typeof url !== "string" || !url.trim() || seen.has(url)) return;
    seen.add(url);
    out.push({ url: url.trim(), label });
  };

  for (const row of weeklyCheckIns ?? []) {
    const week = String(row.week_start ?? row.week_start_date ?? "Check-in");
    push(row.photo_url, `Check-in · ${week}`);
    const urls = row.photo_urls;
    if (Array.isArray(urls)) {
      urls.forEach((item, i) => {
        if (typeof item === "string") {
          push(item, `Check-in · ${week}${urls.length > 1 ? ` (${i + 1})` : ""}`);
          return;
        }
        if (item && typeof item === "object") {
          const url = (item as { url?: unknown }).url;
          const angle = (item as { angle?: unknown }).angle;
          const angleLabel = angle ? prettify(String(angle)) : `Photo ${i + 1}`;
          push(url, `Check-in · ${week} · ${angleLabel}`);
        }
      });
    }
  }

  for (const photo of progressPhotos ?? []) {
    if (!photo.url) continue;
    const angle = photo.angle ? prettify(String(photo.angle)) : "Progress";
    const prefix = photo.source === "intake" ? "Starting point" : null;
    push(photo.url, prefix ? `${prefix} · ${angle}` : angle);
  }

  return out;
}
