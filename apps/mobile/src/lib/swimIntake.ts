/**
 * Swim intake step machine — pure, so vitest can cover the branching without
 * rendering. The component in `components/coaching/SwimIntakeCard.tsx` is a
 * thin renderer over this. See docs/swim-vertical.md.
 */
import type { SwimIntakeSubmission } from "./swimApi";

export type SwimIntakeForm = {
  unit: "yd" | "m";
  pool_length: number;
  ability: string;
  times: Record<string, string>;
  weakness: string[];
  goal: string;
  race_week: number | null;
  strokes: string[];
  sessions_per_week: number;
  session_minutes: number;
  /** Pool, open water, or both. */
  environment: string[];
  equipment: string[];
  strength_opt_in: boolean;
};

export const EMPTY_SWIM_INTAKE: SwimIntakeForm = {
  unit: "yd",
  pool_length: 25,
  ability: "",
  times: {},
  weakness: [],
  goal: "",
  race_week: null,
  strokes: [],
  sessions_per_week: 3,
  session_minutes: 45,
  environment: [],
  equipment: [],
  strength_opt_in: false,
};

export type SwimIntakeStepId =
  | "units"
  | "ability"
  | "times"
  | "weakness"
  | "goal"
  | "race"
  | "strokes"
  | "availability"
  | "environment"
  | "equipment"
  | "recap";

export interface SwimIntakeOption {
  value: string;
  label: string;
  hint?: string;
}

export interface SwimIntakeStep {
  id: SwimIntakeStepId;
  title: string;
  subtitle?: string;
  /** How the renderer draws it. `recap` has no input. */
  kind: "single" | "multi" | "number" | "times" | "recap";
  field?: keyof SwimIntakeForm;
  options?: SwimIntakeOption[];
  /** Steps that don't apply to every client (e.g. race date, times). */
  appliesTo?: (form: SwimIntakeForm) => boolean;
  /** False blocks Next. Steps with no validator are always passable. */
  isAnswered?: (form: SwimIntakeForm) => boolean;
}

export const ABILITY_OPTIONS: SwimIntakeOption[] = [
  { value: "learn_to_swim", label: "Learning to swim", hint: "Not comfortable in deep water yet" },
  { value: "beginner", label: "Beginner", hint: "Can swim, but stop and start" },
  { value: "intermediate", label: "Intermediate", hint: "Can swim 500+ continuously" },
  { value: "advanced", label: "Advanced", hint: "Trained or raced before" },
];

export const WEAKNESS_OPTIONS: SwimIntakeOption[] = [
  { value: "breathing", label: "Breathing" },
  { value: "endurance", label: "Endurance" },
  { value: "technique", label: "Technique" },
  { value: "speed", label: "Speed" },
  { value: "open_water_nerves", label: "Open water nerves" },
  { value: "kick", label: "Kick" },
];

export const GOAL_OPTIONS: SwimIntakeOption[] = [
  { value: "First triathlon", label: "First triathlon" },
  { value: "Ironman / 70.3", label: "Ironman / 70.3" },
  { value: "Faster swim splits", label: "Faster swim splits" },
  { value: "Open water confidence", label: "Open water confidence" },
  { value: "Learn to swim", label: "Learn to swim" },
  { value: "General fitness", label: "General fitness" },
];

export const STROKE_OPTIONS: SwimIntakeOption[] = [
  { value: "freestyle", label: "Freestyle" },
  { value: "backstroke", label: "Backstroke" },
  { value: "breaststroke", label: "Breaststroke" },
  { value: "butterfly", label: "Butterfly" },
];

export const EQUIPMENT_OPTIONS: SwimIntakeOption[] = [
  { value: "kickboard", label: "Kickboard" },
  { value: "pull_buoy", label: "Pull buoy" },
  { value: "paddles", label: "Paddles" },
  { value: "fins", label: "Fins" },
  { value: "snorkel", label: "Snorkel" },
  { value: "band", label: "Resistance band" },
];

export const UNIT_OPTIONS: SwimIntakeOption[] = [
  { value: "yd", label: "Yards", hint: "25 yd pool (most US pools)" },
  { value: "m", label: "Meters", hint: "25 m or 50 m pool" },
];

export const ENVIRONMENT_OPTIONS: SwimIntakeOption[] = [
  { value: "pool", label: "Pool" },
  { value: "open_water", label: "Open water", hint: "Lake, ocean or river" },
];

/** Goals that imply a race on the calendar, so we ask when it is. */
const RACE_GOALS = new Set(["First triathlon", "Ironman / 70.3", "Faster swim splits"]);

export function goalImpliesRace(form: SwimIntakeForm): boolean {
  return RACE_GOALS.has(form.goal);
}

/** True learn-to-swim clients never get a CSS test, so we skip the times step. */
export function shouldAskTimes(form: SwimIntakeForm): boolean {
  return form.ability !== "" && form.ability !== "learn_to_swim";
}

export const SWIM_INTAKE_STEPS: SwimIntakeStep[] = [
  {
    id: "units",
    title: "Yards or meters?",
    subtitle: "Every set is written in the unit your pool uses.",
    kind: "single",
    field: "unit",
    options: UNIT_OPTIONS,
    isAnswered: (f) => Boolean(f.unit),
  },
  {
    id: "ability",
    title: "Where are you right now?",
    kind: "single",
    field: "ability",
    options: ABILITY_OPTIONS,
    isAnswered: (f) => Boolean(f.ability),
  },
  {
    id: "times",
    title: "Any recent times?",
    subtitle: "Optional. Skip it and week 1 opens with a time trial instead.",
    kind: "times",
    field: "times",
    appliesTo: shouldAskTimes,
  },
  {
    id: "weakness",
    title: "What holds you back most?",
    subtitle: "Pick everything that applies.",
    kind: "multi",
    field: "weakness",
    options: WEAKNESS_OPTIONS,
  },
  {
    id: "goal",
    title: "What are you training for?",
    kind: "single",
    field: "goal",
    options: GOAL_OPTIONS,
    isAnswered: (f) => Boolean(f.goal),
  },
  {
    id: "race",
    title: "How many weeks until race day?",
    subtitle: "We taper into it.",
    kind: "number",
    field: "race_week",
    appliesTo: goalImpliesRace,
  },
  {
    id: "strokes",
    title: "Which strokes can you swim?",
    kind: "multi",
    field: "strokes",
    options: STROKE_OPTIONS,
  },
  {
    id: "availability",
    title: "How often can you get in the water?",
    kind: "number",
    field: "sessions_per_week",
    isAnswered: (f) => f.sessions_per_week >= 1,
  },
  {
    id: "environment",
    title: "Where do you swim?",
    subtitle: "Pick everything that applies.",
    kind: "multi",
    field: "environment",
    options: ENVIRONMENT_OPTIONS,
    isAnswered: (f) => normalizeEnvironments(f.environment).length > 0,
  },
  {
    id: "equipment",
    title: "What gear do you have?",
    subtitle: "Drills are picked from what you actually own.",
    kind: "multi",
    field: "equipment",
    options: EQUIPMENT_OPTIONS,
  },
  { id: "recap", title: "Here's your brief.", kind: "recap" },
];

/** The steps this client actually sees, given their answers so far. */
export function visibleSwimIntakeSteps(form: SwimIntakeForm): SwimIntakeStep[] {
  return SWIM_INTAKE_STEPS.filter((step) => !step.appliesTo || step.appliesTo(form));
}

export function canAdvanceSwimIntake(
  step: SwimIntakeStep,
  form: SwimIntakeForm,
): boolean {
  return step.isAnswered ? step.isAnswered(form) : true;
}

/** All required answers present — the gate on building the first block. */
export function isSwimIntakeComplete(form: SwimIntakeForm): boolean {
  return visibleSwimIntakeSteps(form).every((step) => canAdvanceSwimIntake(step, form));
}

/** Coerce a legacy string (or junk) into a string[] without spreading characters. */
export function asStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String).filter((v) => v.trim());
  if (typeof raw === "string" && raw.trim()) return [raw.trim()];
  return [];
}

export function toggleInList(list: unknown, value: string): string[] {
  const current = asStringList(list);
  return current.includes(value)
    ? current.filter((v) => v !== value)
    : [...current, value];
}

/** Recap rows for the last step, in the order they were asked. */
export function swimIntakeRecap(form: SwimIntakeForm): { label: string; value: string }[] {
  const labelFor = (options: SwimIntakeOption[], value: string) =>
    options.find((o) => o.value === value)?.label ?? value;
  const joinLabels = (options: SwimIntakeOption[], values: unknown) => {
    const list = asStringList(values);
    return list.length
      ? list.map((v) => labelFor(options, v)).join(", ")
      : "None";
  };

  const rows: { label: string; value: string }[] = [
    { label: "Units", value: labelFor(UNIT_OPTIONS, form.unit) },
    { label: "Pool", value: `${form.pool_length} ${form.unit}` },
    { label: "Level", value: labelFor(ABILITY_OPTIONS, form.ability) },
  ];
  const times = Object.entries(form.times).filter(([, v]) => v.trim());
  rows.push({
    label: "Times",
    value: times.length
      ? times.map(([k, v]) => `${k.replace("time_", "")}: ${v}`).join(", ")
      : "None — week 1 tests",
  });
  rows.push({ label: "Focus", value: joinLabels(WEAKNESS_OPTIONS, form.weakness) });
  rows.push({ label: "Goal", value: form.goal || "Not set" });
  if (form.race_week) rows.push({ label: "Race", value: `${form.race_week} weeks out` });
  rows.push({ label: "Strokes", value: joinLabels(STROKE_OPTIONS, form.strokes) });
  rows.push({
    label: "Availability",
    value: `${form.sessions_per_week}x per week · ${form.session_minutes} min`,
  });
  rows.push({
    label: "Where",
    value: joinLabels(ENVIRONMENT_OPTIONS, normalizeEnvironments(form.environment)),
  });
  rows.push({ label: "Gear", value: joinLabels(EQUIPMENT_OPTIONS, form.equipment) });
  return rows;
}

export function swimIntakeToSubmission(form: SwimIntakeForm): SwimIntakeSubmission {
  const times = Object.fromEntries(
    Object.entries(form.times).filter(([, v]) => v.trim()),
  );
  return {
    unit: form.unit,
    pool_length: form.pool_length,
    ability: form.ability,
    times,
    weakness: form.weakness,
    goal: form.goal,
    ...(form.race_week ? { race_week: form.race_week } : {}),
    strokes: form.strokes,
    sessions_per_week: form.sessions_per_week,
    session_minutes: form.session_minutes,
    environment: normalizeEnvironments(form.environment) as Array<"pool" | "open_water">,
    equipment: asStringList(form.equipment),
    strength_opt_in: false,
    completed: true,
  };
}

/** Normalize legacy string or list into a multi-select environment list. */
export function normalizeEnvironments(raw: unknown): string[] {
  const allowed = new Set(ENVIRONMENT_OPTIONS.map((o) => o.value));
  const out: string[] = [];
  for (const value of asStringList(raw)) {
    const clean = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
    const key = clean === "openwater" ? "open_water" : clean;
    // Ignore character debris from a legacy string that was wrongly spread.
    if (key.length < 2) continue;
    if (allowed.has(key) && !out.includes(key)) out.push(key);
  }
  return out;
}

/** Rehydrate a saved payload for edit/resume. Unknown values fall back. */
export function swimIntakeFromPayload(
  payload: (SwimIntakeSubmission & { version?: number }) | null | undefined,
): SwimIntakeForm {
  if (!payload) return { ...EMPTY_SWIM_INTAKE };
  return {
    unit: payload.unit === "m" ? "m" : "yd",
    pool_length: Number(payload.pool_length) || 25,
    ability: String(payload.ability ?? ""),
    times: payload.times && typeof payload.times === "object" ? { ...payload.times } : {},
    weakness: asStringList(payload.weakness),
    goal: String(payload.goal ?? ""),
    race_week: payload.race_week ? Number(payload.race_week) : null,
    strokes: asStringList(payload.strokes),
    sessions_per_week: Number(payload.sessions_per_week) || 3,
    session_minutes: Number(payload.session_minutes) || 45,
    environment: normalizeEnvironments(payload.environment),
    equipment: asStringList(payload.equipment),
    strength_opt_in: Boolean(payload.strength_opt_in),
  };
}
