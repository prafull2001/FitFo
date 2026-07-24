import { normalizeEquipmentList, resolveActivePreset } from "./equipment";
import type { OnboardingGoal, UserOnboarding } from "../types";

export type RecentWorkingSetRow = {
  exercise_id?: string;
  exercise_name: string;
  weight: string;
  unit: "lb" | "kg";
  set1_reps: string;
  set2_reps: string;
};

export type IntakeFormPrefill = {
  primaryGoal: string;
  secondaryGoal: string;
  goalDetail: string;
  goalTimeframe: string;
  programCommitment: string;
  experienceLevel: string;
  recentConsistency: string;
  intensityComfort: string;
  trainingDays: string[];
  daysPerWeek: string;
  sessionLength: string;
  currentSplit: string;
  currentSplits: string[];
  /** Legacy yes/no - derived from splitChangePreference on submit. */
  keepCurrentSplit: string;
  /** no_current_split | keep_exactly | improve_structure | replace_completely */
  splitChangePreference: string;
  customSplitNotes: string;
  consecutiveDaysOk: string;
  dayTimeLimits: Record<string, string>;
  mostReliableDays: string[];
  equipment: string[];
  preferredExercises: string[];
  dislikedExercises: string[];
  exercisesToAvoid: string[];
  height: string;
  currentWeight: string;
  age: string;
  sleep: string;
  stress: string;
  soreness: string;
  painFlags: string[];
  /** Legacy mild|moderate|severe - derived from 1–10 scores on submit. */
  painSeverity: Record<string, string>;
  /** Per-area severity 1–10 as strings for TextInput. */
  painSeverityScore: Record<string, string>;
  painTriggers: Record<string, string[]>;
  painTrend: Record<string, string>;
  painNotes: string;
  weakPoints: string[];
  cardioPreference: string;
  currentSteps: string;
  nutritionSupport: string;
  nutritionPhase: string;
  trackingWillingness: string[];
  foodRestrictions: string;
  extraNotes: string;
  sex: string;
  allergies: string[];
  allergyNotes: string;
  dietaryRestrictions: string[];
  dietNotes: string;
  foodsAvoid: string;
  medicalConditions: string[];
  medicalNotes: string;
  supplements: string[];
  supplementNotes: string;
  recentWorkingSets: RecentWorkingSetRow[];
};

export function intakeText(value: string | null | undefined): string {
  return (value ?? "").trim();
}

export function dedupeExerciseList(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const token = raw.trim();
    if (!token) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(token);
  }
  return out;
}

export function scoreToPainSeverityBucket(score: number): "mild" | "moderate" | "severe" {
  if (score <= 3) return "mild";
  if (score <= 6) return "moderate";
  return "severe";
}

export function mapSplitChangeToKeepCurrent(preference: string): string {
  if (preference === "keep_exactly") return "yes";
  if (
    preference === "improve_structure" ||
    preference === "replace_completely" ||
    preference === "no_current_split"
  ) {
    return "no";
  }
  return "";
}

export const EMPTY_INTAKE_PREFILL: IntakeFormPrefill = {
  primaryGoal: "",
  secondaryGoal: "",
  goalDetail: "",
  goalTimeframe: "",
  programCommitment: "",
  experienceLevel: "",
  recentConsistency: "",
  intensityComfort: "",
  trainingDays: [],
  daysPerWeek: "",
  sessionLength: "",
  currentSplit: "",
  currentSplits: [],
  keepCurrentSplit: "",
  splitChangePreference: "",
  customSplitNotes: "",
  consecutiveDaysOk: "",
  dayTimeLimits: {},
  mostReliableDays: [],
  equipment: [],
  preferredExercises: [],
  dislikedExercises: [],
  exercisesToAvoid: [],
  height: "",
  currentWeight: "",
  age: "",
  sleep: "",
  stress: "",
  soreness: "",
  painFlags: [],
  painSeverity: {},
  painSeverityScore: {},
  painTriggers: {},
  painTrend: {},
  painNotes: "",
  weakPoints: [],
  cardioPreference: "",
  currentSteps: "",
  nutritionSupport: "",
  nutritionPhase: "",
  trackingWillingness: [],
  foodRestrictions: "",
  extraNotes: "",
  sex: "",
  allergies: [],
  allergyNotes: "",
  dietaryRestrictions: [],
  dietNotes: "",
  foodsAvoid: "",
  medicalConditions: [],
  medicalNotes: "",
  supplements: [],
  supplementNotes: "",
  recentWorkingSets: [],
};

// Every selectable question gets a sensible default so the intake can be tapped
// straight through - the client only changes what doesn't fit. These are the
// lowest-priority layer: real onboarding data and any saved answers override
// them (see mergeIntakeFormPrefill usage in CoachingIntakeCard). Free-text,
// number, chip, and photo questions stay empty since there's nothing to select.
export const DEFAULT_INTAKE_PREFILL: Partial<IntakeFormPrefill> = {
  primaryGoal: "build_muscle",
  goalDetail: "I want to build muscle and get stronger.",
  goalTimeframe: "3_6_months",
  experienceLevel: "one_to_three_years",
  recentConsistency: "three_to_four_per_week",
  intensityComfort: "can_push_with_guidance",
  trainingDays: ["mon", "wed", "fri"],
  sessionLength: "fortyfive_to_60",
  // Intentionally no split preference default: the keep/change decision is a
  // real choice the client must make, not a tap-through default (B37).
  equipment: ["full_commercial_gym"],
  exercisesToAvoid: ["none"],
  painFlags: ["none"],
  sleep: "seven_to_8",
  stress: "medium",
  weakPoints: ["overall_physique"],
  cardioPreference: "ten_k_steps_only",
  allergies: ["none"],
  dietaryRestrictions: ["none"],
  medicalConditions: ["none"],
  supplements: ["none"],
};

// "Limited time" is a schedule constraint, not a goal - session length covers
// it, so stay_active prefill lands on build_muscle instead.
const ONBOARDING_GOAL_TO_INTAKE: Record<OnboardingGoal, string> = {
  build_muscle: "build_muscle",
  lose_fat: "lose_fat_keep_muscle",
  get_stronger: "get_stronger",
  improve_cardio: "athletic_performance",
  stay_active: "build_muscle",
  athletic_performance: "athletic_performance",
};

const GOAL_PHRASES: Record<OnboardingGoal, string> = {
  build_muscle: "build muscle",
  lose_fat: "lose fat while keeping muscle",
  get_stronger: "get stronger",
  improve_cardio: "improve my conditioning",
  stay_active: "stay consistent and active",
  athletic_performance: "improve athletic performance",
};

const EXPERIENCE_TO_INTAKE: Record<string, string> = {
  beginner: "three_to_twelve_months",
  intermediate: "one_to_three_years",
  advanced: "three_plus_years",
};

function mapOnboardingEquipmentToIntake(tokens: readonly string[] | null | undefined): string[] {
  const normalized = normalizeEquipmentList(tokens);
  if (normalized.length === 0) {
    return [];
  }

  const preset = resolveActivePreset(normalized);
  const result = new Set<string>();
  if (preset === "full_gym") {
    result.add("full_commercial_gym");
  }
  if (preset === "bodyweight") {
    result.add("bodyweight_only");
  }

  const tokenMap: Record<string, string> = {
    barbell: "barbell",
    dumbbell: "dumbbells",
    kettlebell: "dumbbells",
    cable: "cables",
    machine: "machines",
    "smith machine": "machines",
    "ez bar": "barbell",
    bench: "bench",
    "pull-up bar": "pullup_bar",
    "dip station": "bodyweight_only",
    "resistance band": "bands",
    bodyweight: "bodyweight_only",
  };

  for (const token of normalized) {
    const mapped = tokenMap[token];
    if (mapped) {
      result.add(mapped);
    }
  }

  // `bodyweight_only` means *only* bodyweight, so it can't coexist with a full
  // gym or any other equipment. A full-gym client whose list happens to include
  // a bodyweight/dip movement would otherwise be tagged both (contradictory).
  if (result.size > 1) {
    result.delete("bodyweight_only");
  }

  return [...result];
}

function buildGoalDetail(goals: OnboardingGoal[]): string {
  const phrases = goals.map((goal) => GOAL_PHRASES[goal]).filter(Boolean);
  if (phrases.length === 0) {
    return "";
  }
  if (phrases.length === 1) {
    return `I want to ${phrases[0]}.`;
  }
  return `I want to ${phrases.slice(0, -1).join(", ")} and ${phrases[phrases.length - 1]}.`;
}

function mapRecentConsistency(daysPerWeek: number): string {
  if (daysPerWeek <= 0) {
    return "zero_per_week";
  }
  if (daysPerWeek <= 2) {
    return "one_to_two_per_week";
  }
  if (daysPerWeek <= 4) {
    return "three_to_four_per_week";
  }
  return "five_plus_per_week";
}

export function mapOnboardingToIntakePrefill(
  onboarding: UserOnboarding | null | undefined,
): Partial<IntakeFormPrefill> {
  if (!onboarding) {
    return {};
  }

  const primaryGoal =
    onboarding.goals.length > 0
      ? ONBOARDING_GOAL_TO_INTAKE[onboarding.goals[0]] ?? ""
      : "";
  const secondaryCandidate =
    onboarding.goals.length > 1
      ? ONBOARDING_GOAL_TO_INTAKE[onboarding.goals[1]] ?? ""
      : "";
  const secondaryGoal = secondaryCandidate !== primaryGoal ? secondaryCandidate : "";
  const goalDetail = buildGoalDetail(onboarding.goals);
  const equipment = mapOnboardingEquipmentToIntake(onboarding.available_equipment);

  return {
    primaryGoal,
    secondaryGoal,
    goalDetail,
    experienceLevel: EXPERIENCE_TO_INTAKE[onboarding.experience_level] ?? "",
    recentConsistency: mapRecentConsistency(onboarding.days_per_week),
    daysPerWeek: onboarding.days_per_week > 0 ? String(onboarding.days_per_week) : "",
    equipment,
    height: onboarding.height_inches > 0 ? String(onboarding.height_inches) : "",
    currentWeight: onboarding.weight_lbs > 0 ? String(onboarding.weight_lbs) : "",
    age: onboarding.age > 0 ? String(onboarding.age) : "",
    // BMR only distinguishes male/female; skip prefer-not-to-say.
    sex: onboarding.sex === "male" || onboarding.sex === "female" ? onboarding.sex : "",
    currentSplit: onboarding.training_split ?? "",
    currentSplits:
      onboarding.training_splits?.length
        ? [...onboarding.training_splits]
        : onboarding.training_split
          ? [onboarding.training_split]
          : [],
    customSplitNotes: onboarding.custom_split_notes?.trim() || "",
    // Prefill the *factual* current split above, but never auto-answer the
    // keep/change *preference* — the client must affirmatively choose it (B37),
    // otherwise we silently preserve a split they never opted into.
    keepCurrentSplit: "",
    splitChangePreference: "",
  };
}

export function mergeIntakeFormPrefill<T extends IntakeFormPrefill>(
  base: T,
  ...sources: Array<Partial<IntakeFormPrefill> | null | undefined>
): T {
  const result = { ...base };
  const assignable = result as Record<string, unknown>;
  for (const source of sources) {
    if (!source) {
      continue;
    }
    (Object.keys(source) as Array<keyof IntakeFormPrefill>).forEach((key) => {
      const value = source[key];
      const current = result[key];
      if (Array.isArray(value)) {
        if (value.length > 0 && (!Array.isArray(current) || current.length === 0)) {
          assignable[key] = Array.isArray(value[0]) || typeof value[0] === "object"
            ? value.map((row) => (typeof row === "object" && row ? { ...row } : row))
            : [...value];
        }
        return;
      }
      if (value && typeof value === "object") {
        const currentKeys =
          current && typeof current === "object" ? Object.keys(current as object) : [];
        if (Object.keys(value).length > 0 && currentKeys.length === 0) {
          assignable[key] = { ...(value as Record<string, unknown>) };
        }
        return;
      }
      if (typeof value === "string" && value.trim() && (!String(current).trim())) {
        assignable[key] = value;
      }
    });
  }
  return result;
}

export function getFirstIncompleteIntakeStep(form: IntakeFormPrefill): number {
  if (!form.primaryGoal || !intakeText(form.goalDetail) || !form.goalTimeframe) {
    return 0;
  }
  if (!form.experienceLevel) {
    return 1;
  }
  if (form.trainingDays.length === 0 || !form.sessionLength) {
    return 2;
  }
  if (!form.splitChangePreference && !form.keepCurrentSplit) {
    return 2;
  }
  if (
    form.splitChangePreference &&
    form.splitChangePreference !== "no_current_split" &&
    form.currentSplits.length === 0
  ) {
    return 2;
  }
  if (form.currentSplits.includes("custom") && !intakeText(form.customSplitNotes)) {
    return 2;
  }
  if (form.equipment.length === 0) {
    return 3;
  }
  return 4;
}

export function isIntakeStepComplete(form: IntakeFormPrefill, step: number): boolean {
  return getFirstIncompleteIntakeStep(form) > step;
}
