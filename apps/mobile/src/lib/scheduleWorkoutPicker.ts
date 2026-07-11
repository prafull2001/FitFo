import { createEmptyCustomWorkoutPlan } from "./fitfo";
import {
  generateQuickStartWorkout,
  QUICK_START_WORKOUT_FOCUSES,
  summarizeQuickStartWorkout,
} from "./quickStart/workoutGenerator";
import type { WorkoutPlan } from "../types";

export interface ScheduleWorkoutTarget {
  id: string;
  title: string;
  description: string | null;
  workoutId: string | null;
  jobId: string | null;
  sourceUrl: string | null;
  workoutPlan: WorkoutPlan | null;
  metaLeft: string;
  metaRight: string;
  badgeLabel: string | null;
  thumbnailUrl?: string | null;
  savedWorkoutId: string | null;
  scheduledWorkoutId?: string | null;
  initialScheduledFor?: string | null;
  initialScheduledTimeMinutes?: number | null;
  mode?: "schedule" | "reschedule" | "repeat";
}

export const SCHEDULE_TEMPLATE_ID_PREFIX = "__template__";
export const QUICK_START_SCHEDULE_ID = "__quick_start__";

export type ScheduleWorkoutCategory = "all" | "template" | "saved" | "past";

export const SCHEDULE_WORKOUT_FILTERS: readonly {
  id: ScheduleWorkoutCategory;
  label: string;
}[] = [
  { id: "all", label: "All" },
  { id: "template", label: "Templates" },
  { id: "saved", label: "Saved" },
  { id: "past", label: "Past" },
] as const;

export function buildQuickStartScheduleTarget(): ScheduleWorkoutTarget {
  return {
    id: QUICK_START_SCHEDULE_ID,
    title: "Custom",
    description: "Start blank and add exercises later.",
    workoutId: null,
    jobId: null,
    sourceUrl: null,
    workoutPlan: createEmptyCustomWorkoutPlan("Custom workout"),
    metaLeft: "Blank workout",
    metaRight: "",
    badgeLabel: null,
    savedWorkoutId: null,
    mode: "schedule",
  };
}

export function buildTemplateScheduleTargets(): ScheduleWorkoutTarget[] {
  return QUICK_START_WORKOUT_FOCUSES.map((focus) => {
    const generated = generateQuickStartWorkout({ workoutType: focus.id });
    const summary = summarizeQuickStartWorkout(generated);
    return {
      id: `${SCHEDULE_TEMPLATE_ID_PREFIX}${focus.id}`,
      title: focus.label,
      description: generated.plan.notes,
      workoutId: null,
      jobId: null,
      sourceUrl: null,
      workoutPlan: generated.plan,
      metaLeft: `${summary.exerciseCount} exercises`,
      metaRight: `~${summary.estimatedMinutes} min`,
      badgeLabel: "Template",
      savedWorkoutId: null,
      mode: "schedule",
    };
  });
}

export function mergeScheduleChoices(
  past: ScheduleWorkoutTarget[],
  saved: ScheduleWorkoutTarget[],
): ScheduleWorkoutTarget[] {
  const merged: ScheduleWorkoutTarget[] = [];
  const seen = new Set<string>();

  for (const option of [...past, ...saved]) {
    const key = option.savedWorkoutId
      ? `saved:${option.savedWorkoutId}`
      : option.title.trim().toLowerCase();
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push(option);
  }

  return merged;
}

export function getScheduleOptionCategory(
  option: ScheduleWorkoutTarget,
  pastOptions: ScheduleWorkoutTarget[],
): Exclude<ScheduleWorkoutCategory, "all"> {
  if (
    option.id.startsWith(SCHEDULE_TEMPLATE_ID_PREFIX) ||
    option.id === QUICK_START_SCHEDULE_ID
  ) {
    return "template";
  }
  if (pastOptions.some((pastOption) => scheduleTargetsMatch(pastOption, option))) {
    return "past";
  }
  return "saved";
}

export function scheduleTargetsMatch(
  left: ScheduleWorkoutTarget,
  right: ScheduleWorkoutTarget,
): boolean {
  if (left.id === right.id) {
    return true;
  }
  if (left.savedWorkoutId && left.savedWorkoutId === right.savedWorkoutId) {
    return true;
  }
  if (
    left.title.trim().toLowerCase() === right.title.trim().toLowerCase() &&
    left.workoutId &&
    left.workoutId === right.workoutId
  ) {
    return true;
  }
  return false;
}

function countExercises(plan: ScheduleWorkoutTarget["workoutPlan"]): number {
  if (!plan?.blocks) {
    return 0;
  }
  return plan.blocks.reduce(
    (total, block) => total + block.exercises.length,
    0,
  );
}

export function formatScheduleChoiceMeta(
  option: ScheduleWorkoutTarget,
  pastOptions: ScheduleWorkoutTarget[],
): string {
  const category = getScheduleOptionCategory(option, pastOptions);
  const exerciseCount = countExercises(option.workoutPlan);

  if (option.id === QUICK_START_SCHEDULE_ID) {
    return "Blank workout";
  }

  if (category === "template") {
    if (option.metaRight?.trim()) {
      return `${option.metaLeft} · ${option.metaRight}`;
    }
    return option.metaLeft || "Generated template";
  }

  if (category === "past") {
    if (exerciseCount > 0) {
      return `Past session · ${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`;
    }
    return "Past session";
  }

  const sourceLabel = option.metaLeft?.trim() || "Saved";
  if (exerciseCount > 0) {
    return `${sourceLabel} · ${exerciseCount} ${exerciseCount === 1 ? "exercise" : "exercises"}`;
  }
  if (option.metaRight?.trim()) {
    return `${sourceLabel} · ${option.metaRight}`;
  }
  return sourceLabel;
}

export function scheduleOptionSearchText(option: ScheduleWorkoutTarget): string {
  const muscleGroups = option.workoutPlan?.muscle_groups?.join(" ") ?? "";
  return [
    option.title,
    option.description,
    option.metaLeft,
    option.metaRight,
    option.badgeLabel,
    muscleGroups,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export function filterScheduleChoices(input: {
  choices: ScheduleWorkoutTarget[];
  pastOptions: ScheduleWorkoutTarget[];
  query: string;
  category: ScheduleWorkoutCategory;
}): ScheduleWorkoutTarget[] {
  const normalizedQuery = input.query.trim().toLowerCase();

  return input.choices.filter((option) => {
    const optionCategory = getScheduleOptionCategory(option, input.pastOptions);
    if (input.category !== "all" && optionCategory !== input.category) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    return scheduleOptionSearchText(option).includes(normalizedQuery);
  });
}

export function countScheduleChoicesByCategory(
  choices: ScheduleWorkoutTarget[],
  pastOptions: ScheduleWorkoutTarget[],
): Record<Exclude<ScheduleWorkoutCategory, "all">, number> {
  return choices.reduce(
    (counts, option) => {
      const category = getScheduleOptionCategory(option, pastOptions);
      counts[category] += 1;
      return counts;
    },
    { template: 0, saved: 0, past: 0 },
  );
}
