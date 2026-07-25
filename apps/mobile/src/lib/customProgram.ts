import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  DEFAULT_AVAILABLE_EQUIPMENT,
  exerciseFitsAvailableEquipment,
  normalizeEquipmentList,
  type EquipmentToken,
} from "./equipment";
import { DEFAULT_REST_BETWEEN_SETS_SEC } from "./fitfo";
import { getExerciseSwapRecommendations, getCatalogExercises, matchCatalogExercise } from "./exerciseSubstitutions";
import { DEFAULT_SCHEDULE_TIME_MINUTES } from "./scheduleTime";
import type {
  ExperienceLevel,
  MuscleGroup,
  OnboardingGoal,
  ScheduledWorkoutCreateRequest,
  ScheduledWorkoutRecord,
  WorkoutExercise,
  WorkoutPlan,
} from "../types";

export type CustomProgramFrequency = 2 | 3 | 4 | 5 | 6 | 7;
export type CustomProgramDurationWeeks = 4 | 6 | 8 | 10 | 12 | 14 | 16;
export type CustomProgramSupportedGoal = "build_muscle" | "lose_fat";
export type CustomProgramWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type CustomProgramScheduleMode = "fixed" | "flexible";
export type CustomProgramGenerationMode = "restart" | "update";

export interface CustomProgramConfig {
  durationWeeks: CustomProgramDurationWeeks;
  frequency: CustomProgramFrequency;
  goals: CustomProgramSupportedGoal[];
  experienceLevel: ExperienceLevel;
  scheduleMode: CustomProgramScheduleMode;
  weekdays: CustomProgramWeekday[];
  availableEquipment: EquipmentToken[];
}

export interface CustomProgramBuildResult {
  config: CustomProgramConfig;
  endDateIso: string;
  generationMode: CustomProgramGenerationMode;
  scheduledCount: number;
  startWeek: number;
  startDateIso: string;
}

export interface CustomProgramFeedback {
  rating: number | null;
  wentWell: string;
  changeNext: string;
  submittedAt: string;
}

export interface StoredCustomProgramRecord extends CustomProgramBuildResult {
  builtAt: string;
  feedback?: CustomProgramFeedback | null;
}

interface ProgramExerciseSpec {
  name: string;
  notes?: string;
  restKind?: "compound" | "isolation";
}

interface WorkoutTemplate {
  label: string;
  muscleGroups: MuscleGroup[];
  exercises: ProgramExerciseSpec[];
  cardioOnly?: boolean;
}

export const CUSTOM_PROGRAM_FREQUENCIES: readonly CustomProgramFrequency[] = [
  2,
  3,
  4,
  5,
  6,
  7,
] as const;

export const CUSTOM_PROGRAM_BADGE_LABEL = "Multi-Month Program";
export const CUSTOM_PROGRAM_DURATION_OPTIONS: readonly CustomProgramDurationWeeks[] = [
  4,
  6,
  8,
  10,
  12,
  14,
  16,
] as const;
export const CUSTOM_PROGRAM_MIN_WEEKS = CUSTOM_PROGRAM_DURATION_OPTIONS[0];
export const CUSTOM_PROGRAM_MAX_WEEKS =
  CUSTOM_PROGRAM_DURATION_OPTIONS[CUSTOM_PROGRAM_DURATION_OPTIONS.length - 1];
export const CUSTOM_PROGRAM_DEFAULT_DURATION_WEEKS: CustomProgramDurationWeeks =
  8;
export const CUSTOM_PROGRAM_LEGACY_DURATION_WEEKS: CustomProgramDurationWeeks =
  10;

export const CUSTOM_PROGRAM_WEEKDAY_LABELS: Record<
  CustomProgramWeekday,
  { short: string; long: string }
> = {
  0: { short: "Sun", long: "Sunday" },
  1: { short: "Mon", long: "Monday" },
  2: { short: "Tue", long: "Tuesday" },
  3: { short: "Wed", long: "Wednesday" },
  4: { short: "Thu", long: "Thursday" },
  5: { short: "Fri", long: "Friday" },
  6: { short: "Sat", long: "Saturday" },
};

const MONDAY_FIRST_WEEKDAYS: readonly CustomProgramWeekday[] = [
  1,
  2,
  3,
  4,
  5,
  6,
  0,
] as const;

export const CUSTOM_PROGRAM_GOAL_OPTIONS: ReadonlyArray<{
  label: string;
  value:
    | CustomProgramSupportedGoal
    | "athletic_ability"
    | "increased_strength"
    | "longevity"
    | "mobility";
  supported: boolean;
}> = [
  { label: "Build Muscle", value: "build_muscle", supported: true },
  { label: "Lose Fat", value: "lose_fat", supported: true },
  { label: "Running", value: "athletic_ability", supported: false },
  { label: "Increased Strength", value: "increased_strength", supported: false },
  { label: "Longevity", value: "longevity", supported: false },
  { label: "Mobility", value: "mobility", supported: false },
];

const CUSTOM_PROGRAM_STORAGE_PREFIX = "@fitfo:custom-program:v1:";

const UNIVERSAL_PLAN_NOTES =
  "Warm up 1–2 sets per exercise. Ask the AI Coach for swaps or form cues anytime.";

const LOWER_1: WorkoutTemplate = {
  label: "Lower 1",
  muscleGroups: ["legs"],
  exercises: [
    { name: "Seated Calf Raise" },
    { name: "Leg Extension" },
    { name: "Hack Squat", restKind: "compound" },
    { name: "Hip Adduction Machine" },
    { name: "Seated Leg Curl" },
  ],
};

const LEGS: WorkoutTemplate = {
  label: "Legs",
  muscleGroups: ["legs"],
  exercises: [
    { name: "Seated Calf Raise" },
    { name: "Leg Extension" },
    { name: "Hack Squat", restKind: "compound" },
    { name: "Hip Adduction Machine" },
    { name: "Seated Leg Curl" },
  ],
};

const PUSH: WorkoutTemplate = {
  label: "Push",
  muscleGroups: ["chest", "shoulders", "arms"],
  exercises: [
    { name: "Machine Chest Press", restKind: "compound" },
    { name: "Incline Machine Chest Press", restKind: "compound" },
    { name: "Machine Tricep Extension" },
    { name: "Tricep Pushdown" },
    { name: "Machine Shoulder Press", restKind: "compound" },
    { name: "Machine Lateral Raise" },
  ],
};

const PULL: WorkoutTemplate = {
  label: "Pull",
  muscleGroups: ["back", "arms"],
  exercises: [
    { name: "Lat Pulldown", restKind: "compound" },
    { name: "Machine Row", restKind: "compound" },
    { name: "Machine Preacher Curl" },
    { name: "Machine Bicep Curl" },
  ],
};

const PROGRAM_TEMPLATES: Record<CustomProgramFrequency, WorkoutTemplate[]> = {
  2: [
    {
      label: "Full Body 1",
      muscleGroups: ["chest", "back", "shoulders", "arms", "legs"],
      exercises: [
        { name: "Machine Shoulder Press", restKind: "compound" },
        { name: "Leg Extensions" },
        { name: "Lat Pulldown", restKind: "compound" },
        { name: "Pec Deck" },
        { name: "Hammer Curl" },
      ],
    },
    {
      label: "Full Body 2",
      muscleGroups: ["chest", "back", "shoulders", "arms", "legs"],
      exercises: [
        { name: "Hack Squat", restKind: "compound" },
        { name: "Incline Machine Chest Press", restKind: "compound" },
        { name: "T-Bar Row", restKind: "compound" },
        { name: "Reverse Pec Deck" },
        { name: "Cable Tricep Extension" },
      ],
    },
  ],
  3: [
    {
      label: "Full Body",
      muscleGroups: ["chest", "back", "shoulders", "arms", "legs"],
      exercises: [
        { name: "Machine Shoulder Press", restKind: "compound" },
        { name: "Leg Extensions" },
        {
          name: "Cable Tricep Extension",
          notes:
            "Use a variation that hits all three heads, such as an overhead rope extension.",
        },
        { name: "SLDL", restKind: "compound" },
        { name: "Lat Pulldown", restKind: "compound" },
        { name: "Pec Deck" },
        { name: "Reverse Pec Deck" },
        { name: "Hammer Curl" },
      ],
    },
    {
      label: "Upper",
      muscleGroups: ["chest", "back", "shoulders", "arms"],
      exercises: [
        { name: "Cable Lateral Raises" },
        { name: "Incline Machine Chest Press", restKind: "compound" },
        { name: "Lat Pulldown", restKind: "compound" },
        { name: "T-Bar Row", restKind: "compound" },
        { name: "Unilateral Cable Extensions" },
        { name: "Preacher Curl" },
      ],
    },
    {
      label: "Lower",
      muscleGroups: ["legs"],
      exercises: [
        { name: "Standing Calf Raises" },
        { name: "Leg Extensions" },
        { name: "Hack Squat", restKind: "compound" },
        { name: "Adductor Machine" },
        { name: "Seated Hamstring Curls" },
      ],
    },
  ],
  4: [
    {
      label: "Upper 1",
      muscleGroups: ["chest", "back", "shoulders", "arms"],
      exercises: [
        { name: "Cable Lateral Raises" },
        { name: "Pec Deck" },
        { name: "Wide-Grip Lat Pulldown", restKind: "compound" },
        { name: "T-Bar Row", restKind: "compound" },
        { name: "Cable Extensions" },
        { name: "Preacher Curl" },
        { name: "Hammer Curl" },
      ],
    },
    LOWER_1,
    {
      label: "Upper 2",
      muscleGroups: ["chest", "back", "shoulders", "arms"],
      exercises: [
        {
          name: "Machine Shoulder Press",
          notes: "Use a full range with a front and side delt focus.",
          restKind: "compound",
        },
        { name: "Pec Deck" },
        { name: "Reverse Pec Deck" },
        { name: "JM Press", restKind: "compound" },
        { name: "Wide-Grip Lat Pulldown", restKind: "compound" },
        { name: "Cable Extensions" },
        { name: "Preacher Curl" },
      ],
    },
    { ...LOWER_1, label: "Lower 2" },
  ],
  5: [
    PUSH,
    PULL,
    LEGS,
    {
      label: "Upper",
      muscleGroups: ["chest", "back", "shoulders", "arms"],
      exercises: [
        { name: "Cable Lateral Raises" },
        { name: "Pec Deck" },
        { name: "Wide-Grip Lat Pulldown", restKind: "compound" },
        { name: "T-Bar Row", restKind: "compound" },
        { name: "Cable Extensions" },
        { name: "Preacher Curl" },
        { name: "Hammer Curl" },
      ],
    },
    { ...LEGS, label: "Lower" },
  ],
  6: [
    { ...PUSH, label: "Push 1" },
    { ...PULL, label: "Pull 1" },
    { ...LEGS, label: "Legs 1" },
    { ...PUSH, label: "Push 2" },
    { ...PULL, label: "Pull 2" },
    { ...LEGS, label: "Legs 2" },
  ],
  7: [
    PUSH,
    PULL,
    LEGS,
    PUSH,
    PULL,
    LEGS,
    {
      label: "Cardio",
      muscleGroups: [],
      cardioOnly: true,
      exercises: [
        {
          name: "Steady-State Cardio",
          notes:
            "Use Stairmaster, incline treadmill, or stationary bike. Stay at 130-140 bpm; extend from 30 to 45 minutes if desired.",
          restKind: "isolation",
        },
      ],
    },
  ],
};

export function getDefaultProgramWeekdays(
  frequency: CustomProgramFrequency,
): CustomProgramWeekday[] {
  switch (frequency) {
    case 2:
      return [1, 4];
    case 3:
      return [1, 4, 6];
    case 4:
      return [1, 2, 4, 6];
    case 5:
      return [1, 2, 3, 5, 6];
    case 6:
      return [1, 2, 3, 5, 6, 0];
    case 7:
      return [1, 2, 3, 4, 5, 6, 0];
    default:
      return [1, 2, 4, 6];
  }
}

export function sortProgramWeekdays(
  weekdays: readonly CustomProgramWeekday[],
): CustomProgramWeekday[] {
  const unique = Array.from(new Set(weekdays));
  return MONDAY_FIRST_WEEKDAYS.filter((day) => unique.includes(day));
}

export function formatProgramWeekdayList(
  weekdays: readonly CustomProgramWeekday[],
): string {
  return sortProgramWeekdays(weekdays)
    .map((day) => CUSTOM_PROGRAM_WEEKDAY_LABELS[day].short)
    .join(" / ");
}

export function formatProgramScheduleLabel(
  config: Pick<CustomProgramConfig, "scheduleMode" | "weekdays" | "frequency">,
): string {
  if (config.scheduleMode === "flexible") {
    return `Flexible · ${config.frequency} days/week`;
  }
  return formatProgramWeekdayList(config.weekdays);
}

export function formatProgramScheduleReviewLabel(
  config: Pick<CustomProgramConfig, "scheduleMode" | "weekdays" | "frequency">,
): string {
  if (config.scheduleMode === "flexible") {
    return "Flexible days";
  }
  return formatProgramWeekdayList(config.weekdays);
}

export interface ProgramTrainingWeekDayPreview {
  weekday: CustomProgramWeekday;
  dayShort: string;
  sessionLabel: string;
  isRest: boolean;
}

export function getProgramTrainingWeekPreview(
  config: Pick<CustomProgramConfig, "frequency" | "scheduleMode" | "weekdays">,
): ProgramTrainingWeekDayPreview[] {
  const templates = PROGRAM_TEMPLATES[config.frequency];
  const trainingDays = new Set<CustomProgramWeekday>();

  if (config.scheduleMode === "flexible") {
    for (const weekday of MONDAY_FIRST_WEEKDAYS.slice(0, config.frequency)) {
      trainingDays.add(weekday);
    }
  } else {
    for (const weekday of sortProgramWeekdays(config.weekdays)) {
      trainingDays.add(weekday);
    }
  }

  const orderedTrainingDays = MONDAY_FIRST_WEEKDAYS.filter((day) =>
    trainingDays.has(day),
  );

  return MONDAY_FIRST_WEEKDAYS.map((weekday) => {
    const isRest = !trainingDays.has(weekday);
    if (isRest) {
      return {
        weekday,
        dayShort: CUSTOM_PROGRAM_WEEKDAY_LABELS[weekday].short.toUpperCase(),
        sessionLabel: "Rest",
        isRest: true,
      };
    }

    const sessionIndex = orderedTrainingDays.indexOf(weekday);
    const template = templates[sessionIndex % templates.length];
    return {
      weekday,
      dayShort: CUSTOM_PROGRAM_WEEKDAY_LABELS[weekday].short.toUpperCase(),
      sessionLabel: template.label,
      isRest: false,
    };
  });
}

export function getProgramSplitLabel(frequency: CustomProgramFrequency): string {
  switch (frequency) {
    case 2:
      return "Full Body x 2";
    case 3:
      return "Full Body / Upper / Lower";
    case 4:
      return "Upper / Lower / Upper / Lower";
    case 5:
      return "Push / Pull / Legs / Upper / Lower";
    case 6:
      return "Push / Pull / Legs x 2";
    case 7:
      return "Push / Pull / Legs x 2 / Cardio";
    default:
      return "Custom Program";
  }
}

export function isCustomProgramSupportedGoal(
  value: string,
): value is CustomProgramSupportedGoal {
  return value === "build_muscle" || value === "lose_fat";
}

export function getSupportedProgramGoalsFromOnboarding(
  goals: readonly OnboardingGoal[] | null | undefined,
): CustomProgramSupportedGoal[] {
  const next: CustomProgramSupportedGoal[] = [];
  if (goals?.includes("build_muscle")) {
    next.push("build_muscle");
  }
  if (goals?.includes("lose_fat")) {
    next.push("lose_fat");
  }
  return next;
}

export function isCustomProgramDurationWeeks(
  value: number | null | undefined,
): value is CustomProgramDurationWeeks {
  return CUSTOM_PROGRAM_DURATION_OPTIONS.includes(
    value as CustomProgramDurationWeeks,
  );
}

export function coerceCustomProgramDurationWeeks(
  value: number | null | undefined,
  fallback: CustomProgramDurationWeeks = CUSTOM_PROGRAM_DEFAULT_DURATION_WEEKS,
): CustomProgramDurationWeeks {
  return isCustomProgramDurationWeeks(value) ? value : fallback;
}

export function getCustomProgramDurationOptions(
  minimumWeeks: number = CUSTOM_PROGRAM_MIN_WEEKS,
): CustomProgramDurationWeeks[] {
  return CUSTOM_PROGRAM_DURATION_OPTIONS.filter(
    (durationWeeks) => durationWeeks >= minimumWeeks,
  );
}

export function validateCustomProgramConfig(
  config: CustomProgramConfig,
): string | null {
  if (!isCustomProgramDurationWeeks(config.durationWeeks)) {
    return `Choose a program length from ${CUSTOM_PROGRAM_MIN_WEEKS} to ${CUSTOM_PROGRAM_MAX_WEEKS} weeks.`;
  }
  if (!CUSTOM_PROGRAM_FREQUENCIES.includes(config.frequency)) {
    return "Choose a weekly frequency from 2 to 7 days.";
  }
  if (!config.goals.includes("build_muscle")) {
    return "Muscle Building is required for this program. Add it to continue, or check back soon for fat-loss-only programming.";
  }
  if (config.availableEquipment.length === 0) {
    return "Select the equipment you have access to.";
  }
  if (config.scheduleMode === "flexible") {
    return null;
  }
  if (config.weekdays.length !== config.frequency) {
    return `Pick exactly ${config.frequency} training days.`;
  }
  return null;
}

function getCustomProgramStorageKey(userId: string) {
  return `${CUSTOM_PROGRAM_STORAGE_PREFIX}${userId}`;
}

export function resolveProgramEquipment(
  config?: Partial<CustomProgramConfig> | null,
  profileEquipment?: readonly string[] | null,
): EquipmentToken[] {
  const fromConfig = normalizeEquipmentList(config?.availableEquipment);
  if (fromConfig.length > 0) {
    return fromConfig;
  }
  const fromProfile = normalizeEquipmentList(profileEquipment);
  if (fromProfile.length > 0) {
    return fromProfile;
  }
  return [...DEFAULT_AVAILABLE_EQUIPMENT];
}

export async function readStoredCustomProgramRecord(
  userId: string,
): Promise<StoredCustomProgramRecord | null> {
  try {
    const raw = await AsyncStorage.getItem(getCustomProgramStorageKey(userId));
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as StoredCustomProgramRecord;
    if (!parsed?.config || !parsed.startDateIso || !parsed.endDateIso) {
      return null;
    }
    parsed.config = {
      ...parsed.config,
      durationWeeks: coerceCustomProgramDurationWeeks(
        parsed.config.durationWeeks,
        CUSTOM_PROGRAM_LEGACY_DURATION_WEEKS,
      ),
      availableEquipment: resolveProgramEquipment(parsed.config),
    };
    return parsed;
  } catch {
    return null;
  }
}

export async function storeCustomProgramRecord(
  userId: string,
  record: StoredCustomProgramRecord,
): Promise<void> {
  await AsyncStorage.setItem(
    getCustomProgramStorageKey(userId),
    JSON.stringify(record),
  );
}

export async function deleteStoredCustomProgramRecord(userId: string): Promise<void> {
  await AsyncStorage.removeItem(getCustomProgramStorageKey(userId));
}

function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getNextProgramDates(
  weekdays: readonly CustomProgramWeekday[],
  count: number,
  startDate: Date,
): string[] {
  const orderedWeekdays = sortProgramWeekdays(weekdays);
  const dates: string[] = [];
  const cursor = new Date(startDate);
  cursor.setHours(0, 0, 0, 0);

  while (dates.length < count) {
    const weekday = cursor.getDay() as CustomProgramWeekday;
    if (orderedWeekdays.includes(weekday)) {
      dates.push(toIsoDate(cursor));
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return dates;
}

function getFlexibleProgramDates(
  frequency: CustomProgramFrequency,
  count: number,
  startDate: Date,
): string[] {
  const dates: string[] = [];
  const cursor = new Date(startDate);
  cursor.setHours(0, 0, 0, 0);
  const interval = 7 / frequency;
  let offset = 0;

  while (dates.length < count) {
    const next = new Date(cursor);
    next.setDate(cursor.getDate() + Math.round(offset));
    dates.push(toIsoDate(next));
    offset += interval;
  }

  return dates;
}

function restSecondsForExercise(_spec: ProgramExerciseSpec): number {
  return DEFAULT_REST_BETWEEN_SETS_SEC;
}

function strengthExercise(spec: ProgramExerciseSpec): WorkoutExercise {
  const notes = [
    "Target 6-8 reps for each working set.",
    spec.notes,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    name: spec.name,
    sets: 2,
    reps: 8,
    duration_sec: null,
    rest_sec: restSecondsForExercise(spec),
    notes,
  };
}

function fatLossCardioExercise(
  availableEquipment: EquipmentToken[] = DEFAULT_AVAILABLE_EQUIPMENT,
): WorkoutExercise {
  if (availableEquipment.includes("machine")) {
    return {
      name: "Stairmaster",
      sets: null,
      reps: null,
      duration_sec: 20 * 60,
      rest_sec: null,
      notes:
        "Keep heart rate at 130-140 bpm. Alternatives: stationary cycling or a 12% incline treadmill walk for the same 20 minutes and heart-rate target.",
    };
  }

  return {
    name: "Jump Rope",
    sets: null,
    reps: null,
    duration_sec: 20 * 60,
    rest_sec: null,
    notes:
      "Keep heart rate at 130-140 bpm. Brisk walking, marching in place, or bodyweight cardio circuits work too.",
  };
}

function dedicatedCardioExercise(spec: ProgramExerciseSpec): WorkoutExercise {
  return {
    name: spec.name,
    sets: null,
    reps: null,
    duration_sec: 30 * 60,
    rest_sec: null,
    notes:
      spec.notes ||
      "Keep heart rate at 130-140 bpm. Stairmaster, incline treadmill, or stationary bike all work.",
  };
}

function findCatalogReplacementForEquipment(
  spec: ProgramExerciseSpec,
  template: WorkoutTemplate,
  availableEquipment: EquipmentToken[],
  excludeNames: readonly string[],
): ProgramExerciseSpec | null {
  const source = matchCatalogExercise(spec.name);
  const coarseGroup =
    source?.coarseGroup ??
    (template.muscleGroups.includes("legs")
      ? "legs"
      : template.muscleGroups[0] ?? "chest");

  const candidates = getCatalogExercises().filter((entry) => {
    if (excludeNames.some((name) => name.toLowerCase() === entry.name.toLowerCase())) {
      return false;
    }
    if (entry.coarseGroup !== coarseGroup) {
      return false;
    }
    return exerciseFitsAvailableEquipment(entry.equipment, availableEquipment);
  });

  if (candidates.length === 0) {
    return null;
  }

  const ranked = [...candidates].sort((left, right) => {
    let leftScore = 0;
    let rightScore = 0;
    if (source) {
      if (left.movement === source.movement) leftScore += 2;
      if (right.movement === source.movement) rightScore += 2;
    } else if (spec.restKind === "compound") {
      if (left.movement === "compound") leftScore += 2;
      if (right.movement === "compound") rightScore += 2;
    }
    return rightScore - leftScore || left.name.localeCompare(right.name);
  });

  return {
    ...spec,
    name: ranked[0]!.name,
  };
}

function adaptExerciseForEquipment(
  spec: ProgramExerciseSpec,
  template: WorkoutTemplate,
  availableEquipment: EquipmentToken[],
  alreadyChosen: readonly string[] = [],
): ProgramExerciseSpec {
  const entry = matchCatalogExercise(spec.name);
  if (
    !entry ||
    exerciseFitsAvailableEquipment(entry.equipment, availableEquipment)
  ) {
    return spec;
  }

  // Exclude the original template names AND anything already picked for earlier
  // slots this day, so a limited-equipment day can't collapse into the same
  // fallback exercise repeated (e.g. every failed machine swap resolving to
  // "Clamshell", giving 4× clamshells on Leg day).
  const excludeNames = [
    ...template.exercises.map((exercise) => exercise.name),
    ...alreadyChosen,
  ];
  const recommendations = getExerciseSwapRecommendations(spec.name, {
    equipment: availableEquipment,
    muscleGroups: template.muscleGroups,
    workoutType: template.cardioOnly ? "cardio" : "hypertrophy",
    excludeNames,
  });

  const replacement = recommendations.find((candidate) => {
    const candidateEntry = matchCatalogExercise(candidate.name);
    return (
      candidateEntry &&
      exerciseFitsAvailableEquipment(
        candidateEntry.equipment,
        availableEquipment,
      )
    );
  });

  if (replacement) {
    return {
      ...spec,
      name: replacement.name,
    };
  }

  const catalogReplacement = findCatalogReplacementForEquipment(
    spec,
    template,
    availableEquipment,
    excludeNames,
  );
  if (catalogReplacement) {
    return catalogReplacement;
  }

  return spec;
}

function adaptTemplateForEquipment(
  template: WorkoutTemplate,
  availableEquipment: EquipmentToken[],
): WorkoutTemplate {
  if (availableEquipment.length === 0) {
    return template;
  }
  // Adapt slots sequentially, threading the names chosen so far so replacements
  // stay distinct across the day instead of every slot independently resolving
  // to the same limited-equipment fallback.
  const chosen: string[] = [];
  const exercises = template.exercises.map((spec) => {
    const adapted = adaptExerciseForEquipment(
      spec,
      template,
      availableEquipment,
      chosen,
    );
    chosen.push(adapted.name);
    return adapted;
  });
  return {
    ...template,
    exercises,
  };
}

function equipmentForTemplate(
  template: WorkoutTemplate,
  includesFatLossCardio: boolean,
  availableEquipment: EquipmentToken[],
): string[] {
  const equipment = new Set<EquipmentToken>();

  for (const spec of template.exercises) {
    const entry = matchCatalogExercise(spec.name);
    for (const token of entry?.equipment ?? []) {
      const normalized = normalizeEquipmentList([token])[0];
      if (normalized) {
        equipment.add(normalized);
      }
    }
  }

  if (equipment.size === 0 && !template.cardioOnly) {
    for (const token of availableEquipment) {
      equipment.add(token);
    }
  }

  if (template.cardioOnly || includesFatLossCardio) {
    equipment.add("bodyweight");
  }

  return [...equipment];
}

function buildWorkoutPlan(
  template: WorkoutTemplate,
  config: CustomProgramConfig,
): WorkoutPlan {
  const adaptedTemplate = adaptTemplateForEquipment(
    template,
    config.availableEquipment,
  );
  const includesFatLossCardio =
    config.goals.includes("lose_fat") && !adaptedTemplate.cardioOnly;
  const exercises = adaptedTemplate.cardioOnly
    ? adaptedTemplate.exercises.map(dedicatedCardioExercise)
    : adaptedTemplate.exercises.map(strengthExercise);
  const blocks = [
    {
      name: adaptedTemplate.cardioOnly ? "Cardio" : adaptedTemplate.label,
      exercises,
    },
  ];

  if (includesFatLossCardio) {
    blocks.push({
      name: "Fat Loss Cardio",
      exercises: [fatLossCardioExercise(config.availableEquipment)],
    });
  }

  const goalLabel = config.goals.includes("lose_fat")
    ? "Muscle Building + Fat Loss"
    : "Muscle Building";

  return {
    title: `Fitfo ${adaptedTemplate.label}`,
    workout_type: adaptedTemplate.cardioOnly ? "cardio" : "hypertrophy",
    muscle_groups: adaptedTemplate.muscleGroups,
    equipment: equipmentForTemplate(
      adaptedTemplate,
      includesFatLossCardio,
      config.availableEquipment,
    ),
    blocks,
    notes: `${UNIVERSAL_PLAN_NOTES}\nProgram goal: ${goalLabel}.`,
  };
}

function describeWorkout(template: WorkoutTemplate, config: CustomProgramConfig) {
  if (template.cardioOnly) {
    return "Dedicated steady-state cardio day for your multi-month custom program.";
  }
  if (config.goals.includes("lose_fat")) {
    return "Hypertrophy session with a 20-minute fat-loss cardio finisher.";
  }
  return "Hypertrophy session from your multi-month custom program.";
}

export function getProgramCurrentWeek(
  record:
    | Pick<StoredCustomProgramRecord, "config" | "startDateIso">
    | null
    | undefined,
  now: Date = new Date(),
): number {
  if (!record?.startDateIso) {
    return 1;
  }
  const startMs = Date.parse(`${record.startDateIso}T00:00:00`);
  if (!Number.isFinite(startMs)) {
    return 1;
  }
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const elapsedDays = Math.max(
    0,
    Math.floor((today.getTime() - startMs) / (1000 * 60 * 60 * 24)),
  );
  const durationWeeks = coerceCustomProgramDurationWeeks(
    record.config?.durationWeeks,
    CUSTOM_PROGRAM_LEGACY_DURATION_WEEKS,
  );
  return Math.max(
    1,
    Math.min(durationWeeks, Math.floor(elapsedDays / 7) + 1),
  );
}

export function buildCustomProgramScheduledWorkouts(
  config: CustomProgramConfig,
  options?: {
    existingProgram?: StoredCustomProgramRecord | null;
    generationMode?: CustomProgramGenerationMode;
    startDate?: Date;
  },
): ScheduledWorkoutCreateRequest[] {
  const validation = validateCustomProgramConfig(config);
  if (validation) {
    throw new Error(validation);
  }

  const templates = PROGRAM_TEMPLATES[config.frequency];
  const generationMode = options?.generationMode ?? "restart";
  const startWeek =
    generationMode === "update"
      ? getProgramCurrentWeek(options?.existingProgram, options?.startDate)
      : 1;
  if (startWeek > config.durationWeeks) {
    throw new Error(
      `Your program is already in Week ${startWeek}. Choose ${startWeek} or more weeks.`,
    );
  }
  const weeksToSchedule = config.durationWeeks - startWeek + 1;
  const count = config.frequency * weeksToSchedule;
  const startDate = options?.startDate ?? new Date();
  const dates =
    config.scheduleMode === "flexible"
      ? getFlexibleProgramDates(config.frequency, count, startDate)
      : getNextProgramDates(config.weekdays, count, startDate);

  return dates.map((scheduledFor, index) => {
    const template = templates[index % templates.length];
    const plan = buildWorkoutPlan(template, config);
    const exerciseCount = plan.blocks.reduce(
      (total, block) => total + block.exercises.length,
      0,
    );
    const week = Math.floor(index / config.frequency) + startWeek;

    return {
      scheduled_for: scheduledFor,
      scheduled_time_minutes: DEFAULT_SCHEDULE_TIME_MINUTES,
      title: `Fitfo ${template.label}`,
      description: describeWorkout(template, config),
      meta_left:
        exerciseCount === 1 ? "1 exercise" : `${exerciseCount} exercises`,
      meta_right: `Week ${week} of ${config.durationWeeks}`,
      badge_label: CUSTOM_PROGRAM_BADGE_LABEL,
      workout_plan: plan,
    };
  });
}

export function createCustomProgramBuildResult(
  config: CustomProgramConfig,
  requests: readonly ScheduledWorkoutCreateRequest[],
  options?: {
    existingProgram?: StoredCustomProgramRecord | null;
    generationMode?: CustomProgramGenerationMode;
    startDate?: Date;
  },
): CustomProgramBuildResult {
  const generationMode = options?.generationMode ?? "restart";
  const startDateIso =
    generationMode === "update" && options?.existingProgram?.startDateIso
      ? options.existingProgram.startDateIso
      : requests[0]?.scheduled_for ?? toIsoDate(new Date());
  const endDateIso =
    requests[requests.length - 1]?.scheduled_for ?? startDateIso;
  const startWeek =
    generationMode === "update"
      ? getProgramCurrentWeek(options?.existingProgram, options?.startDate)
      : 1;
  return {
    config,
    endDateIso,
    generationMode,
    scheduledCount: requests.length,
    startWeek,
    startDateIso,
  };
}

export function isStoredProgramFeedbackDue(
  record: StoredCustomProgramRecord | null,
  now: Date = new Date(),
): boolean {
  if (!record || record.feedback?.submittedAt) {
    return false;
  }
  const endMs = Date.parse(`${record.endDateIso}T23:59:59`);
  return Number.isFinite(endMs) && now.getTime() > endMs;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return isoDate;
  }
  const [, year, month, day] = match;
  const next = new Date(
    Number.parseInt(year, 10),
    Number.parseInt(month, 10) - 1,
    Number.parseInt(day, 10),
    0,
    0,
    0,
    0,
  );
  next.setDate(next.getDate() + days);
  return toIsoDate(next);
}

export function daysBetweenIsoDates(fromIso: string, toIso: string): number {
  const matchFrom = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromIso.trim());
  const matchTo = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toIso.trim());
  if (!matchFrom || !matchTo) {
    return 0;
  }
  const from = new Date(
    Number.parseInt(matchFrom[1], 10),
    Number.parseInt(matchFrom[2], 10) - 1,
    Number.parseInt(matchFrom[3], 10),
    0,
    0,
    0,
    0,
  );
  const to = new Date(
    Number.parseInt(matchTo[1], 10),
    Number.parseInt(matchTo[2], 10) - 1,
    Number.parseInt(matchTo[3], 10),
    0,
    0,
    0,
    0,
  );
  return Math.round((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
}

export interface CustomProgramTailShiftUpdate {
  id: string;
  scheduled_for: string;
}

/** Push later custom-program sessions forward when one session moves later. */
export function getCustomProgramTailShiftUpdates(
  rows: readonly ScheduledWorkoutRecord[],
  movedWorkoutId: string,
  originalDateIso: string,
  targetDateIso: string,
): CustomProgramTailShiftUpdate[] {
  const dayDelta = daysBetweenIsoDates(originalDateIso, targetDateIso);
  if (dayDelta <= 0) {
    return [];
  }

  return rows
    .filter(
      (row) =>
        row.badge_label === CUSTOM_PROGRAM_BADGE_LABEL &&
        row.status === "scheduled" &&
        row.id !== movedWorkoutId &&
        row.scheduled_for > originalDateIso,
    )
    .map((row) => ({
      id: row.id,
      scheduled_for: addDaysToIsoDate(row.scheduled_for, dayDelta),
    }));
}

export function isCustomProgramScheduledWorkout(
  badgeLabel: string | null | undefined,
): boolean {
  return badgeLabel === CUSTOM_PROGRAM_BADGE_LABEL;
}
