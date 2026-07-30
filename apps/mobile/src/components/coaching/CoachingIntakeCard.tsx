import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { FitFoModal, useScreenInsets } from "../../lib/appInsets";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";

import { Text } from "../LocalizedText";
import type { CoachingIntakeSubmission, UserOnboarding } from "../../types";
import { resolveCommunityAvatarSource } from "../../lib/communityFacepile";
import { resolveCreatorAvatarOrNull, resolveDuoAvatarUrls } from "../../lib/creatorWorkouts";
import { F } from "../../lib/fonts";
import {
  EMPTY_INTAKE_PREFILL,
  dedupeExerciseList,
  intakeText,
  isUsableClientName,
  mapSplitChangeToKeepCurrent,
  mergeIntakeFormPrefill,
  scoreToPainSeverityBucket,
  type IntakeFormPrefill,
  type RecentWorkingSetRow,
} from "../../lib/coachingIntakePrefill";
import { formatCoachCopyLabel } from "../../lib/coachingCommunityDisplay";
import { hapticLightTap } from "../../lib/haptics";
import { getStoredMeasurementUnit, storeMeasurementUnit } from "../../lib/measurementUnitStorage";
import {
  cmToInches,
  feetInchesToTotalInches,
  formatMetricNumber,
  inchesToCm,
  kgToLbs,
  lbsToKg,
  totalInchesToFeetInches,
  type MeasurementUnitSystem,
  weightUnitForSystem,
} from "../../lib/measurementUnits";
import { getTheme, type ThemeMode } from "../../theme";

function convertHeightForUnit(
  raw: string,
  from: MeasurementUnitSystem,
  to: MeasurementUnitSystem,
): string {
  if (from === to) return raw;
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return trimmed;
  if (from === "imperial" && to === "metric") {
    return formatMetricNumber(inchesToCm(n), 0);
  }
  return formatMetricNumber(cmToInches(n), 1);
}

function convertWeightForUnit(
  raw: string,
  from: MeasurementUnitSystem,
  to: MeasurementUnitSystem,
): string {
  if (from === to) return raw;
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return trimmed;
  if (from === "imperial" && to === "metric") {
    return formatMetricNumber(lbsToKg(n), 1);
  }
  return formatMetricNumber(kgToLbs(n), 1);
}

/** Prefill / API body stats are always inches + lb. */
function toCanonicalBodyStats(
  height: string,
  weight: string,
  unit: MeasurementUnitSystem,
): { height_inches?: string; weight_lbs?: string } {
  const hRaw = height.trim();
  const wRaw = weight.trim();
  const h = Number(hRaw);
  const w = Number(wRaw);
  const validH = hRaw && Number.isFinite(h) && h > 0;
  const validW = wRaw && Number.isFinite(w) && w > 0;
  if (unit === "metric") {
    return {
      height_inches: validH ? formatMetricNumber(cmToInches(h), 2) : undefined,
      weight_lbs: validW ? formatMetricNumber(kgToLbs(w), 2) : undefined,
    };
  }
  return {
    height_inches: validH ? hRaw : undefined,
    weight_lbs: validW ? wRaw : undefined,
  };
}

function imperialHeightParts(heightInches: string): { feet: string; inches: string } {
  const trimmed = heightInches.trim();
  if (!trimmed) return { feet: "", inches: "" };
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return { feet: "", inches: "" };
  const { feet, inches } = totalInchesToFeetInches(n);
  return { feet: String(feet), inches: String(inches) };
}

function formatHeightReview(height: string, unit: MeasurementUnitSystem): string {
  const trimmed = height.trim();
  if (!trimmed) return "";
  if (unit === "metric") return `${trimmed} cm`;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) return `${trimmed} in`;
  const { feet, inches } = totalInchesToFeetInches(n);
  return `${feet}'${inches}"`;
}
import {
  ProgressPhotoSlots,
  allProgressPhotosFilled,
  angledPhotosList,
  hasFrontProgressPhoto,
  type AngledPickedPhoto,
  type ProgressPhotoAngle,
} from "./ProgressPhotoSlots";

type Choice = { label: string; value: string };

// "Limited time" is intentionally not a goal - session length already tells us
// that. Goals describe what the client is training FOR.
const GOALS: Choice[] = [
  { label: "Build muscle", value: "build_muscle" },
  { label: "Lose fat, keep muscle", value: "lose_fat_keep_muscle" },
  { label: "Build muscle & lose fat (recomp)", value: "recomp" },
  { label: "Get stronger", value: "get_stronger" },
  { label: "Strength + size", value: "strength_and_size" },
  { label: "Athletic performance", value: "athletic_performance" },
  { label: "Bring up a weak point", value: "weak_point" },
];

const PAIN_SEVERITY_SCORES: Choice[] = [
  { label: "1", value: "1" },
  { label: "2", value: "2" },
  { label: "3", value: "3" },
  { label: "4", value: "4" },
  { label: "5", value: "5" },
  { label: "6", value: "6" },
  { label: "7", value: "7" },
  { label: "8", value: "8" },
  { label: "9", value: "9" },
  { label: "10", value: "10" },
];

const PAIN_TRIGGERS: Choice[] = [
  { label: "Squatting / deep knee bend", value: "squatting_deep_knee_bend" },
  { label: "Lunging", value: "lunging" },
  { label: "Hip hinging", value: "hip_hinging" },
  { label: "Running or jumping", value: "running_or_jumping" },
  { label: "Horizontal pressing", value: "horizontal_pressing" },
  { label: "Overhead pressing", value: "overhead_pressing" },
  { label: "Pulling", value: "pulling" },
  { label: "Curls or extensions", value: "curls_or_extensions" },
  { label: "Other", value: "other" },
];

const PAIN_TREND: Choice[] = [
  { label: "Improving", value: "improving" },
  { label: "Stable", value: "stable" },
  { label: "Worsening", value: "worsening" },
];

const SPLIT_CHANGE_PREFERENCE: Choice[] = [
  { label: "I'm not following a split right now", value: "no_current_split" },
  { label: "Keep it exactly", value: "keep_exactly" },
  { label: "Keep the idea, improve the structure", value: "improve_structure" },
  { label: "Replace it completely", value: "replace_completely" },
];

const CONSECUTIVE_DAYS_OK: Choice[] = [
  { label: "Yes, back-to-back is fine", value: "yes" },
  { label: "No, prefer rest between", value: "no" },
];

const SHORT_DAY_MINUTES: Choice[] = [
  { label: "30 min", value: "30" },
  { label: "40 min", value: "40" },
  { label: "45 min", value: "45" },
  { label: "Full session", value: "" },
];

const TIMEFRAMES: Choice[] = [
  { label: "8–12 weeks", value: "8_12_weeks" },
  { label: "3–6 months", value: "3_6_months" },
  { label: "6+ months", value: "6_plus_months" },
  { label: "No deadline", value: "no_deadline" },
];

const EXPERIENCE: Choice[] = [
  { label: "New (0–3 months)", value: "zero_to_three_months" },
  { label: "Beginner (3–12 months)", value: "three_to_twelve_months" },
  { label: "Intermediate (1–3 years)", value: "one_to_three_years" },
  { label: "Advanced (3+ years)", value: "three_plus_years" },
  { label: "Returning after a break", value: "returning_after_layoff" },
];

const RECENT_CONSISTENCY: Choice[] = [
  { label: "0 / week", value: "zero_per_week" },
  { label: "1–2 / week", value: "one_to_two_per_week" },
  { label: "3–4 / week", value: "three_to_four_per_week" },
  { label: "5+ / week", value: "five_plus_per_week" },
  { label: "Restarting / inconsistent", value: "inconsistent_restart" },
];

const INTENSITY_COMFORT: Choice[] = [
  { label: "I don't know what failure feels like", value: "does_not_know_failure" },
  { label: "I can push with guidance", value: "can_push_with_guidance" },
  { label: "I train 1–2 reps from failure", value: "trains_one_to_two_rir" },
  { label: "I can train to failure safely", value: "can_train_to_failure_safely" },
];

const DAYS: Choice[] = [
  { label: "M", value: "mon" },
  { label: "T", value: "tue" },
  { label: "W", value: "wed" },
  { label: "T", value: "thu" },
  { label: "F", value: "fri" },
  { label: "S", value: "sat" },
  { label: "S", value: "sun" },
];

const DAY_NAMES: Record<string, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

const SESSION_LENGTH: Choice[] = [
  { label: "Under 45 min", value: "under_45" },
  { label: "45–60 min", value: "fortyfive_to_60" },
  { label: "60–75 min", value: "sixty_to_75" },
  { label: "75–90 min", value: "seventyfive_to_90" },
];

const TRAINING_SPLIT: Choice[] = [
  { label: "Push / Pull / Legs", value: "ppl" },
  { label: "Upper / Lower", value: "upper_lower" },
  { label: "Bro split", value: "bro_split" },
  { label: "Full body", value: "full_body" },
  { label: "5/3/1", value: "five_three_one" },
  { label: "Arnold split", value: "arnold_split" },
  { label: "Custom", value: "custom" },
];

const EQUIPMENT: Choice[] = [
  { label: "Full commercial gym", value: "full_commercial_gym" },
  { label: "Barbell", value: "barbell" },
  { label: "Dumbbells", value: "dumbbells" },
  { label: "Adjustable dumbbells", value: "adjustable_dumbbells" },
  { label: "Machines", value: "machines" },
  { label: "Cables", value: "cables" },
  { label: "Bench", value: "bench" },
  { label: "Pull-up bar", value: "pullup_bar" },
  { label: "Bands", value: "bands" },
  { label: "Bodyweight only", value: "bodyweight_only" },
];

const EXERCISES_TO_AVOID: Choice[] = [
  { label: "None", value: "none" },
  { label: "Barbell squat", value: "barbell_squat" },
  { label: "Deadlift / RDL", value: "deadlift_rdl" },
  { label: "Bench press", value: "bench_press" },
  { label: "Overhead press", value: "overhead_press" },
  { label: "Pull-ups", value: "pullups" },
  { label: "Lunges / split squats", value: "lunges_bulgarian_split_squats" },
  { label: "Leg press", value: "leg_press" },
  { label: "Hack squat", value: "hack_squat" },
  { label: "Dips", value: "dips" },
];

const SLEEP: Choice[] = [
  { label: "Under 5 hr", value: "under_5" },
  { label: "5–6 hr", value: "five_to_6" },
  { label: "6–7 hr", value: "six_to_7" },
  { label: "7–8 hr", value: "seven_to_8" },
  { label: "8+ hr", value: "eight_plus" },
];

const STRESS: Choice[] = [
  { label: "Low", value: "low" },
  { label: "Medium", value: "medium" },
  { label: "High", value: "high" },
];

const PAIN_FLAGS: Choice[] = [
  { label: "None", value: "none" },
  { label: "Shoulder", value: "shoulder" },
  { label: "Elbow", value: "elbow" },
  { label: "Wrist", value: "wrist" },
  { label: "Lower back", value: "lower_back" },
  { label: "Hip", value: "hip" },
  { label: "Knee", value: "knee" },
  { label: "Ankle", value: "ankle" },
  { label: "Neck", value: "neck" },
];

const WEAK_POINTS: Choice[] = [
  { label: "Chest", value: "chest" },
  { label: "Back", value: "back" },
  { label: "Shoulders", value: "shoulders" },
  { label: "Arms", value: "arms" },
  { label: "Glutes", value: "glutes" },
  { label: "Quads", value: "quads" },
  { label: "Hamstrings", value: "hamstrings" },
  { label: "Calves", value: "calves" },
  { label: "Core", value: "core" },
  { label: "Overall physique", value: "overall_physique" },
  { label: "Main-lift strength", value: "main_lift_strength" },
  { label: "Conditioning", value: "conditioning" },
];

const CARDIO_PREFERENCE: Choice[] = [
  { label: "10k steps as cardio", value: "ten_k_steps_only" },
  { label: "Incline treadmill after lifting", value: "incline_treadmill_after_lifting" },
  { label: "Zone 2 cardio", value: "zone_2_cardio" },
  { label: "Short conditioning finishers", value: "short_conditioning_finishers" },
  { label: "Running", value: "running" },
  { label: "Cycling", value: "cycling" },
  { label: "No cardio", value: "no_cardio" },
];

const SEX: Choice[] = [
  { label: "Male", value: "male" },
  { label: "Female", value: "female" },
];

// ── "The Fuel" - nutrition intake ───────────────────────────────────────────
const ALLERGIES: Choice[] = [
  { label: "Peanuts", value: "peanuts" },
  { label: "Tree nuts", value: "tree_nuts" },
  { label: "Dairy", value: "dairy" },
  { label: "Eggs", value: "eggs" },
  { label: "Shellfish", value: "shellfish" },
  { label: "Fish", value: "fish" },
  { label: "Gluten / wheat", value: "gluten" },
  { label: "Soy", value: "soy" },
  { label: "Sesame", value: "sesame" },
];

const DIETS: Choice[] = [
  { label: "Vegetarian", value: "vegetarian" },
  { label: "Vegan", value: "vegan" },
  { label: "Pescatarian", value: "pescatarian" },
  { label: "Halal", value: "halal" },
  { label: "Kosher", value: "kosher" },
  { label: "Low-carb / keto", value: "low_carb_keto" },
  { label: "Intermittent fasting", value: "intermittent_fasting" },
];

const MEDICAL: Choice[] = [
  { label: "Diabetes / blood sugar", value: "diabetes" },
  { label: "High blood pressure", value: "blood_pressure" },
  { label: "High cholesterol", value: "cholesterol" },
  { label: "Thyroid condition", value: "thyroid" },
  { label: "IBS / digestive issues", value: "ibs_digestive" },
  { label: "PCOS / hormonal", value: "pcos_hormonal" },
  { label: "Pregnant / postpartum", value: "pregnancy_postpartum" },
];

const SUPPS: Choice[] = [
  { label: "Protein powder", value: "protein_powder" },
  { label: "Creatine", value: "creatine" },
  { label: "Pre-workout", value: "pre_workout" },
  { label: "Multivitamin", value: "multivitamin" },
  { label: "Fish oil", value: "fish_oil" },
  { label: "Vitamin D", value: "vitamin_d" },
  { label: "Magnesium", value: "magnesium" },
];

// Level-dot counts (0–4) shown on option rows to visualize a scale.
const DOTS: Record<string, Record<string, number>> = {
  experienceLevel: {
    zero_to_three_months: 1,
    three_to_twelve_months: 2,
    one_to_three_years: 3,
    three_plus_years: 4,
  },
  recentConsistency: {
    zero_per_week: 0,
    one_to_two_per_week: 1,
    three_to_four_per_week: 3,
    five_plus_per_week: 4,
  },
  intensityComfort: {
    does_not_know_failure: 1,
    can_push_with_guidance: 2,
    trains_one_to_two_rir: 3,
    can_train_to_failure_safely: 4,
  },
};

// Small uppercase meta labels on the right of an option row.
const METAS: Record<string, Record<string, string>> = {
  goalTimeframe: {
    "8_12_weeks": "The sprint",
    "3_6_months": "The push",
    "6_plus_months": "The long game",
    no_deadline: "No pressure",
  },
  experienceLevel: { returning_after_layoff: "Welcome back" },
  recentConsistency: { inconsistent_restart: "Reset" },
  cardioPreference: {
    ten_k_steps_only: "Low key",
    incline_treadmill_after_lifting: "Post-lift",
    zone_2_cardio: "Engine work",
    short_conditioning_finishers: "Quick burn",
    no_cardio: "Lifting only",
  },
};

const BARS: Record<string, Record<string, number>> = {
  sessionLength: { under_45: 35, fortyfive_to_60: 55, sixty_to_75: 75, seventyfive_to_90: 90 },
};

const DAYS_NOTE = [
  "Tap at least 2 days to build around",
  "One is a start. Add another",
  "Two hard full-body days",
  "The consistency sweet spot",
  "Ideal for most goals",
  "Serious volume",
  "Big commitment. Recovery matters",
  "Every day. Recovery gets programmed in",
];

type ScreenKind =
  | "welcome"
  | "choice"
  | "multi"
  | "days"
  | "text"
  | "stats"
  | "pain"
  | "painDetails"
  | "scheduleConstraints"
  | "chips"
  | "recentSets"
  | "duo"
  | "photos"
  | "section"
  | "review"
  | "done";

type Screen = {
  id: string;
  kind: ScreenKind;
  field?: keyof IntakeFormPrefill;
  title?: string;
  sub?: string;
  choices?: Choice[];
  optional?: boolean;
  big?: boolean;
  multiSelect?: boolean;
  max?: number;
  placeholder?: string;
  prompts?: string[];
  /** Single-line text field (e.g. name) instead of the multiline brief box. */
  singleLine?: boolean;
  hero?: { value: string; title: string; sub: string };
  heroAlt?: string;
  custom?: keyof IntakeFormPrefill;
  customPlaceholder?: string;
  when?: (form: IntakeFormPrefill) => boolean;
  // section dividers
  secNum?: string;
  secEyebrow?: string;
  secTitle?: string;
  secSub?: string;
};

function buildScreens(coachFirst: string): Screen[] {
  const eqNoGym = EQUIPMENT.filter((c) => c.value !== "full_commercial_gym");
  const avoidNoNone = EXERCISES_TO_AVOID.filter((c) => c.value !== "none");
  const painNoNone = PAIN_FLAGS.filter((c) => c.value !== "none");
  return [
    { id: "welcome", kind: "welcome" },
    {
      id: "preferredName",
      kind: "text",
      field: "preferredName",
      singleLine: true,
      title: "What is your name?",
      sub: `${coachFirst} will see this on your profile and plan notifications.`,
      placeholder: "Your first and last name",
    },
    {
      id: "goal",
      kind: "choice",
      field: "primaryGoal",
      big: true,
      multiSelect: true,
      title: "What are you training for?",
      sub: "Pick up to two. The first is your main goal.",
      choices: GOALS,
    },
    {
      id: "goalDetail",
      kind: "text",
      field: "goalDetail",
      title: "What does success look like?",
      sub: "Numbers, dates, how you want to look or perform.",
      placeholder: "e.g. bench 225 lb, lose 20 lb by summer, fill out my shirts.",
      prompts: ["Bench 225 lb", "Lose 20 lb", "Visible abs", "Fill out my shirts", "Feel athletic again"],
    },
    { id: "goalTimeframe", kind: "choice", field: "goalTimeframe", title: "When do you want it by?", choices: TIMEFRAMES },
    {
      id: "experienceLevel",
      kind: "choice",
      field: "experienceLevel",
      title: "How long have you been lifting?",
      choices: EXPERIENCE,
    },
    {
      id: "recentConsistency",
      kind: "choice",
      field: "recentConsistency",
      optional: true,
      title: "How often have you trained lately?",
      sub: "Anywhere counts. Be honest, it only helps.",
      choices: RECENT_CONSISTENCY,
    },
    {
      id: "intensityComfort",
      kind: "choice",
      field: "intensityComfort",
      optional: true,
      title: "How hard can you push a set?",
      choices: INTENSITY_COMFORT,
    },
    { id: "trainingDays", kind: "days", title: "Which days are yours?", sub: "Tap the days you can reliably train." },
    {
      id: "scheduleConstraints",
      kind: "scheduleConstraints",
      optional: true,
      title: "Any schedule constraints?",
      sub: "Optional. Skip if every day looks the same.",
    },
    { id: "sessionLength", kind: "choice", field: "sessionLength", title: "How long is a typical session?", choices: SESSION_LENGTH },
    {
      id: "splitChangePreference",
      kind: "choice",
      field: "splitChangePreference",
      big: true,
      title: "Are you currently following a split?",
      choices: SPLIT_CHANGE_PREFERENCE,
    },
    {
      id: "currentSplit",
      kind: "multi",
      field: "currentSplits",
      title: "What split are you on?",
      sub: "Pick all that apply, e.g. Arnold + Upper/Lower",
      choices: TRAINING_SPLIT,
      max: 3,
      custom: "customSplitNotes",
      customPlaceholder: "Describe it, e.g. Mon chest, Tue back, Wed legs…",
      when: (f) => Boolean(f.splitChangePreference && f.splitChangePreference !== "no_current_split"),
    },
    {
      id: "equipment",
      kind: "multi",
      field: "equipment",
      title: "Where are you training?",
      choices: eqNoGym,
      hero: {
        value: "full_commercial_gym",
        title: "Full commercial gym",
        sub: "Racks, machines, cables, the lot. Most lifters pick this.",
      },
      heroAlt: "or build your own setup",
    },
    {
      id: "preferredExercises",
      kind: "chips",
      field: "preferredExercises",
      optional: true,
      title: "Exercises you like?",
      sub: "Optional. We'll try to include these when they fit.",
      placeholder: "e.g. Incline dumbbell press",
    },
    {
      id: "dislikedExercises",
      kind: "chips",
      field: "dislikedExercises",
      optional: true,
      title: "Exercises you dislike?",
      sub: "Optional. We'll avoid these when a good substitute exists.",
      placeholder: "e.g. Barbell upright row",
    },
    {
      id: "exercisesToAvoid",
      kind: "multi",
      field: "exercisesToAvoid",
      optional: true,
      title: "Exercises that must never be included?",
      sub: "Hard exclusions. We'll program a substitute in the same pattern.",
      choices: avoidNoNone,
      hero: { value: "none", title: "Nothing. Program anything", sub: "Full menu. Your coach picks what fits your goal." },
      heroAlt: "or flag specific lifts",
    },
    {
      id: "pain",
      kind: "pain",
      title: "Anything hurt right now?",
      choices: painNoNone,
      hero: { value: "none", title: "Nothing hurts", sub: "Feeling good. No joints to work around." },
      heroAlt: "or tap what's bothering you",
    },
    {
      id: "painDetails",
      kind: "painDetails",
      optional: true,
      title: "Tell us more about the pain",
      sub: "Triggers, severity, and trend for each area. No diagnosis, just programming context.",
      when: (f) => f.painFlags.some((p) => p && p !== "none"),
    },
    { id: "recovery", kind: "duo", title: "How's recovery treating you?" },
    { id: "stats", kind: "stats", optional: true, title: "A few numbers", sub: "Helps calibrate your loads and your diet from day one." },
    {
      id: "weakPoints",
      kind: "multi",
      field: "weakPoints",
      optional: true,
      max: 3,
      title: "Weak points to bring up?",
      sub: "Pick up to 3. They get extra sets.",
      choices: WEAK_POINTS,
    },
    {
      id: "recentWorkingSets",
      kind: "recentSets",
      optional: true,
      title: "Recent working sets?",
      sub: "Optional. Up to five lifts you've been hitting lately (2 working sets).",
    },
    { id: "cardioPreference", kind: "choice", field: "cardioPreference", title: "How should cardio be handled?", choices: CARDIO_PREFERENCE },
    {
      id: "fuel",
      kind: "section",
      secNum: "02",
      secEyebrow: "PART TWO: THE FUEL",
      secTitle: "Training's set. Now what's on your plate.",
      secSub: "Five quick ones so your nutrition targets fit your body, not the average person's.",
    },
    {
      id: "allergies",
      kind: "multi",
      field: "allergies",
      title: "Any food allergies?",
      choices: ALLERGIES,
      hero: { value: "none", title: "No allergies", sub: "Nothing on the menu is off-limits for safety." },
      heroAlt: "or tap what applies",
      custom: "allergyNotes",
      customPlaceholder: "Name it, e.g. kiwi, mustard",
    },
    {
      id: "dietaryRestrictions",
      kind: "multi",
      field: "dietaryRestrictions",
      title: "Any dietary restrictions?",
      choices: DIETS,
      hero: { value: "none", title: "I eat everything", sub: "No rules. Your coach has the full menu to work with." },
      heroAlt: "or tap how you eat",
      custom: "dietNotes",
      customPlaceholder: "Name it, e.g. no pork, dairy-light",
    },
    {
      id: "foodsAvoid",
      kind: "text",
      field: "foodsAvoid",
      optional: true,
      title: "Foods you can't or won't eat?",
      sub: "Beyond allergies. Anything your meal plan should never include.",
      placeholder: "e.g. mushrooms, seafood, anything spicy.",
      prompts: ["Mushrooms", "Seafood", "Spicy food", "Red meat", "Cilantro"],
    },
    {
      id: "medicalConditions",
      kind: "multi",
      field: "medicalConditions",
      title: "Any health conditions that affect nutrition?",
      sub: "Only your coach sees this. It shapes what's safe to program.",
      choices: MEDICAL,
      hero: { value: "none", title: "Nothing to flag", sub: "No conditions your coach needs to plan around." },
      heroAlt: "or tap what applies",
      custom: "medicalNotes",
      customPlaceholder: "Name it, anything else health-related",
    },
    {
      id: "supplements",
      kind: "multi",
      field: "supplements",
      title: "What's in the supplement cabinet?",
      choices: SUPPS,
      hero: { value: "none", title: "Nothing right now", sub: "All food. Your coach will say if anything's worth adding." },
      heroAlt: "or tap what you take",
      custom: "supplementNotes",
      customPlaceholder: "Name it, e.g. ashwagandha, ZMA",
    },
    {
      id: "home",
      kind: "section",
      secNum: "03",
      secEyebrow: "HOME STRETCH",
      secTitle: "Almost done. Notes, then starting-point photos.",
      secSub: `Anything the questions missed, then a front photo so ${coachFirst} can see where you're starting.`,
    },
    {
      id: "extraNotes",
      kind: "text",
      field: "extraNotes",
      optional: true,
      title: `Anything else ${coachFirst} should know?`,
      placeholder: "Schedule constraints, preferences, past plans.",
      prompts: ["I travel for work", "Some weeks get busy", "Prefer free weights", "Old injury history", "Early morning sessions"],
    },
    {
      id: "photos",
      kind: "photos",
      title: "Starting-point photos",
      sub: "Front is required. Side and back help your coach too. If you don't feel comfortable, blur or cover your face.",
    },
    { id: "review", kind: "review", title: "Look right?", sub: "Tap any answer to change it." },
    { id: "done", kind: "done" },
  ];
}

function labelFor(choices: Choice[], value: string): string {
  return choices.find((choice) => choice.value === value)?.label ?? value;
}

function timeframeToProgramCommitment(timeframe: string): string | undefined {
  switch (timeframe) {
    case "8_12_weeks":
      return "twelve_weeks";
    case "3_6_months":
    case "6_plus_months":
    case "no_deadline":
      return "ongoing_coaching";
    default:
      return undefined;
  }
}

const SESSION_TO_MINUTES: Record<string, number> = {
  under_45: 30,
  fortyfive_to_60: 55,
  sixty_to_75: 70,
  seventyfive_to_90: 85,
};

function minutesToSessionLength(minutes: number | null | undefined): string {
  if (minutes == null) return "";
  const match = Object.entries(SESSION_TO_MINUTES).find(([, value]) => value === minutes);
  if (match) return match[0];
  if (minutes <= 45) return "under_45";
  if (minutes <= 60) return "fortyfive_to_60";
  if (minutes <= 75) return "sixty_to_75";
  return "seventyfive_to_90";
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ── Load a saved submission back into the focus-flow form ───────────────────
function mapSubmissionToForm(submission: CoachingIntakeSubmission): IntakeFormPrefill {
  const extra = submission.extra ?? {};
  const recovery =
    extra.recovery && typeof extra.recovery === "object"
      ? (extra.recovery as { sleep?: string; stress?: string; soreness?: string })
      : {};
  const bodyData =
    extra.body_data && typeof extra.body_data === "object"
      ? (extra.body_data as { height_inches?: string; weight_lbs?: string; age?: string; sex?: string })
      : {};
  const painFlags = Array.isArray(extra.pain_flags) ? extra.pain_flags.map(String) : [];
  const painSeverity =
    extra.pain_severity && typeof extra.pain_severity === "object"
      ? Object.fromEntries(
          Object.entries(extra.pain_severity as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
        )
      : {};
  const painSeverityScore =
    extra.pain_severity_score && typeof extra.pain_severity_score === "object"
      ? Object.fromEntries(
          Object.entries(extra.pain_severity_score as Record<string, unknown>).map(([k, v]) => [
            k,
            String(v),
          ]),
        )
      : {};
  const painTriggers: Record<string, string[]> = {};
  if (extra.pain_triggers && typeof extra.pain_triggers === "object") {
    for (const [k, v] of Object.entries(extra.pain_triggers as Record<string, unknown>)) {
      if (Array.isArray(v)) painTriggers[k] = v.map(String);
    }
  }
  const painTrend =
    extra.pain_trend && typeof extra.pain_trend === "object"
      ? Object.fromEntries(
          Object.entries(extra.pain_trend as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
        )
      : {};
  const dayTimeLimits =
    extra.day_time_limits && typeof extra.day_time_limits === "object"
      ? Object.fromEntries(
          Object.entries(extra.day_time_limits as Record<string, unknown>).map(([k, v]) => [
            k,
            String(v),
          ]),
        )
      : {};
  const preferredFromExtra =
    typeof extra.preferred_name === "string" ? extra.preferred_name : "";
  const preferredName = isUsableClientName(submission.preferred_name)
    ? String(submission.preferred_name).trim()
    : isUsableClientName(preferredFromExtra)
      ? preferredFromExtra.trim()
      : "";
  const recentWorkingSets: RecentWorkingSetRow[] = [];
  if (Array.isArray(extra.recent_working_sets)) {
    for (const row of extra.recent_working_sets) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      const reps = Array.isArray(r.set_reps) ? r.set_reps : [];
      recentWorkingSets.push({
        exercise_id: r.exercise_id ? String(r.exercise_id) : undefined,
        exercise_name: String(r.exercise_name ?? ""),
        weight: r.weight != null ? String(r.weight) : "",
        unit: r.unit === "kg" ? "kg" : "lb",
        set1_reps: reps[0] != null ? String(reps[0]) : "",
        set2_reps: reps[1] != null ? String(reps[1]) : "",
      });
    }
  }
  const splitChange =
    String(extra.split_change_preference ?? "") ||
    (String(extra.keep_current_split ?? "") === "yes"
      ? "keep_exactly"
      : String(extra.keep_current_split ?? "") === "no"
        ? "replace_completely"
        : "");
  const consecutiveRaw = extra.consecutive_days_ok;
  const consecutiveDaysOk =
    consecutiveRaw === true || consecutiveRaw === "yes" || consecutiveRaw === "true"
      ? "yes"
      : consecutiveRaw === false || consecutiveRaw === "no" || consecutiveRaw === "false"
        ? "no"
        : "";
  const asList = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
  return {
    preferredName,
    primaryGoal: submission.primary_goal ?? "",
    secondaryGoal: String(extra.secondary_goal ?? ""),
    goalDetail: submission.goal_detail ?? "",
    goalTimeframe: submission.goal_timeframe ?? "",
    programCommitment: String(extra.program_commitment ?? ""),
    experienceLevel: submission.experience_level ?? "",
    recentConsistency: String(extra.recent_consistency ?? ""),
    intensityComfort: String(extra.intensity_comfort ?? ""),
    trainingDays: submission.training_days ?? [],
    daysPerWeek: String(extra.days_per_week ?? ""),
    sessionLength:
      String(extra.session_length ?? "") || minutesToSessionLength(submission.time_per_session),
    currentSplit: String(extra.current_split ?? ""),
    currentSplits: Array.isArray(extra.current_splits)
      ? extra.current_splits.map(String).filter(Boolean)
      : extra.current_split
        ? [String(extra.current_split)]
        : [],
    keepCurrentSplit: String(extra.keep_current_split ?? ""),
    splitChangePreference: splitChange,
    customSplitNotes: String(extra.custom_split_notes ?? ""),
    consecutiveDaysOk,
    dayTimeLimits,
    mostReliableDays: asList(extra.most_reliable_days),
    equipment: submission.equipment ?? [],
    preferredExercises: asList(extra.preferred_exercises),
    dislikedExercises: asList(extra.disliked_exercises),
    exercisesToAvoid: asList(extra.avoid_exercises),
    height: String(bodyData.height_inches ?? ""),
    currentWeight: String(bodyData.weight_lbs ?? ""),
    age: String(bodyData.age ?? ""),
    sleep: String(recovery.sleep ?? ""),
    stress: String(recovery.stress ?? ""),
    soreness: String(recovery.soreness ?? ""),
    painFlags,
    painSeverity,
    painSeverityScore,
    painTriggers,
    painTrend,
    painNotes: String(extra.pain_notes ?? submission.injuries ?? ""),
    weakPoints: asList(extra.weak_points),
    cardioPreference: String(extra.cardio_preference ?? ""),
    currentSteps: String(extra.current_steps ?? ""),
    nutritionSupport: submission.nutrition_support ?? "",
    nutritionPhase: String(extra.nutrition_phase ?? ""),
    trackingWillingness: asList(extra.tracking_willingness),
    foodRestrictions: submission.food_restrictions ?? "",
    extraNotes: submission.extra_notes ?? "",
    sex: String(bodyData.sex ?? ""),
    allergies: asList(extra.allergies),
    allergyNotes: String(extra.allergy_notes ?? ""),
    dietaryRestrictions: asList(extra.dietary_restrictions),
    dietNotes: String(extra.diet_notes ?? ""),
    foodsAvoid: String(extra.foods_avoid ?? ""),
    medicalConditions: asList(extra.medical_conditions),
    medicalNotes: String(extra.medical_notes ?? ""),
    supplements: asList(extra.supplements),
    supplementNotes: String(extra.supplement_notes ?? ""),
    recentWorkingSets,
  };
}

// ── Animation helpers ───────────────────────────────────────────────────────
function RiseIn({ resetKey, children }: { resetKey: string; children: React.ReactNode }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    t.setValue(0);
    Animated.timing(t, {
      toValue: 1,
      duration: 440,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [resetKey, t]);
  return (
    <Animated.View
      style={{
        opacity: t,
        transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }],
      }}
    >
      {children}
    </Animated.View>
  );
}

function PulseRing({ color, delay, size }: { color: string; delay: number; size: number }) {
  const p = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(p, {
        toValue: 1,
        duration: 2400,
        delay,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [delay, p]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1,
        borderColor: color,
        opacity: p.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0] }),
        transform: [{ scale: p.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1.9] }) }],
      }}
    />
  );
}

function WelcomeCoachFaces({
  coachName,
  coachPhotoUrl,
  coachHandle,
  coachId,
  isDuo,
  styles,
  theme,
}: {
  coachName: string;
  coachPhotoUrl?: string | null;
  coachHandle?: string | null;
  coachId?: string | null;
  isDuo: boolean;
  styles: ReturnType<typeof createStyles>;
  theme: ReturnType<typeof getTheme>;
}) {
  const duoUrls = isDuo
    ? resolveDuoAvatarUrls({
        apiUrls: null,
        communityName: coachName,
        avatarUrl: coachPhotoUrl ?? null,
        handle: coachHandle ?? null,
      })
    : null;

  if (duoUrls && duoUrls.length >= 2) {
    return (
      <View style={styles.coachDuoWrap}>
        {duoUrls.slice(0, 2).map((url, index) => {
          const source = resolveCommunityAvatarSource(url);
          return (
            <View
              key={url}
              style={[
                styles.coachDuoAvatar,
                index === 0 ? styles.coachDuoAvatarLead : styles.coachDuoAvatarTrail,
              ]}
            >
              <Image
                source={source}
                style={styles.coachDuoImage}
                contentFit="cover"
                transition={0}
              />
            </View>
          );
        })}
        <View style={styles.coachBadge} pointerEvents="none">
          <Ionicons color={theme.colors.background} name="checkmark" size={12} />
        </View>
      </View>
    );
  }

  const avatarSource = resolveCreatorAvatarOrNull({
    handle: coachHandle,
    id: coachId,
    avatarUrl: coachPhotoUrl,
    preferRemote: true,
  });

  return (
    <View style={styles.coachAvatarWrap}>
      <View style={styles.coachAvatar}>
        {avatarSource ? (
          <Image
            source={avatarSource}
            style={styles.coachAvatarImage}
            contentFit="cover"
            transition={0}
          />
        ) : (
          <Ionicons color={theme.colors.background} name="person" size={40} />
        )}
      </View>
      <View style={styles.coachBadge} pointerEvents="none">
        <Ionicons color={theme.colors.background} name="checkmark" size={12} />
      </View>
    </View>
  );
}

interface CoachingIntakeCardProps {
  clientId?: string | null;
  coachName: string;
  coachPhotoUrl?: string | null;
  coachHandle?: string | null;
  coachId?: string | null;
  completed: boolean;
  onSubmit: (submission: CoachingIntakeSubmission) => Promise<void>;
  onLoadIntake?: () => Promise<CoachingIntakeSubmission | null>;
  onCompleted?: () => void;
  blocking?: boolean;
  forceOpen?: boolean;
  onboardingPrefill?: UserOnboarding | null;
  themeMode?: ThemeMode;
  /** When set, copy targets clients updating an existing plan rather than first-time intake. */
  variant?: "default" | "plan-update";
  /**
   * How the completed trigger renders.
   * - card: full “Change direction?” / brief-received card (default)
   * - link: text-only control for empty states (keeps the modal flow)
   */
  appearance?: "card" | "link";
  /** Welcome screen only - leave intake and open the Workouts hub. */
  onGoToHub?: () => void;
}

type IntakeForm = IntakeFormPrefill;

const EMPTY_FORM: IntakeForm = EMPTY_INTAKE_PREFILL;

export function CoachingIntakeCard({
  clientId = null,
  coachName,
  coachPhotoUrl = null,
  coachHandle = null,
  coachId = null,
  completed,
  onSubmit,
  onLoadIntake,
  onCompleted,
  blocking = false,
  forceOpen = false,
  onboardingPrefill: _onboardingPrefill = null,
  themeMode = "dark",
  variant = "default",
  appearance = "card",
  onGoToHub,
}: CoachingIntakeCardProps) {
  const theme = getTheme(themeMode);
  const styles = useMemo(() => createStyles(theme), [theme]);
  const insets = useScreenInsets();
  const { height: windowHeight } = useWindowDimensions();
  const coachCopy = formatCoachCopyLabel({ coachName });
  const coachFirst = coachCopy.label;
  const allScreens = useMemo(() => buildScreens(coachFirst), [coachFirst]);

  const [isOpen, setIsOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const [form, setForm] = useState<IntakeForm>(EMPTY_FORM);
  const [chipDraft, setChipDraft] = useState("");
  const [photos, setPhotos] = useState<
    Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null>>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoadingIntake, setIsLoadingIntake] = useState(false);
  /** Height/weight form fields follow this unit; submit always converts to in/lb. */
  const [statsUnit, setStatsUnit] = useState<MeasurementUnitSystem>("imperial");
  /** Imperial-only UI drafts - form.height stays total inches for submit. */
  const [heightFeetDraft, setHeightFeetDraft] = useState("");
  const [heightInchesDraft, setHeightInchesDraft] = useState("");
  const didForcePrefillRef = useRef(false);
  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const screens = useMemo(
    () => allScreens.filter((s) => !s.when || s.when(form)),
    // Visibility only depends on pain + split preference, not every form keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allScreens, form.painFlags, form.splitChangePreference],
  );
  const reviewIdx = screens.findIndex((s) => s.kind === "review");
  const doneIdx = screens.findIndex((s) => s.kind === "done");
  const questionIndexes = screens
    .map((s, n) => n)
    .filter((n) => !["welcome", "section", "review", "done"].includes(screens[n].kind));
  const questionTotal = questionIndexes.length;

  useEffect(() => {
    if (idx > screens.length - 1) {
      setIdx(Math.max(0, screens.length - 1));
    }
  }, [idx, screens.length]);

  const clearAutoAdvance = () => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  };
  useEffect(() => () => clearAutoAdvance(), []);

  const setField = (
    key: keyof IntakeForm,
    value:
      | string
      | string[]
      | Record<string, string>
      | Record<string, string[]>
      | RecentWorkingSetRow[],
  ) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value } as IntakeForm;
      if (key === "splitChangePreference" && typeof value === "string") {
        next.keepCurrentSplit = mapSplitChangeToKeepCurrent(value);
        if (value === "no_current_split") {
          next.currentSplits = [];
          next.currentSplit = "";
        }
      }
      return next;
    });
    setError(null);
  };

  const go = (delta: number) => {
    clearAutoAdvance();
    setError(null);
    setIdx((prev) => Math.max(0, Math.min(screens.length - 1, prev + delta)));
  };
  const jumpTo = (id: string) => {
    const i = screens.findIndex((s) => s.id === id);
    if (i >= 0) {
      clearAutoAdvance();
      setError(null);
      setIdx(i);
    }
  };
  const scheduleAdvance = () => {
    clearAutoAdvance();
    autoAdvanceTimerRef.current = setTimeout(() => go(1), 280);
  };

  const hydrateForm = async (options: { loadSaved: boolean }) => {
    // First-time intake always starts empty. Only "Update brief" loads saved
    // answers — no hardcoded defaults and no onboarding prefill.
    let next: IntakeForm = { ...EMPTY_FORM };
    setPhotos({});
    if (options.loadSaved && onLoadIntake) {
      setIsLoadingIntake(true);
      try {
        const saved = await onLoadIntake();
        if (saved) {
          next = mergeIntakeFormPrefill(next, mapSubmissionToForm(saved));
          const savedPhotos = saved.photos ?? [];
          if (savedPhotos.length) {
            const mapped: Partial<Record<ProgressPhotoAngle, AngledPickedPhoto | null>> = {};
            for (const photo of savedPhotos) {
              if (!photo.angle || !photo.url) continue;
              mapped[photo.angle] = {
                angle: photo.angle,
                uri: photo.url,
                remote: true,
              };
            }
            setPhotos(mapped);
          }
        }
      } catch {
        // Leave the form empty when saved intake cannot be loaded.
      } finally {
        setIsLoadingIntake(false);
      }
    }
    // Saved body stats are inches + lb; show metric if that's the app preference.
    const preferred = (await getStoredMeasurementUnit()) ?? "imperial";
    if (preferred === "metric") {
      next = {
        ...next,
        height: convertHeightForUnit(next.height, "imperial", "metric"),
        currentWeight: convertWeightForUnit(next.currentWeight, "imperial", "metric"),
      };
    }
    setStatsUnit(preferred);
    setForm({ ...EMPTY_FORM, ...next });
  };

  const switchStatsUnit = (next: MeasurementUnitSystem) => {
    if (next === statsUnit) return;
    hapticLightTap();
    setForm((prev) => ({
      ...prev,
      height: convertHeightForUnit(prev.height, statsUnit, next),
      currentWeight: convertWeightForUnit(prev.currentWeight, statsUnit, next),
    }));
    setStatsUnit(next);
    void storeMeasurementUnit(next);
  };

  // Keep ft/in drafts in sync with form.height when it changes externally
  // (prefill / unit toggle). Don't clobber mid-typing when drafts already match.
  useEffect(() => {
    if (statsUnit !== "imperial") return;
    const feet = Number.parseInt(heightFeetDraft || "0", 10) || 0;
    const inches = Number.parseInt(heightInchesDraft || "0", 10) || 0;
    const draftTotal =
      !heightFeetDraft.trim() && !heightInchesDraft.trim()
        ? ""
        : String(feetInchesToTotalInches(feet, inches));
    if (draftTotal === form.height.trim()) return;
    const parts = imperialHeightParts(form.height);
    setHeightFeetDraft(parts.feet);
    setHeightInchesDraft(parts.inches);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to external height/unit
  }, [form.height, statsUnit]);

  useEffect(() => {
    if (!forceOpen || completed || didForcePrefillRef.current) {
      return;
    }
    didForcePrefillRef.current = true;
    setIsOpen(true);
    setIdx(0);
    void hydrateForm({ loadSaved: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completed, forceOpen]);

  const openIntake = async (loadSaved = false) => {
    setError(null);
    await hydrateForm({ loadSaved });
    // Re-opening an already-submitted brief drops the client on the review
    // screen so they can jump straight to whatever they want to change.
    setIdx(loadSaved && completed ? reviewIdx : 0);
    setIsOpen(true);
  };
  const close = () => {
    clearAutoAdvance();
    setIsOpen(false);
    setError(null);
  };

  // ── Goal (multi-select over primary + secondary) ──────────────────────────
  const goalValues = [form.primaryGoal, form.secondaryGoal].filter(Boolean);
  const toggleGoal = (value: string) => {
    const has = goalValues.includes(value);
    let next: string[];
    if (has) {
      next = goalValues.filter((v) => v !== value);
    } else if (goalValues.length >= 2) {
      return;
    } else {
      next = [...goalValues, value];
    }
    setForm((prev) => ({ ...prev, primaryGoal: next[0] ?? "", secondaryGoal: next[1] ?? "" }));
    setError(null);
  };

  // ── Multi-select helpers (with optional exclusive "hero" value) ───────────
  const toggleHero = (key: keyof IntakeForm, heroValue: string): boolean => {
    const arr = (form[key] as string[]) || [];
    const has = arr.includes(heroValue);
    setField(key, has ? [] : [heroValue]);
    return !has;
  };
  const togglePill = (key: keyof IntakeForm, value: string, heroValue: string | null, max?: number) => {
    const arr = ((form[key] as string[]) || []).filter((v) => (heroValue ? v !== heroValue : true));
    const has = arr.includes(value);
    let next = has ? arr.filter((v) => v !== value) : [...arr, value];
    if (max && next.length > max) {
      return;
    }
    setField(key, next);
  };

  // ── Days ──────────────────────────────────────────────────────────────────
  const toggleDay = (value: string) => {
    const has = form.trainingDays.includes(value);
    const days = has ? form.trainingDays.filter((d) => d !== value) : [...form.trainingDays, value];
    const clamped = Math.max(2, Math.min(6, days.length));
    setForm((prev) => ({
      ...prev,
      trainingDays: days,
      daysPerWeek: days.length ? String(clamped) : "",
    }));
    setError(null);
  };

  // ── Pain ────────────────────────────────────────────────────────────────
  const togglePain = (value: string) => {
    const active = form.painFlags.filter((p) => p !== "none");
    const has = active.includes(value);
    const next = has ? active.filter((p) => p !== value) : [...active, value];
    const keep = (obj: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(obj).filter(([k]) => next.includes(k)));
    setForm((prev) => ({
      ...prev,
      // Empty until they pick a body part or explicitly tap "Nothing hurts".
      painFlags: next,
      painSeverity: keep(prev.painSeverity) as Record<string, string>,
      painSeverityScore: keep(prev.painSeverityScore) as Record<string, string>,
      painTriggers: keep(prev.painTriggers) as Record<string, string[]>,
      painTrend: keep(prev.painTrend) as Record<string, string>,
    }));
    setError(null);
  };
  const setPainNone = () => {
    setForm((prev) => ({
      ...prev,
      painFlags: ["none"],
      painSeverity: {},
      painSeverityScore: {},
      painTriggers: {},
      painTrend: {},
    }));
    setError(null);
  };
  const togglePainTrigger = (flag: string, trigger: string) => {
    const current = form.painTriggers[flag] || [];
    const next = current.includes(trigger)
      ? current.filter((t) => t !== trigger)
      : [...current, trigger];
    setField("painTriggers", { ...form.painTriggers, [flag]: next });
  };
  const addChip = (field: "preferredExercises" | "dislikedExercises") => {
    const token = chipDraft.trim();
    if (!token) return;
    setField(field, dedupeExerciseList([...(form[field] || []), token]));
    setChipDraft("");
  };
  const removeChip = (field: "preferredExercises" | "dislikedExercises", value: string) => {
    setField(
      field,
      (form[field] || []).filter((v) => v.toLowerCase() !== value.toLowerCase()),
    );
  };

  const isAnswered = (screen: Screen): boolean => {
    switch (screen.kind) {
      case "choice":
        if (screen.id === "goal") return goalValues.length > 0;
        return Boolean(form[screen.field as keyof IntakeForm]);
      case "days":
        return form.trainingDays.length > 0;
      case "text":
        if (screen.field === "preferredName") {
          return isUsableClientName(form.preferredName);
        }
        return Boolean(intakeText(form[screen.field as keyof IntakeForm] as string));
      case "duo":
        return Boolean(form.sleep) && Boolean(form.stress);
      case "multi": {
        const arr = (form[screen.field as keyof IntakeForm] as string[]) || [];
        return arr.length > 0;
      }
      case "pain":
        return form.painFlags.length > 0;
      case "painDetails":
      case "scheduleConstraints":
      case "chips":
      case "recentSets":
      case "stats":
        return true;
      case "photos":
        return hasFrontProgressPhoto(photos);
      default:
        return true;
    }
  };

  const advanceFromFooter = async () => {
    const screen = screens[idx];
    if (!screen.optional && !isAnswered(screen)) {
      setError(
        screen.field === "preferredName"
          ? "Enter your real name so your coach knows who you are."
          : screen.kind === "photos"
            ? "Add a front photo to continue."
            : screen.kind === "text"
              ? "Add a short answer to continue."
              : "Pick an option to continue.",
      );
      return;
    }
    if (screen.kind === "review") {
      await submitForm();
      return;
    }
    go(1);
  };

  const submitForm = async () => {
    if (isSubmitting) return;
    if (!hasFrontProgressPhoto(photos)) {
      setError("Add a front photo to continue.");
      jumpTo("photos");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const minutes = SESSION_TO_MINUTES[form.sessionLength] ?? 60;
      const painFlags = form.painFlags.filter((f) => f !== "none");
      const painSeverityScore = Object.fromEntries(
        Object.entries(form.painSeverityScore)
          .filter(([flag]) => painFlags.includes(flag))
          .map(([flag, raw]) => {
            const n = Number(raw);
            return Number.isFinite(n) && n >= 1 && n <= 10 ? [flag, n] : null;
          })
          .filter((row): row is [string, number] => Boolean(row)),
      );
      const painSeverity = Object.fromEntries(
        painFlags
          .map((flag) => {
            if (painSeverityScore[flag] != null) {
              return [flag, scoreToPainSeverityBucket(painSeverityScore[flag])];
            }
            const legacy = form.painSeverity[flag];
            return legacy ? [flag, legacy] : null;
          })
          .filter((row): row is [string, string] => Boolean(row)),
      );
      const painTriggers = Object.fromEntries(
        Object.entries(form.painTriggers)
          .filter(([flag, triggers]) => painFlags.includes(flag) && triggers.length > 0)
          .map(([flag, triggers]) => [flag, [...triggers]]),
      );
      const painTrend = Object.fromEntries(
        Object.entries(form.painTrend).filter(
          ([flag, trend]) => painFlags.includes(flag) && Boolean(trend),
        ),
      );
      const keepMapped = mapSplitChangeToKeepCurrent(form.splitChangePreference) || form.keepCurrentSplit;
      const dayTimeLimits = Object.fromEntries(
        Object.entries(form.dayTimeLimits)
          .filter(([day, mins]) => form.trainingDays.includes(day) && mins)
          .map(([day, mins]) => [day, Number(mins)]),
      );
      const mostReliableDays = form.mostReliableDays.filter((d) => form.trainingDays.includes(d));
      const recentWorkingSets = form.recentWorkingSets
        .slice(0, 5)
        .map((row) => {
          const weight = Number(row.weight);
          const r1 = Number(row.set1_reps);
          const r2 = Number(row.set2_reps);
          if (!row.exercise_name.trim() || !Number.isFinite(weight) || weight < 0) return null;
          if (!Number.isFinite(r1) || !Number.isFinite(r2) || r1 < 0 || r2 < 0) return null;
          return {
            exercise_id: row.exercise_id || undefined,
            exercise_name: row.exercise_name.trim(),
            weight,
            unit: row.unit,
            set_reps: [Math.floor(r1), Math.floor(r2)],
          };
        })
        .filter((row): row is NonNullable<typeof row> => Boolean(row));
      const recovery =
        form.sleep || form.stress || form.soreness
          ? { sleep: form.sleep || undefined, stress: form.stress || undefined, soreness: form.soreness || undefined }
          : undefined;
      const canonical = toCanonicalBodyStats(form.height, form.currentWeight, statsUnit);
      const bodyData =
        canonical.height_inches ||
        canonical.weight_lbs ||
        form.age ||
        form.sex
          ? {
              height_inches: canonical.height_inches,
              weight_lbs: canonical.weight_lbs,
              age: form.age || undefined,
              sex: form.sex || undefined,
            }
          : undefined;
      const dietaryRestrictions = form.dietaryRestrictions.filter((v) => v !== "none");
      // food_restrictions (string column) mirrors dietary restrictions + notes so
      // legacy consumers still see them; the arrays live in extra.
      const foodRestrictions = [
        ...dietaryRestrictions.map((v) => labelFor(DIETS, v)),
        intakeText(form.dietNotes),
      ]
        .filter(Boolean)
        .join(", ");

      const angled = angledPhotosList(photos);
      const localPhotos = angled
        .filter((photo) => !photo.remote)
        .map((photo) => ({
          angle: photo.angle,
          uri: photo.uri,
          mimeType: photo.mimeType,
        }));
      const retained_photos = angled
        .filter((photo) => photo.remote)
        .map((photo) => ({ angle: photo.angle, url: photo.uri }));

      const preferredName = intakeText(form.preferredName);
      if (!isUsableClientName(preferredName)) {
        setError("Enter your real name so your coach knows who you are.");
        const nameIdx = screens.findIndex((s) => s.field === "preferredName");
        if (nameIdx >= 0) setIdx(nameIdx);
        setIsSubmitting(false);
        return;
      }
      await onSubmit({
        preferred_name: preferredName,
        primary_goal: form.primaryGoal,
        goal_detail: intakeText(form.goalDetail),
        goal_timeframe: form.goalTimeframe,
        experience_level: form.experienceLevel,
        training_days: form.trainingDays,
        time_per_session: minutes,
        equipment: form.equipment,
        // The client gave full nutrition intake, so turn their diet on.
        nutrition_support: form.nutritionSupport || "nutrition_plan",
        food_restrictions: foodRestrictions || undefined,
        injuries: intakeText(form.painNotes) || undefined,
        extra_notes: intakeText(form.extraNotes) || undefined,
        localPhotos: localPhotos.length ? localPhotos : undefined,
        retained_photos: retained_photos.length ? retained_photos : undefined,
        photos: retained_photos.length ? retained_photos : undefined,
        extra: {
          preferred_name: preferredName,
          secondary_goal: form.secondaryGoal || undefined,
          program_commitment: timeframeToProgramCommitment(form.goalTimeframe) || undefined,
          recent_consistency: form.recentConsistency || undefined,
          intensity_comfort: form.intensityComfort || undefined,
          days_per_week: form.daysPerWeek || undefined,
          session_length: form.sessionLength || undefined,
          current_split:
            form.splitChangePreference === "no_current_split"
              ? undefined
              : form.currentSplits[0] || form.currentSplit || undefined,
          current_splits:
            form.splitChangePreference === "no_current_split"
              ? undefined
              : form.currentSplits.length
                ? form.currentSplits
                : undefined,
          split_change_preference: form.splitChangePreference || undefined,
          keep_current_split: keepMapped || undefined,
          custom_split_notes: intakeText(form.customSplitNotes) || undefined,
          consecutive_days_ok:
            form.consecutiveDaysOk === "yes"
              ? true
              : form.consecutiveDaysOk === "no"
                ? false
                : undefined,
          day_time_limits: Object.keys(dayTimeLimits).length ? dayTimeLimits : undefined,
          most_reliable_days: mostReliableDays.length ? mostReliableDays : undefined,
          preferred_exercises: form.preferredExercises.length
            ? dedupeExerciseList(form.preferredExercises)
            : undefined,
          disliked_exercises: form.dislikedExercises.length
            ? dedupeExerciseList(form.dislikedExercises)
            : undefined,
          avoid_exercises: form.exercisesToAvoid.length ? form.exercisesToAvoid : undefined,
          pain_flags: painFlags.length ? painFlags : undefined,
          pain_severity: Object.keys(painSeverity).length ? painSeverity : undefined,
          pain_severity_score: Object.keys(painSeverityScore).length ? painSeverityScore : undefined,
          pain_triggers: Object.keys(painTriggers).length ? painTriggers : undefined,
          pain_trend: Object.keys(painTrend).length ? painTrend : undefined,
          pain_notes: intakeText(form.painNotes) || undefined,
          recent_working_sets: recentWorkingSets.length ? recentWorkingSets : undefined,
          recovery,
          body_data: bodyData,
          weak_points: form.weakPoints.length ? form.weakPoints : undefined,
          cardio_preference: form.cardioPreference || undefined,
          current_steps: form.currentSteps || undefined,
          nutrition_support: form.nutritionSupport || "nutrition_plan",
          food_restrictions: foodRestrictions || undefined,
          // "The Fuel"
          allergies: form.allergies.length ? form.allergies : undefined,
          allergy_notes: intakeText(form.allergyNotes) || undefined,
          dietary_restrictions: dietaryRestrictions.length ? dietaryRestrictions : undefined,
          diet_notes: intakeText(form.dietNotes) || undefined,
          foods_avoid: intakeText(form.foodsAvoid) || undefined,
          medical_conditions: form.medicalConditions.filter((v) => v !== "none").length
            ? form.medicalConditions.filter((v) => v !== "none")
            : undefined,
          medical_notes: intakeText(form.medicalNotes) || undefined,
          supplements: form.supplements.filter((v) => v !== "none").length
            ? form.supplements.filter((v) => v !== "none")
            : undefined,
          supplement_notes: intakeText(form.supplementNotes) || undefined,
        },
      });
      setIdx(doneIdx);
      // Blocking first-time intake: wait for Done before onCompleted. Refreshing
      // coaching/me immediately unmounts this gate and can stack celebration
      // modals into a frozen black screen on iOS.
      if (!blocking) {
        onCompleted?.();
      }
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : "We couldn't send your brief. Please try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // ── Renderers ─────────────────────────────────────────────────────────────
  const renderChoiceRow = (screen: Screen, choice: Choice, selected: boolean, onPress: () => void) => {
    const dots = screen.field ? DOTS[screen.field] : undefined;
    const dotCount = dots ? dots[choice.value] : undefined;
    const meta = screen.field ? METAS[screen.field]?.[choice.value] : undefined;
    const bar = screen.field ? BARS[screen.field]?.[choice.value] : undefined;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        key={choice.value}
        onPress={onPress}
        style={[styles.optRow, screen.big ? styles.optRowBig : null, selected ? styles.optRowSelected : null]}
      >
        <View style={styles.optRowTop}>
          <Text
            style={[
              screen.big ? styles.optTextBig : styles.optText,
              selected ? styles.optTextSelected : null,
            ]}
          >
            {choice.label}
          </Text>
          {dotCount !== undefined ? (
            <View style={styles.dotsRow}>
              {[0, 1, 2, 3].map((i) => (
                <View key={i} style={[styles.dot, i < dotCount ? styles.dotOn : null]} />
              ))}
            </View>
          ) : null}
          {meta ? <Text style={[styles.optMeta, selected ? styles.optMetaSelected : null]}>{meta}</Text> : null}
          {selected && dotCount === undefined && !meta ? (
            <Ionicons color={theme.colors.primary} name="checkmark" size={18} />
          ) : null}
        </View>
        {bar !== undefined ? (
          <View style={styles.barTrack}>
            <View style={[styles.barFill, { width: `${bar}%` }, selected ? styles.barFillOn : null]} />
          </View>
        ) : null}
      </Pressable>
    );
  };

  const renderPill = (label: string, selected: boolean, onPress: () => void, key?: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      key={key ?? label}
      onPress={onPress}
      style={[styles.pill, selected ? styles.pillSelected : null]}
    >
      <Text style={[styles.pillText, selected ? styles.pillTextSelected : null]}>{label}</Text>
    </Pressable>
  );

  const renderHero = (screen: Screen, selected: boolean, onPress: () => void) => (
    <>
      <Pressable accessibilityRole="button" onPress={onPress}>
        <LinearGradient
          colors={
            selected
              ? [hexToRgba(theme.colors.primary, 0.3), hexToRgba(theme.colors.primary, 0.1)]
              : [theme.colors.surfaceMuted, theme.colors.surface]
          }
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.hero, selected ? styles.heroSelected : null]}
        >
          <View style={styles.heroCopy}>
            <Text style={[styles.heroTitle, selected ? styles.heroTitleSelected : null]}>{screen.hero!.title}</Text>
            <Text style={styles.heroSub}>{screen.hero!.sub}</Text>
          </View>
          <View style={[styles.heroCheck, selected ? styles.heroCheckOn : null]}>
            {selected ? <Ionicons color={theme.colors.background} name="checkmark" size={15} /> : null}
          </View>
        </LinearGradient>
      </Pressable>
      <View style={styles.heroDivider}>
        <View style={styles.heroDividerLine} />
        <Text style={styles.heroDividerText}>{screen.heroAlt}</Text>
        <View style={styles.heroDividerLine} />
      </View>
    </>
  );

  const renderScreenBody = (screen: Screen) => {
    switch (screen.kind) {
      case "choice": {
        const isGoal = screen.id === "goal";
        return (
          <View style={styles.optList}>
            {screen.choices!.map((choice) => {
              const selected = isGoal
                ? goalValues.includes(choice.value)
                : form[screen.field as keyof IntakeForm] === choice.value;
              const onPress = () => {
                Keyboard.dismiss();
                if (isGoal) {
                  toggleGoal(choice.value);
                  return;
                }
                setField(screen.field as keyof IntakeForm, choice.value);
                if (!(screen.id === "currentSplit" && choice.value === "custom")) {
                  scheduleAdvance();
                }
              };
              return renderChoiceRow(screen, choice, selected, onPress);
            })}
            {screen.id === "goal" ? (
              <Text style={styles.multiNote}>
                {goalValues.length ? `${goalValues.length} of 2 picked` : "Pick your main goal"}
              </Text>
            ) : null}
            {screen.id === "currentSplit" && form.currentSplit === "custom" ? (
              <TextInput
                multiline
                onChangeText={(t) => setField("customSplitNotes", t)}
                placeholder="Describe it, e.g. Mon chest, Tue back, Wed legs…"
                placeholderTextColor={theme.colors.textMuted}
                style={[styles.textArea, styles.textAreaShort]}
                textAlignVertical="top"
                value={form.customSplitNotes}
              />
            ) : null}
          </View>
        );
      }
      case "multi": {
        const key = screen.field as keyof IntakeForm;
        const arr = (form[key] as string[]) || [];
        const heroValue = screen.hero?.value ?? null;
        const heroSelected = heroValue ? arr.includes(heroValue) : false;
        const customKey = screen.custom;
        const customValue = customKey ? (form[customKey] as string) : "";
        return (
          <View>
            {screen.hero
              ? renderHero(screen, heroSelected, () => {
                  const nowOn = toggleHero(key, heroValue!);
                  if (nowOn) scheduleAdvance();
                })
              : null}
            <View style={styles.pillWrap}>
              {screen.choices!.map((choice) =>
                renderPill(
                  choice.label,
                  arr.includes(choice.value),
                  () => togglePill(key, choice.value, heroValue, screen.max),
                  choice.value,
                ),
              )}
            </View>
            {screen.max && arr.filter((v) => v !== heroValue).length ? (
              <Text style={styles.multiNote}>
                {arr.filter((v) => v !== heroValue).length} of {screen.max} picked
              </Text>
            ) : null}
            {customKey && (screen.id !== "currentSplit" || arr.includes("custom")) ? (
              <TextInput
                onChangeText={(t) => setField(customKey, t)}
                placeholder={screen.customPlaceholder}
                placeholderTextColor={theme.colors.textMuted}
                style={[styles.textArea, styles.textAreaShort]}
                textAlignVertical="top"
                value={customValue}
                multiline
              />
            ) : null}
          </View>
        );
      }
      case "days": {
        const n = form.trainingDays.length;
        return (
          <View>
            <View style={styles.daysRow}>
              {DAYS.map((day, i) => {
                const selected = form.trainingDays.includes(day.value);
                return (
                  <Pressable
                    accessibilityRole="button"
                    key={`${day.value}-${i}`}
                    onPress={() => toggleDay(day.value)}
                    style={[styles.dayCell, selected ? styles.dayCellOn : null]}
                  >
                    <Text style={[styles.dayText, selected ? styles.dayTextOn : null]}>{day.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.daysCount}>
              <Text style={styles.daysNum}>{n === 0 ? "-" : String(n)}</Text>
              <View style={styles.daysCopy}>
                <Text style={styles.daysUnit}>days a week</Text>
                <Text style={styles.daysNote}>{DAYS_NOTE[n]}</Text>
              </View>
            </View>
          </View>
        );
      }
      case "text": {
        const key = screen.field as keyof IntakeForm;
        const value = (form[key] as string) || "";
        const togglePrompt = (t: string) => {
          const has = value.includes(t);
          if (has) {
            setField(key, value.replace(`, ${t}`, "").replace(`${t}, `, "").replace(t, "").trim());
          } else {
            setField(key, value.trim() ? `${value.trim().replace(/[.,]$/, "")}, ${t}` : t);
          }
        };
        if (screen.singleLine) {
          return (
            <View>
              <TextInput
                autoCapitalize="words"
                autoComplete="name"
                autoCorrect={false}
                onChangeText={(t) => setField(key, t)}
                placeholder={screen.placeholder}
                placeholderTextColor={theme.colors.textMuted}
                returnKeyType="done"
                style={styles.nameInput}
                textContentType="name"
                value={value}
              />
            </View>
          );
        }
        return (
          <View>
            <TextInput
              multiline
              onChangeText={(t) => setField(key, t)}
              placeholder={screen.placeholder}
              placeholderTextColor={theme.colors.textMuted}
              style={styles.textArea}
              textAlignVertical="top"
              value={value}
            />
            {screen.prompts ? (
              <>
                <Text style={styles.promptLabel}>Tap to add</Text>
                <View style={styles.pillWrap}>
                  {screen.prompts.map((p) => renderPill(p, value.includes(p), () => togglePrompt(p), p))}
                </View>
              </>
            ) : null}
          </View>
        );
      }
      case "stats": {
        const metric = statsUnit === "metric";
        const weightLabel = metric ? "Weight (kg)" : "Weight (lb)";
        const weightPh = metric ? "84" : "185";

        const setImperialHeight = (feetRaw: string, inchesRaw: string) => {
          const feetDigits = feetRaw.replace(/[^0-9]/g, "").slice(0, 1);
          const inchesDigits = inchesRaw.replace(/[^0-9]/g, "").slice(0, 2);
          setHeightFeetDraft(feetDigits);
          setHeightInchesDraft(inchesDigits);
          if (!feetDigits && !inchesDigits) {
            setField("height", "");
            return;
          }
          let feet = Number.parseInt(feetDigits || "0", 10);
          let inches = Number.parseInt(inchesDigits || "0", 10);
          if (!Number.isFinite(feet)) feet = 0;
          if (!Number.isFinite(inches)) inches = 0;
          // Normalize only once both digits are in (so typing "10" works).
          if (inchesDigits.length >= 2 && inches > 11) {
            feet += Math.floor(inches / 12);
            inches %= 12;
            setHeightFeetDraft(String(feet));
            setHeightInchesDraft(String(inches));
          }
          setField("height", String(feetInchesToTotalInches(feet, inches)));
        };

        return (
          <View style={styles.statsWrap}>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>Units</Text>
              <View style={styles.sexRow}>
                {(
                  [
                    { label: "Imperial", value: "imperial" as const },
                    { label: "Metric", value: "metric" as const },
                  ] as const
                ).map((u) =>
                  renderPill(u.label, statsUnit === u.value, () => switchStatsUnit(u.value), u.value),
                )}
              </View>
            </View>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>Sex</Text>
              <View style={styles.sexRow}>
                {SEX.map((s) =>
                  renderPill(s.label, form.sex === s.value, () => setField("sex", s.value), s.value),
                )}
              </View>
            </View>
            {metric ? (
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>Height (cm)</Text>
                <TextInput
                  keyboardType="numeric"
                  onChangeText={(t) => setField("height", t.replace(/[^0-9.]/g, ""))}
                  placeholder="178"
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.statInput}
                  value={form.height}
                />
              </View>
            ) : (
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>Height</Text>
                <View style={styles.heightFtInRow}>
                  <TextInput
                    accessibilityLabel="Height feet"
                    keyboardType="number-pad"
                    onChangeText={(t) => setImperialHeight(t, heightInchesDraft)}
                    placeholder="5"
                    placeholderTextColor={theme.colors.textMuted}
                    style={styles.heightPartInput}
                    value={heightFeetDraft}
                  />
                  <Text style={styles.heightPartSuffix}>ft</Text>
                  <TextInput
                    accessibilityLabel="Height inches"
                    keyboardType="number-pad"
                    onChangeText={(t) => setImperialHeight(heightFeetDraft, t)}
                    placeholder="10"
                    placeholderTextColor={theme.colors.textMuted}
                    style={styles.heightPartInput}
                    value={heightInchesDraft}
                  />
                  <Text style={styles.heightPartSuffix}>in</Text>
                </View>
              </View>
            )}
            {(
              [
                { label: weightLabel, key: "currentWeight" as const, ph: weightPh },
                { label: "Age", key: "age" as const, ph: "28" },
              ] as const
            ).map((stat) => (
              <View key={stat.key} style={styles.statRow}>
                <Text style={styles.statLabel}>{stat.label}</Text>
                <TextInput
                  keyboardType="numeric"
                  onChangeText={(t) => setField(stat.key, t.replace(/[^0-9.]/g, ""))}
                  placeholder={stat.ph}
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.statInput}
                  value={form[stat.key] as string}
                />
              </View>
            ))}
            <Text style={styles.statHint}>
              Sex, weight, height and age set your calorie + protein targets.
            </Text>
          </View>
        );
      }
      case "photos":
        return (
          <ProgressPhotoSlots
            photos={photos}
            onChange={setPhotos}
            themeMode={themeMode}
            disabled={isSubmitting}
          />
        );
      case "pain": {
        const active = form.painFlags.filter((p) => p !== "none");
        const noneSelected = form.painFlags.includes("none");
        return (
          <View>
            {renderHero(screen, noneSelected, () => {
              setPainNone();
            })}
            <View style={styles.pillWrap}>
              {screen.choices!.map((choice) =>
                renderPill(choice.label, active.includes(choice.value), () => togglePain(choice.value), choice.value),
              )}
            </View>
          </View>
        );
      }
      case "painDetails": {
        const active = form.painFlags.filter((p) => p !== "none");
        return (
          <View>
            {active.map((flag) => (
              <View key={flag} style={styles.severityBlock}>
                <Text style={styles.severityTitle}>{labelFor(PAIN_FLAGS, flag)}</Text>
                <Text style={styles.duoLabel}>What movements trigger it?</Text>
                <View style={styles.pillWrap}>
                  {PAIN_TRIGGERS.map((t) =>
                    renderPill(
                      t.label,
                      (form.painTriggers[flag] || []).includes(t.value),
                      () => togglePainTrigger(flag, t.value),
                      `${flag}-${t.value}`,
                    ),
                  )}
                </View>
                <Text style={styles.duoLabel}>Severity (1–10)</Text>
                <View style={styles.pillWrap}>
                  {PAIN_SEVERITY_SCORES.map((sev) =>
                    renderPill(
                      sev.label,
                      form.painSeverityScore[flag] === sev.value,
                      () =>
                        setField("painSeverityScore", {
                          ...form.painSeverityScore,
                          [flag]: sev.value,
                        }),
                      `${flag}-score-${sev.value}`,
                    ),
                  )}
                </View>
                <Text style={styles.duoLabel}>Trend</Text>
                <View style={styles.pillWrap}>
                  {PAIN_TREND.map((t) =>
                    renderPill(
                      t.label,
                      form.painTrend[flag] === t.value,
                      () => setField("painTrend", { ...form.painTrend, [flag]: t.value }),
                      `${flag}-trend-${t.value}`,
                    ),
                  )}
                </View>
              </View>
            ))}
            <Text style={styles.duoLabel}>Optional notes</Text>
            <TextInput
              multiline
              onChangeText={(t) => setField("painNotes", t)}
              placeholder="Anything else about the pain (no need to diagnose)."
              placeholderTextColor={theme.colors.textMuted}
              style={styles.textArea}
              textAlignVertical="top"
              value={form.painNotes}
            />
          </View>
        );
      }
      case "scheduleConstraints":
        return (
          <View>
            <Text style={styles.duoLabel}>Are consecutive training days okay?</Text>
            <View style={styles.pillWrap}>
              {CONSECUTIVE_DAYS_OK.map((c) =>
                renderPill(
                  c.label,
                  form.consecutiveDaysOk === c.value,
                  () => setField("consecutiveDaysOk", c.value),
                  c.value,
                ),
              )}
            </View>
            <Text style={[styles.duoLabel, { marginTop: 16 }]}>Which days are most reliable?</Text>
            <View style={styles.pillWrap}>
              {form.trainingDays.map((day) =>
                renderPill(
                  DAY_NAMES[day] || day,
                  form.mostReliableDays.includes(day),
                  () => {
                    const has = form.mostReliableDays.includes(day);
                    setField(
                      "mostReliableDays",
                      has
                        ? form.mostReliableDays.filter((d) => d !== day)
                        : [...form.mostReliableDays, day],
                    );
                  },
                  `reliable-${day}`,
                ),
              )}
            </View>
            <Text style={[styles.duoLabel, { marginTop: 16 }]}>Shorter workout on any day?</Text>
            {form.trainingDays.map((day) => (
              <View key={day} style={{ marginBottom: 10 }}>
                <Text style={styles.statHint}>{DAY_NAMES[day] || day}</Text>
                <View style={styles.pillWrap}>
                  {SHORT_DAY_MINUTES.map((opt) =>
                    renderPill(
                      opt.label,
                      (form.dayTimeLimits[day] || "") === opt.value,
                      () => {
                        const next = { ...form.dayTimeLimits };
                        if (!opt.value) delete next[day];
                        else next[day] = opt.value;
                        setField("dayTimeLimits", next);
                      },
                      `${day}-${opt.value || "full"}`,
                    ),
                  )}
                </View>
              </View>
            ))}
          </View>
        );
      case "chips": {
        const field = screen.field as "preferredExercises" | "dislikedExercises";
        const values = form[field] || [];
        const canAdd = Boolean(chipDraft.trim());
        return (
          <View style={styles.chipEditor}>
            {values.length > 0 ? (
              <View style={styles.pillWrap}>
                {values.map((v) =>
                  renderPill(v, true, () => removeChip(field, v), v),
                )}
              </View>
            ) : null}
            <View style={styles.chipInputRow}>
              <TextInput
                autoCapitalize="sentences"
                autoCorrect
                onChangeText={setChipDraft}
                onSubmitEditing={() => addChip(field)}
                placeholder={screen.placeholder || "Type an exercise"}
                placeholderTextColor={theme.colors.textMuted}
                returnKeyType="done"
                style={styles.chipInput}
                value={chipDraft}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add exercise"
                disabled={!canAdd}
                onPress={() => addChip(field)}
                style={({ pressed }) => [
                  styles.chipAddBtn,
                  !canAdd ? styles.chipAddBtnDisabled : null,
                  pressed && canAdd ? styles.chipAddBtnPressed : null,
                ]}
              >
                <Ionicons
                  color={canAdd ? theme.colors.background : theme.colors.textMuted}
                  name="add"
                  size={22}
                />
              </Pressable>
            </View>
            <Text style={styles.chipHint}>Type a name, then tap + or press Done</Text>
          </View>
        );
      }
      case "recentSets":
        return (
          <View>
            {form.recentWorkingSets.map((row, i) => (
              <View key={`set-${i}`} style={styles.severityBlock}>
                <Text style={styles.severityTitle}>Lift {i + 1}</Text>
                <TextInput
                  onChangeText={(t) => {
                    const next = [...form.recentWorkingSets];
                    next[i] = { ...next[i], exercise_name: t };
                    setField("recentWorkingSets", next);
                  }}
                  placeholder="Exercise name"
                  placeholderTextColor={theme.colors.textMuted}
                  style={styles.statInput}
                  value={row.exercise_name}
                />
                <View style={[styles.statRow, { marginTop: 8 }]}>
                  <TextInput
                    keyboardType="numeric"
                    onChangeText={(t) => {
                      const next = [...form.recentWorkingSets];
                      next[i] = { ...next[i], weight: t.replace(/[^0-9.]/g, "") };
                      setField("recentWorkingSets", next);
                    }}
                    placeholder="Weight"
                    placeholderTextColor={theme.colors.textMuted}
                    style={[styles.statInput, { flex: 1 }]}
                    value={row.weight}
                  />
                  <View style={[styles.pillWrap, { marginLeft: 8 }]}>
                    {(["lb", "kg"] as const).map((u) =>
                      renderPill(
                        u,
                        row.unit === u,
                        () => {
                          const next = [...form.recentWorkingSets];
                          next[i] = { ...next[i], unit: u };
                          setField("recentWorkingSets", next);
                        },
                        `unit-${i}-${u}`,
                      ),
                    )}
                  </View>
                </View>
                <View style={[styles.statRow, { marginTop: 8 }]}>
                  <TextInput
                    keyboardType="numeric"
                    onChangeText={(t) => {
                      const next = [...form.recentWorkingSets];
                      next[i] = { ...next[i], set1_reps: t.replace(/[^0-9]/g, "") };
                      setField("recentWorkingSets", next);
                    }}
                    placeholder="Set 1 reps"
                    placeholderTextColor={theme.colors.textMuted}
                    style={[styles.statInput, { flex: 1, marginRight: 8 }]}
                    value={row.set1_reps}
                  />
                  <TextInput
                    keyboardType="numeric"
                    onChangeText={(t) => {
                      const next = [...form.recentWorkingSets];
                      next[i] = { ...next[i], set2_reps: t.replace(/[^0-9]/g, "") };
                      setField("recentWorkingSets", next);
                    }}
                    placeholder="Set 2 reps"
                    placeholderTextColor={theme.colors.textMuted}
                    style={[styles.statInput, { flex: 1 }]}
                    value={row.set2_reps}
                  />
                </View>
                <Pressable
                  onPress={() =>
                    setField(
                      "recentWorkingSets",
                      form.recentWorkingSets.filter((_, j) => j !== i),
                    )
                  }
                >
                  <Text style={styles.promptLabel}>Remove</Text>
                </Pressable>
              </View>
            ))}
            {form.recentWorkingSets.length < 5 ? (
              <Pressable
                onPress={() =>
                  setField("recentWorkingSets", [
                    ...form.recentWorkingSets,
                    {
                      exercise_name: "",
                      weight: "",
                      unit: "lb",
                      set1_reps: "",
                      set2_reps: "",
                    },
                  ])
                }
              >
                <Text style={styles.promptLabel}>Add a recent lift</Text>
              </Pressable>
            ) : null}
          </View>
        );
      case "duo":
        return (
          <View style={styles.duoWrap}>
            <View>
              <Text style={styles.duoLabel}>Sleep per night</Text>
              <View style={styles.pillWrap}>
                {SLEEP.map((s) => renderPill(s.label, form.sleep === s.value, () => setField("sleep", s.value), s.value))}
              </View>
            </View>
            <View>
              <Text style={styles.duoLabel}>Stress right now</Text>
              <View style={styles.pillWrap}>
                {STRESS.map((s) => renderPill(s.label, form.stress === s.value, () => setField("stress", s.value), s.value))}
              </View>
            </View>
          </View>
        );
      case "review":
        return renderReview();
      default:
        return null;
    }
  };

  const renderReview = () => {
    const val = (choices: Choice[], v: string) => (v ? labelFor(choices, v) : "");
    const days = form.trainingDays.map((d) => DAY_NAMES[d]).filter(Boolean).join(", ");
    const painText = form.painFlags
      .filter((p) => p !== "none")
      .map((p) => {
        const score = form.painSeverityScore[p];
        const trend = form.painTrend[p];
        const bits = [
          labelFor(PAIN_FLAGS, p),
          score ? `${score}/10` : form.painSeverity[p] || "",
          trend || "",
        ].filter(Boolean);
        return bits.join(" · ");
      })
      .join(", ");
    const weightUnit = weightUnitForSystem(statsUnit);
    const stats = [
      formatHeightReview(form.height, statsUnit),
      form.currentWeight && `${form.currentWeight} ${weightUnit}`,
      form.age && `${form.age} yr`,
      form.sex && (form.sex === "male" ? "M" : "F"),
    ]
      .filter(Boolean)
      .join(" · ");
    const goalText = goalValues.map((g) => labelFor(GOALS, g)).join(", ");
    const multiText = (choices: Choice[], arr: string[], notes?: string) => {
      const clean = (arr || []).filter((v) => v !== "none");
      if (!clean.length && !intakeText(notes ?? "")) return arr?.includes("none") ? "None" : "";
      return [...clean.map((v) => labelFor(choices, v)), intakeText(notes ?? "")].filter(Boolean).join(", ");
    };

    const groups: { title: string; rows: { label: string; value: string; id: string }[] }[] = [
      {
        title: "The goal",
        rows: [
          { label: "Goals", value: goalText, id: "goal" },
          { label: "Success looks like", value: intakeText(form.goalDetail), id: "goalDetail" },
          { label: "Timeframe", value: val(TIMEFRAMES, form.goalTimeframe), id: "goalTimeframe" },
        ],
      },
      {
        title: "Where you're at",
        rows: [
          { label: "Experience", value: val(EXPERIENCE, form.experienceLevel), id: "experienceLevel" },
          { label: "Lately", value: val(RECENT_CONSISTENCY, form.recentConsistency), id: "recentConsistency" },
          { label: "Intensity", value: val(INTENSITY_COMFORT, form.intensityComfort), id: "intensityComfort" },
        ],
      },
      {
        title: "Your week",
        rows: [
          { label: "Training days", value: days, id: "trainingDays" },
          {
            label: "Schedule notes",
            value: [
              form.consecutiveDaysOk === "yes"
                ? "Consecutive OK"
                : form.consecutiveDaysOk === "no"
                  ? "No consecutive"
                  : "",
              form.mostReliableDays.length
                ? `Reliable: ${form.mostReliableDays.map((d) => DAY_NAMES[d] || d).join(", ")}`
                : "",
            ]
              .filter(Boolean)
              .join(" · "),
            id: "scheduleConstraints",
          },
          { label: "Session length", value: val(SESSION_LENGTH, form.sessionLength), id: "sessionLength" },
          {
            label: "Split preference",
            value: val(SPLIT_CHANGE_PREFERENCE, form.splitChangePreference),
            id: "splitChangePreference",
          },
          {
            label: "Split",
            value: form.currentSplits.map((s) => labelFor(TRAINING_SPLIT, s)).filter(Boolean).join(", "),
            id: "currentSplit",
          },
          { label: "Equipment", value: multiText(EQUIPMENT, form.equipment), id: "equipment" },
          { label: "Preferred", value: form.preferredExercises.join(", "), id: "preferredExercises" },
          { label: "Disliked", value: form.dislikedExercises.join(", "), id: "dislikedExercises" },
          { label: "Never include", value: multiText(EXERCISES_TO_AVOID, form.exercisesToAvoid), id: "exercisesToAvoid" },
        ],
      },
      {
        title: "Your body",
        rows: [
          { label: "Pain", value: painText, id: "pain" },
          { label: "Sleep", value: val(SLEEP, form.sleep), id: "recovery" },
          { label: "Stress", value: val(STRESS, form.stress), id: "recovery" },
          { label: "Stats", value: stats, id: "stats" },
          { label: "Weak points", value: multiText(WEAK_POINTS, form.weakPoints), id: "weakPoints" },
          {
            label: "Recent sets",
            value: form.recentWorkingSets
              .filter((r) => r.exercise_name.trim())
              .map((r) => `${r.exercise_name} ${r.weight}${r.unit}`)
              .join(", "),
            id: "recentWorkingSets",
          },
          { label: "Cardio", value: val(CARDIO_PREFERENCE, form.cardioPreference), id: "cardioPreference" },
        ],
      },
      {
        title: "The fuel",
        rows: [
          { label: "Allergies", value: multiText(ALLERGIES, form.allergies, form.allergyNotes), id: "allergies" },
          { label: "Diet", value: multiText(DIETS, form.dietaryRestrictions, form.dietNotes), id: "dietaryRestrictions" },
          { label: "Won't eat", value: intakeText(form.foodsAvoid), id: "foodsAvoid" },
          { label: "Health flags", value: multiText(MEDICAL, form.medicalConditions, form.medicalNotes), id: "medicalConditions" },
          { label: "Supplements", value: multiText(SUPPS, form.supplements, form.supplementNotes), id: "supplements" },
          { label: "Notes", value: intakeText(form.extraNotes), id: "extraNotes" },
          {
            label: "Photos",
            value: allProgressPhotosFilled(photos)
              ? "Front, side, back"
              : hasFrontProgressPhoto(photos)
                ? angledPhotosList(photos).length === 1
                  ? "Front"
                  : `Front + ${angledPhotosList(photos).length - 1} more`
                : "Front required",
            id: "photos",
          },
        ],
      },
    ];

    return (
      <View style={styles.reviewWrap}>
        {groups.map((group) => (
          <View key={group.title} style={styles.reviewGroup}>
            <Text style={styles.reviewGroupTitle}>{group.title}</Text>
            {group.rows.map((row, i) => (
              <Pressable key={`${group.title}-${row.label}-${i}`} onPress={() => jumpTo(row.id)} style={styles.reviewRow}>
                <Text style={styles.reviewLabel}>{row.label}</Text>
                <Text style={[styles.reviewValue, row.value ? null : styles.reviewSkipped]} numberOfLines={2}>
                  {row.value || "Skipped"}
                </Text>
                <Ionicons color={theme.colors.textMuted} name="chevron-forward" size={13} />
              </Pressable>
            ))}
          </View>
        ))}
      </View>
    );
  };

  const screen = screens[idx];
  const questionNumber = questionIndexes.filter((n) => n <= idx).length;
  const progress =
    screen.kind === "review" ? 100 : Math.round((questionNumber / Math.max(1, questionTotal)) * 100);
  // Every question page gets an explicit Continue button (single-select choice
  // screens still auto-advance on tap, but the button lets you accept the
  // pre-filled default without re-tapping it).
  const showFooter = true;
  const nextLabel = screen.kind === "review" ? `Send to ${coachFirst}` : "Continue";

  const renderFlow = () => {
    // Welcome
    if (screen.kind === "welcome") {
      return (
        <View
          style={[
            styles.welcomeWrap,
            {
              paddingTop: Math.max(insets.top + 24, 80),
              paddingBottom: Math.max(insets.bottom + 20, 40),
            },
          ]}
        >
          <View style={styles.glow} pointerEvents="none" />
          {onGoToHub ? (
            <View
              style={[
                styles.welcomeHubTop,
                { top: Math.max(insets.top + 8, 16) },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Go to hub"
                hitSlop={6}
                onPress={() => {
                  hapticLightTap();
                  onGoToHub();
                }}
                style={({ pressed }) => [
                  styles.welcomeHubBtn,
                  {
                    borderColor:
                      theme.mode === "dark"
                        ? "rgba(255,255,255,0.22)"
                        : "rgba(15,23,42,0.14)",
                    backgroundColor:
                      theme.mode === "dark"
                        ? "rgba(255,255,255,0.08)"
                        : "rgba(15,23,42,0.05)",
                  },
                  pressed ? styles.welcomeHubBtnPressed : null,
                ]}
              >
                <Ionicons
                  color={
                    theme.mode === "dark"
                      ? "rgba(255,255,255,0.78)"
                      : theme.colors.textSecondary
                  }
                  name="chevron-back"
                  size={16}
                />
                <Text
                  style={[
                    styles.welcomeHubBtnText,
                    {
                      color:
                        theme.mode === "dark"
                          ? "rgba(255,255,255,0.78)"
                          : theme.colors.textSecondary,
                    },
                  ]}
                >
                  Go to hub
                </Text>
              </Pressable>
            </View>
          ) : null}
          <WelcomeCoachFaces
            coachName={coachFirst}
            coachPhotoUrl={coachPhotoUrl}
            coachHandle={coachHandle}
            coachId={coachId}
            isDuo={coachCopy.isDuo}
            styles={styles}
            theme={theme}
          />
          <Text style={styles.welcomeEyebrow}>{coachCopy.eyebrow}</Text>
          <Text style={styles.welcomeTitle}>
            {coachCopy.isDuo
              ? `${coachFirst} build your plan from this.`
              : `${coachFirst} builds your plan from this.`}
          </Text>
          <View style={styles.welcomeBullets}>
            {[
              "Training + nutrition, answered in your own words",
              "About 5 minutes, honest answers",
              coachCopy.isDuo
                ? "Only your coaches see this"
                : "Only your coach sees this",
            ].map((b) => (
              <View key={b} style={styles.welcomeBullet}>
                <View style={styles.welcomeBulletDot} />
                <Text style={styles.welcomeBulletText}>{b}</Text>
              </View>
            ))}
          </View>
          <Pressable accessibilityRole="button" onPress={() => go(1)} style={styles.cta}>
            <Text style={styles.ctaText}>Let's go</Text>
            <Ionicons color={theme.colors.background} name="arrow-forward" size={17} />
          </Pressable>
        </View>
      );
    }
    // Done
    if (screen.kind === "done") {
      return (
        <View style={styles.doneWrap}>
          <View style={styles.glow} pointerEvents="none" />
          <View style={styles.doneCheck}>
            <Ionicons color={theme.colors.background} name="checkmark" size={40} />
          </View>
          <Text style={styles.doneTitle}>
            {coachCopy.isDuo
              ? `Sent. ${coachFirst} are on it.`
              : `Sent. ${coachFirst} is on it.`}
          </Text>
          <Text style={styles.doneBody}>
            {coachCopy.isDuo
              ? "Your coaches review this and build your program, usually within 48 hours."
              : "Your coach reviews this and builds your program, usually within 48 hours."}
          </Text>
          <View style={styles.donePill}>
            <Text style={styles.donePillText}>You can edit your answers anytime</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              if (blocking) {
                onCompleted?.();
                return;
              }
              close();
            }}
            style={[styles.cta, styles.doneCta]}
          >
            <Text style={styles.ctaText}>Done</Text>
          </Pressable>
        </View>
      );
    }
    // Section divider (animated ring pulse)
    if (screen.kind === "section") {
      return (
        <Pressable style={styles.sectionWrap} onPress={() => go(1)} accessibilityRole="button">
          <View style={styles.sectionRings}>
            <PulseRing color={hexToRgba(theme.colors.primary, 0.5)} delay={0} size={120} />
            <PulseRing color={hexToRgba(theme.colors.primary, 0.5)} delay={800} size={120} />
            <PulseRing color={hexToRgba(theme.colors.primary, 0.5)} delay={1600} size={120} />
            <View style={styles.sectionNumWrap}>
              <Text style={styles.sectionNum}>{screen.secNum}</Text>
            </View>
          </View>
          <RiseIn resetKey={screen.id}>
            <View style={styles.sectionCopy}>
              <Text style={styles.eyebrow}>{screen.secEyebrow}</Text>
              <Text style={styles.sectionTitle}>{screen.secTitle}</Text>
              <Text style={styles.sectionSub}>{screen.secSub}</Text>
              <View style={styles.sectionTap}>
                <Text style={styles.sectionTapText}>Continue</Text>
                <Ionicons color={theme.colors.background} name="arrow-forward" size={17} />
              </View>
            </View>
          </RiseIn>
        </Pressable>
      );
    }
    // Question chrome (progress + back + scroll body + footer)
    return (
      <View style={styles.flex}>
        <View style={[styles.progressRow, { paddingTop: insets.top + 10 }]}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              // idx 0 is welcome; question 1 is idx 1. Always step back through
              // screens first - close() is a no-op in blocking mode anyway.
              if (idx > 0) {
                go(-1);
                return;
              }
              if (!blocking) close();
            }}
            style={styles.backBtn}
          >
            <Ionicons color={theme.colors.textSecondary} name="chevron-back" size={16} />
          </Pressable>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress}%` }]} />
          </View>
          <Text style={styles.progressCount}>
            {screen.kind === "review" ? "✓" : `${questionNumber} / ${questionTotal}`}
          </Text>
        </View>
        <ScrollView
          contentContainerStyle={styles.scrollBody}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.flex}
        >
          <RiseIn resetKey={screen.id}>
            <Text style={styles.eyebrow}>
              {screen.kind === "review" ? "FINAL CHECK" : `QUESTION ${String(questionNumber).padStart(2, "0")} / ${questionTotal}`}
            </Text>
            <Text style={styles.qTitle}>{screen.title}</Text>
            {screen.sub ? <Text style={styles.qSub}>{screen.sub}</Text> : null}
            <View style={styles.qBody}>{renderScreenBody(screen)}</View>
          </RiseIn>
        </ScrollView>
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
        {showFooter ? (
          <View style={[styles.footer, { paddingBottom: insets.bottom + 20 }]}>
            <View style={styles.footerRow}>
              {idx > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Go back"
                  onPress={() => go(-1)}
                  style={styles.footerBackBtn}
                >
                  <Ionicons color={theme.colors.textSecondary} name="arrow-back" size={16} />
                  <Text style={styles.footerBackText}>Back</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                disabled={isSubmitting}
                onPress={() => void advanceFromFooter()}
                style={[styles.cta, styles.footerCta, isSubmitting ? styles.ctaDisabled : null]}
              >
                {isSubmitting ? <ActivityIndicator color={theme.colors.background} size="small" /> : null}
                <Text style={styles.ctaText}>{isSubmitting ? "Sending…" : nextLabel}</Text>
                {!isSubmitting ? <Ionicons color={theme.colors.background} name="arrow-forward" size={16} /> : null}
              </Pressable>
            </View>
            {screen.optional ? (
              <Pressable accessibilityRole="button" onPress={() => go(1)} style={styles.skipBtn}>
                <Text style={styles.skipText}>Skip</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  const isPlanUpdate = variant === "plan-update";

  const modalContent = (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.modalRoot}
    >
      {isLoadingIntake ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={theme.colors.primary} size="large" />
        </View>
      ) : (
        renderFlow()
      )}
    </KeyboardAvoidingView>
  );

  // Completed: brief-received / plan-update trigger (+ modal when editing).
  if (completed) {
    const linkTrigger = (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isPlanUpdate ? "Edit questionnaire" : "Update my brief"}
        onPress={() => void openIntake(true)}
        style={({ pressed }) => [styles.linkTrigger, pressed ? styles.editButtonPressed : null]}
      >
        <Ionicons color={theme.colors.primary} name="create-outline" size={16} />
        <Text style={styles.linkTriggerText}>
          {isPlanUpdate ? "Need a change? Edit questionnaire" : "Update my brief"}
        </Text>
      </Pressable>
    );

    const cardTrigger = (
      <View style={styles.completeCard}>
        {isPlanUpdate ? null : (
          <View style={styles.completeIcon}>
            <Ionicons color={theme.colors.background} name="checkmark" size={21} />
          </View>
        )}
        <View style={styles.completeCopy}>
          <View style={styles.cardEyebrowRow}>
            <Text style={styles.cardEyebrow}>
              {isPlanUpdate ? "UPDATE YOUR PLAN" : "BRIEF RECEIVED"}
            </Text>
          </View>
          <Text style={styles.completeTitle}>
            {isPlanUpdate ? "Change direction?" : "Plan in progress"}
          </Text>
          <Text style={styles.completeBody}>
            {isPlanUpdate
              ? coachCopy.isDuo
                ? "Edit your answers and your coaches will rebuild the program."
                : "Edit your answers and your coach will rebuild the program."
              : "We'll notify you when it's ready."}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void openIntake(true)}
            style={({ pressed }) => [styles.editButton, pressed ? styles.editButtonPressed : null]}
          >
            <Ionicons color={theme.colors.primary} name="create-outline" size={14} />
            <Text style={styles.editButtonText}>
              {isPlanUpdate ? "Edit questionnaire" : "Update my brief"}
            </Text>
          </Pressable>
        </View>
      </View>
    );

    return (
      <>
        {appearance === "link" ? linkTrigger : cardTrigger}
        <FitFoModal
          animationType="slide"
          presentationStyle="fullScreen"
          visible={isOpen}
          onRequestClose={close}
        >
          {modalContent}
        </FitFoModal>
      </>
    );
  }

  // Blocking (mandatory first-time intake): full-screen View, not a Modal.
  // A Modal here races with CoachProUnlockedModal after join and can leave a
  // blank black screen on iOS before the welcome step paints.
  if (blocking && !completed) {
    return <View style={styles.blockingRoot}>{modalContent}</View>;
  }

  // Default: an inline CTA card that opens the flow in a modal.
  return (
    <>
      <Pressable
        accessibilityLabel="Start your coaching intake"
        accessibilityRole="button"
        onPress={() => void openIntake(false)}
        style={({ pressed }) => [styles.intakeCard, pressed ? styles.intakeCardPressed : null]}
      >
        <LinearGradient
          colors={[hexToRgba(theme.colors.primary, 0.24), hexToRgba(theme.colors.primary, 0.06)]}
          pointerEvents="none"
          style={styles.intakeGlow}
        />
        <View style={styles.intakeTopRow}>
          <View style={styles.intakeIcon}>
            <Ionicons color={theme.colors.background} name="clipboard-outline" size={21} />
          </View>
          <View style={styles.requiredPill}>
            <View style={styles.requiredDot} />
            <Text style={styles.requiredText}>START HERE</Text>
          </View>
        </View>
        <Text style={styles.intakeTitle}>Tell {coachFirst} about you</Text>
        <Text style={styles.intakeBody}>
          Answer a few quick questions so {coachFirst} can build your training + nutrition plan.
        </Text>
        <View style={styles.intakeCtaRow}>
          <Text style={styles.intakeCtaText}>Start questionnaire</Text>
          <Ionicons color={theme.colors.primary} name="arrow-forward" size={16} />
        </View>
      </Pressable>
      <FitFoModal animationType="slide" presentationStyle="fullScreen" visible={isOpen} onRequestClose={close}>
        {modalContent}
      </FitFoModal>
    </>
  );
}

function createStyles(theme: ReturnType<typeof getTheme>) {
  const c = theme.colors;
  return StyleSheet.create({
    flex: { flex: 1 },
    blockingRoot: { flex: 1, backgroundColor: c.background },
    modalRoot: { flex: 1, backgroundColor: c.background },
    loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center" },

    // ── shared question chrome ──
    eyebrow: { fontFamily: F.bold, fontSize: 11, letterSpacing: 2, color: c.primaryBright },
    qTitle: { fontFamily: F.display, fontSize: 30, lineHeight: 34, color: c.textPrimary, marginTop: 8 },
    qSub: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: c.textMuted, marginTop: 10 },
    qBody: { marginTop: 24 },
    scrollBody: { paddingHorizontal: 24, paddingTop: 22, paddingBottom: 24, flexGrow: 1, justifyContent: "center" },

    progressRow: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 20 },
    backBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: c.surfaceMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    progressTrack: { flex: 1, height: 4, borderRadius: 999, backgroundColor: c.surfaceMuted, overflow: "hidden" },
    progressFill: { height: "100%", borderRadius: 999, backgroundColor: c.primary },
    progressCount: { fontFamily: F.bold, fontSize: 12, color: c.textMuted },

    // ── option rows ──
    optList: { gap: 10 },
    optRow: {
      backgroundColor: c.surface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: c.borderSoft,
      paddingVertical: 15,
      paddingHorizontal: 16,
    },
    optRowBig: { paddingVertical: 19, paddingHorizontal: 18, borderRadius: 20 },
    optRowSelected: { borderColor: c.primary, backgroundColor: hexToRgba(c.primary, 0.14) },
    optRowTop: { flexDirection: "row", alignItems: "center", gap: 10 },
    optText: { flex: 1, fontFamily: F.bold, fontSize: 16, lineHeight: 21, color: c.textPrimary },
    optTextBig: { flex: 1, fontFamily: F.display, fontSize: 19, lineHeight: 24, color: c.textPrimary },
    optTextSelected: { color: c.primarySoftText },
    optMeta: { fontFamily: F.bold, fontSize: 10.5, letterSpacing: 0.8, textTransform: "uppercase", color: c.textMuted },
    optMetaSelected: { color: c.primaryBright },
    dotsRow: { flexDirection: "row", gap: 4 },
    dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.10)" },
    dotOn: { backgroundColor: c.primary },
    barTrack: { height: 4, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.07)", overflow: "hidden", marginTop: 10 },
    barFill: { height: "100%", borderRadius: 999, backgroundColor: hexToRgba(c.primary, 0.4) },
    barFillOn: { backgroundColor: c.primary },
    multiNote: { fontFamily: F.bold, fontSize: 13, color: c.primaryBright, marginTop: 14 },

    // ── pills ──
    pillWrap: { flexDirection: "row", flexWrap: "wrap", gap: 9 },
    pill: {
      minHeight: 46,
      justifyContent: "center",
      borderRadius: 14,
      paddingVertical: 11,
      paddingHorizontal: 15,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    pillSelected: { backgroundColor: hexToRgba(c.primary, 0.18), borderColor: c.primary },
    pillText: { fontFamily: F.bold, fontSize: 14, color: c.textSecondary },
    pillTextSelected: { color: c.primaryBright },

    // ── chip editor (liked / disliked exercises) ──
    chipEditor: { gap: 14 },
    chipInputRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    chipInput: {
      flex: 1,
      minHeight: 54,
      borderRadius: 16,
      paddingHorizontal: 16,
      paddingVertical: 14,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      color: c.textPrimary,
      fontFamily: F.medium,
      fontSize: 16,
      lineHeight: 22,
    },
    chipAddBtn: {
      width: 54,
      height: 54,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.primary,
    },
    chipAddBtnDisabled: {
      backgroundColor: c.surfaceMuted,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    chipAddBtnPressed: { opacity: 0.88 },
    chipHint: {
      fontFamily: F.medium,
      fontSize: 13,
      lineHeight: 18,
      color: c.textMuted,
    },

    // ── hero card ──
    hero: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      padding: 18,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: c.border,
    },
    heroSelected: { borderColor: c.primary },
    heroCopy: { flex: 1 },
    heroTitle: { fontFamily: F.display, fontSize: 21, lineHeight: 25, color: c.textPrimary },
    heroTitleSelected: { color: c.primarySoftText },
    heroSub: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: c.textMuted, marginTop: 4 },
    heroCheck: {
      width: 28,
      height: 28,
      borderRadius: 14,
      borderWidth: 2,
      borderColor: c.border,
      alignItems: "center",
      justifyContent: "center",
    },
    heroCheckOn: { backgroundColor: c.primary, borderColor: c.primary },
    heroDivider: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 18, marginBottom: 16 },
    heroDividerLine: { flex: 1, height: 1, backgroundColor: c.borderSoft },
    heroDividerText: { fontFamily: F.bold, fontSize: 10.5, letterSpacing: 1.5, textTransform: "uppercase", color: c.textMuted },

    // ── days ──
    daysRow: { flexDirection: "row", gap: 7 },
    dayCell: {
      flex: 1,
      aspectRatio: 1,
      borderRadius: 21,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    dayCellOn: { backgroundColor: c.primary, borderColor: c.primary },
    dayText: { fontFamily: F.black, fontSize: 14, color: c.textSecondary },
    dayTextOn: { color: c.background },
    daysCount: { flexDirection: "row", alignItems: "baseline", gap: 14, marginTop: 34 },
    daysNum: { fontFamily: F.display, fontSize: 88, lineHeight: 82, color: c.primary },
    daysCopy: { flexShrink: 1, gap: 5 },
    daysUnit: { fontFamily: F.display, fontSize: 21, color: c.textPrimary },
    daysNote: { fontFamily: F.medium, fontSize: 13, lineHeight: 18, color: c.textMuted },

    // ── text ──
    textArea: {
      minHeight: 140,
      borderRadius: 18,
      padding: 16,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      color: c.textPrimary,
      fontFamily: F.medium,
      fontSize: 16,
      lineHeight: 23,
    },
    nameInput: {
      minHeight: 56,
      borderRadius: 18,
      paddingHorizontal: 16,
      paddingVertical: 14,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      color: c.textPrimary,
      fontFamily: F.medium,
      fontSize: 18,
    },
    textAreaShort: { minHeight: 84, marginTop: 14, fontSize: 15 },
    promptLabel: { fontFamily: F.bold, fontSize: 10.5, letterSpacing: 1.5, textTransform: "uppercase", color: c.textMuted, marginTop: 16, marginBottom: 10 },

    // ── stats ──
    statsWrap: { gap: 14 },
    statRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      borderRadius: 18,
      paddingVertical: 8,
      paddingHorizontal: 16,
      minHeight: 60,
    },
    statLabel: { flex: 1, fontFamily: F.bold, fontSize: 12, letterSpacing: 0.6, textTransform: "uppercase", color: c.textMuted },
    statInput: { minWidth: 90, textAlign: "right", color: c.textPrimary, fontFamily: F.black, fontSize: 22 },
    heightFtInRow: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 6,
    },
    heightPartInput: {
      minWidth: 36,
      textAlign: "right",
      color: c.textPrimary,
      fontFamily: F.black,
      fontSize: 22,
      paddingVertical: 0,
    },
    heightPartSuffix: {
      fontFamily: F.medium,
      fontSize: 13,
      color: c.textMuted,
      marginRight: 4,
    },
    sexRow: { flexDirection: "row", gap: 8 },
    statHint: { fontFamily: F.medium, fontSize: 12, lineHeight: 17, color: c.textMuted, marginTop: 2 },

    // ── severity / duo ──
    severityBlock: { marginTop: 18, gap: 9 },
    severityTitle: { fontFamily: F.bold, fontSize: 13, color: c.textPrimary },
    duoWrap: { gap: 24 },
    duoLabel: { fontFamily: F.bold, fontSize: 13, letterSpacing: 0.4, textTransform: "uppercase", color: c.textMuted, marginBottom: 10 },

    // ── section divider ──
    sectionWrap: { flex: 1, justifyContent: "center", paddingHorizontal: 32, paddingBottom: 40 },
    sectionRings: { height: 130, alignItems: "center", justifyContent: "center", marginBottom: 24 },
    sectionNumWrap: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    sectionNum: { fontFamily: F.display, fontSize: 22, color: c.background },
    sectionCopy: { gap: 0 },
    sectionTitle: { fontFamily: F.display, fontSize: 32, lineHeight: 37, color: c.textPrimary, marginTop: 10 },
    sectionSub: { fontFamily: F.medium, fontSize: 14.5, lineHeight: 21, color: c.textMuted, marginTop: 12 },
    sectionTap: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      marginTop: 30,
      alignSelf: "flex-start",
      height: 54,
      paddingHorizontal: 30,
      borderRadius: 17,
      backgroundColor: c.primary,
      ...theme.shadows.primary,
    },
    sectionTapText: { fontFamily: F.black, fontSize: 16, color: c.background },

    // ── welcome ──
    welcomeWrap: {
      flex: 1,
      justifyContent: "flex-end",
      paddingHorizontal: 24,
      paddingBottom: 40,
      paddingTop: 80,
      overflow: "hidden",
    },
    glow: {
      position: "absolute",
      top: -40,
      left: -40,
      width: 280,
      height: 280,
      borderRadius: 140,
      backgroundColor: hexToRgba(theme.colors.primary, 0.12),
    },
    coachAvatarWrap: {
      width: 112,
      height: 112,
      alignItems: "center",
      justifyContent: "center",
      position: "relative",
      zIndex: 2,
    },
    coachAvatar: {
      width: 104,
      height: 104,
      borderRadius: 52,
      backgroundColor: c.surfaceStrong,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    coachAvatarImage: {
      width: "100%",
      height: "100%",
    },
    coachDuoWrap: {
      width: 132,
      height: 112,
      position: "relative",
      zIndex: 2,
    },
    coachDuoAvatar: {
      position: "absolute",
      width: 88,
      height: 88,
      borderRadius: 44,
      borderWidth: 3,
      borderColor: c.background,
      backgroundColor: c.surfaceStrong,
      overflow: "hidden",
    },
    coachDuoAvatarLead: {
      left: 0,
      top: 8,
      zIndex: 1,
    },
    coachDuoAvatarTrail: {
      right: 0,
      top: 8,
      zIndex: 2,
    },
    coachDuoImage: {
      width: "100%",
      height: "100%",
    },
    coachBadge: {
      position: "absolute",
      right: 0,
      bottom: 0,
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: c.primary,
      borderWidth: 3,
      borderColor: c.background,
      alignItems: "center",
      justifyContent: "center",
      zIndex: 20,
      elevation: 8,
    },
    welcomeEyebrow: { fontFamily: F.bold, fontSize: 11, letterSpacing: 2, color: c.primaryBright, marginTop: 22 },
    welcomeTitle: { fontFamily: F.display, fontSize: 34, lineHeight: 38, color: c.textPrimary, marginTop: 8 },
    welcomeBullets: { gap: 12, marginTop: 22 },
    welcomeBullet: { flexDirection: "row", alignItems: "center", gap: 10 },
    welcomeBulletDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.primary },
    welcomeBulletText: { flex: 1, fontFamily: F.medium, fontSize: 14, color: c.textSecondary },
    welcomeHubTop: {
      position: "absolute",
      left: 16,
      zIndex: 2,
    },
    welcomeHubBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      alignSelf: "flex-start",
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: StyleSheet.hairlineWidth,
    },
    welcomeHubBtnPressed: { opacity: 0.82 },
    welcomeHubBtnText: {
      fontFamily: F.semiBold,
      fontSize: 14,
      letterSpacing: -0.2,
    },

    // ── done ──
    doneWrap: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 32,
      paddingBottom: 40,
      overflow: "hidden",
    },
    doneCheck: {
      width: 88,
      height: 88,
      borderRadius: 44,
      backgroundColor: c.primary,
      alignItems: "center",
      justifyContent: "center",
    },
    doneTitle: { fontFamily: F.display, fontSize: 32, lineHeight: 36, color: c.textPrimary, marginTop: 28, textAlign: "center" },
    doneBody: { fontFamily: F.medium, fontSize: 15, lineHeight: 22, color: c.textSecondary, marginTop: 12, textAlign: "center" },
    donePill: {
      marginTop: 22,
      paddingVertical: 10,
      paddingHorizontal: 16,
      borderRadius: 999,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
    },
    donePillText: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },

    // ── CTA button ──
    cta: {
      marginTop: 26,
      height: 56,
      borderRadius: 18,
      backgroundColor: c.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      ...theme.shadows.primary,
    },
    doneCta: { alignSelf: "stretch" },
    ctaText: { fontFamily: F.black, fontSize: 16, color: c.background },
    ctaDisabled: { opacity: 0.7 },

    // ── footer ──
    footer: { gap: 10, paddingHorizontal: 24, paddingTop: 14 },
    footerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    footerCta: { flex: 1, height: 52, marginTop: 0, borderRadius: 17 },
    footerBackBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      height: 52,
      paddingHorizontal: 16,
      borderRadius: 17,
      backgroundColor: c.surfaceMuted,
    },
    footerBackText: { fontFamily: F.bold, fontSize: 14, color: c.textSecondary },
    skipBtn: { paddingHorizontal: 10, minHeight: 40, alignItems: "center", justifyContent: "center" },
    skipText: { fontFamily: F.bold, fontSize: 14, color: c.textMuted },
    errorText: { fontFamily: F.medium, fontSize: 13, color: c.error, paddingHorizontal: 24, paddingTop: 6 },

    // ── review ──
    reviewWrap: { gap: 14 },
    reviewGroup: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.borderSoft, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 6 },
    reviewGroupTitle: { fontFamily: F.black, fontSize: 11, letterSpacing: 1.2, textTransform: "uppercase", color: c.textMuted, paddingTop: 12, paddingBottom: 4 },
    reviewRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 11, borderTopWidth: 1, borderTopColor: c.borderSoft },
    reviewLabel: { fontFamily: F.medium, fontSize: 13, color: c.textMuted },
    reviewValue: { flex: 1, textAlign: "right", fontFamily: F.bold, fontSize: 13, lineHeight: 18, color: c.textPrimary },
    reviewSkipped: { fontFamily: F.medium, color: c.textMuted },

    // ── completed card (unchanged behavior) ──
    completeCard: {
      flexDirection: "row",
      gap: 10,
      borderRadius: 14,
      padding: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
    },
    completeIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" },
    completeCopy: { flex: 1, gap: 3 },
    cardEyebrowRow: {
      minHeight: 16,
      justifyContent: "center",
    },
    cardEyebrow: {
      fontFamily: F.bold,
      fontSize: 10,
      letterSpacing: 0.9,
      color: c.textMuted,
    },
    completeTitle: {
      fontFamily: F.bold,
      fontSize: 15,
      lineHeight: 20,
      letterSpacing: -0.2,
      color: c.textPrimary,
    },
    completeBody: {
      fontFamily: F.medium,
      fontSize: 12,
      lineHeight: 17,
      color: c.textSecondary,
    },
    editButton: {
      marginTop: 4,
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 999,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surfaceMuted,
    },
    editButtonPressed: { opacity: 0.7 },
    editButtonText: { fontFamily: F.medium, fontSize: 12, color: c.primary },
    linkTrigger: {
      alignSelf: "center",
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderSoft,
      backgroundColor: c.surface,
    },
    linkTriggerText: {
      fontFamily: F.semiBold,
      fontSize: 14,
      color: c.primary,
    },

    // ── inline CTA card (closed state) ──
    intakeCard: {
      borderRadius: 24,
      padding: 20,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.borderSoft,
      overflow: "hidden",
      ...theme.shadows.card,
    },
    intakeCardPressed: { opacity: 0.9 },
    intakeGlow: { position: "absolute", top: -40, right: -40, width: 200, height: 200, borderRadius: 100 },
    intakeTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    intakeIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" },
    requiredPill: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, paddingVertical: 5, paddingHorizontal: 10, backgroundColor: hexToRgba(theme.colors.primary, 0.14) },
    requiredDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.primary },
    requiredText: { fontFamily: F.bold, fontSize: 10, letterSpacing: 1, color: c.primaryBright },
    intakeTitle: { fontFamily: F.display, fontSize: 22, color: c.textPrimary, marginTop: 16 },
    intakeBody: { fontFamily: F.medium, fontSize: 14, lineHeight: 20, color: c.textSecondary, marginTop: 8 },
    intakeCtaRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 16 },
    intakeCtaText: { fontFamily: F.black, fontSize: 15, color: c.primary },
  });
}
