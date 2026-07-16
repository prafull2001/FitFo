/** Coach-facing labels and extraction for client intake answers (mobile). */

type IntakeRow = Record<string, unknown> | null | undefined;
type MobileRow = Record<string, unknown> | null | undefined;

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

const SPLIT_LABELS: Record<string, string> = {
  ppl: "Push / Pull / Legs",
  upper_lower: "Upper / Lower",
  bro_split: "Bro split",
  full_body: "Full body",
  five_three_one: "5/3/1",
  arnold_split: "Arnold split",
  custom: "Custom",
};

export type IntakePhoto = { url: string; label: string };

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
  currentSplit: string | null;
  keepCurrentSplit: string | null;
};

function prettify(value: string): string {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function labelFrom(map: Record<string, string>, value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  return map[lower] ?? map[trimmed] ?? prettify(trimmed);
}

/** Human-readable primary goal for athlete-facing UI. */
export function formatIntakeGoal(value: string | null | undefined): string | null {
  if (!value) return null;
  return labelFrom(INTAKE_GOAL_LABELS, value);
}

function listValues(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

function extraDict(intake: IntakeRow): Record<string, unknown> {
  const extra = intake?.extra;
  return extra && typeof extra === "object" ? (extra as Record<string, unknown>) : {};
}

function gstr(row: IntakeRow, key: string): string | null {
  const v = row?.[key];
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function bodyWeightLbs(
  intake: IntakeRow,
  mobile: MobileRow,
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
  const onboarding =
    mobile?.onboarding && typeof mobile.onboarding === "object"
      ? (mobile.onboarding as Record<string, unknown>)
      : null;
  const fromMobile = onboarding?.weight_lbs;
  if (typeof fromMobile === "number" && Number.isFinite(fromMobile)) {
    return `${Math.round(fromMobile)} lb`;
  }
  return null;
}

function daysPerWeek(intake: IntakeRow): string | null {
  const extra = extraDict(intake);
  const explicit = extra.days_per_week;
  if (explicit != null && String(explicit).trim()) {
    return `${String(explicit).trim()} days / week`;
  }
  const sessions = intake?.sessions_per_week;
  if (typeof sessions === "number" && sessions > 0) {
    return `${sessions} days / week`;
  }
  const trainingDays = listValues(extra.training_days);
  if (trainingDays.length) return `${trainingDays.length} days / week`;
  return null;
}

function injuriesLimitations(intake: IntakeRow): string | null {
  const extra = extraDict(intake);
  const parts: string[] = [];
  const painFlags = listValues(extra.pain_flags).filter((f) => f !== "none");
  if (painFlags.length) parts.push(`Pain: ${painFlags.map(prettify).join(", ")}`);
  const avoid = listValues(extra.avoid_exercises).filter((f) => f !== "none");
  if (avoid.length) parts.push(`Avoid: ${avoid.map(prettify).join(", ")}`);
  const painNotes = typeof extra.pain_notes === "string" ? extra.pain_notes.trim() : "";
  if (painNotes) parts.push(painNotes);
  const injuries = gstr(intake, "injuries");
  if (injuries && !parts.some((p) => p.includes(injuries))) parts.push(injuries);
  return parts.length ? parts.join("\n") : null;
}

function mainStruggle(intake: IntakeRow): string | null {
  const extra = extraDict(intake);
  const detail =
    (typeof extra.goal_detail === "string" && extra.goal_detail.trim()) ||
    gstr(intake, "motivation");
  return detail;
}

export function buildClientIntakeSummary(
  intake: IntakeRow,
  mobile: MobileRow,
  weightTrend: { weight_lbs?: number | null }[] | undefined,
): ClientIntakeSummary {
  const extra = extraDict(intake);
  const weakPoints = listValues(extra.weak_points).map(prettify);
  const equipment = listValues(intake?.equipment).map(
    (item) => EQUIPMENT_LABELS[item] ?? prettify(item),
  );
  const trainingDays = listValues(extra.training_days).map(
    (day) => DAY_LABELS[day] ?? prettify(day),
  );
  const sessionKey = typeof extra.session_length === "string" ? extra.session_length : null;
  const timePerSession = intake?.time_per_session;
  const sessionLength =
    sessionKey === "under_45"
      ? "Under 45 min"
      : sessionKey === "fortyfive_to_60"
        ? "45-60 min"
        : sessionKey === "sixty_to_75"
          ? "60-75 min"
          : sessionKey === "seventyfive_to_90"
            ? "75-90 min"
            : typeof timePerSession === "number"
              ? `${timePerSession} min`
              : null;
  const splitKey = typeof extra.current_split === "string" ? extra.current_split : null;
  const customSplit =
    typeof extra.custom_split_notes === "string" ? extra.custom_split_notes.trim() : "";
  const currentSplit = splitKey
    ? splitKey === "custom" && customSplit
      ? `Custom: ${customSplit}`
      : labelFrom(SPLIT_LABELS, splitKey)
    : null;
  const keepSplitRaw = typeof extra.keep_current_split === "string" ? extra.keep_current_split : null;
  const keepCurrentSplit =
    keepSplitRaw === "yes"
      ? "Yes, keep current split"
      : keepSplitRaw === "no"
        ? "No, recommend new split"
        : null;

  return {
    hasIntake: Boolean(intake),
    submittedAt: gstr(intake, "completed_at"),
    goal: labelFrom(INTAKE_GOAL_LABELS, gstr(intake, "primary_goal")),
    trainingExperience: labelFrom(EXPERIENCE_LABELS, gstr(intake, "experience_level")),
    daysPerWeek: daysPerWeek(intake),
    trainingDays: trainingDays.length ? trainingDays.join(", ") : null,
    injuriesLimitations: injuriesLimitations(intake),
    gymAccess: equipment.length ? equipment.join(" · ") : null,
    currentBodyweight: bodyWeightLbs(intake, mobile, weightTrend),
    mainStruggle: mainStruggle(intake),
    weakPoints,
    sessionLength,
    currentSplit,
    keepCurrentSplit,
  };
}

export function collectIntakePhotos(
  weeklyCheckIns: Record<string, unknown>[] | undefined,
  progressPhotos: { url?: string | null; angle?: string | null; source?: string | null }[] | undefined,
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
