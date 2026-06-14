import type {
  CompletedWorkoutRecord,
  SavedRoutinePreview,
  WorkoutPlan,
} from "../types";

export type WorkoutSplitKind =
  | "push"
  | "pull"
  | "legs"
  | "upper"
  | "lower"
  | "full body";

export interface NextSessionRecommendation {
  splitKind: WorkoutSplitKind;
  title: string;
  headline: string;
  subtitle: string;
  routinePreview: SavedRoutinePreview | null;
}

const SPLIT_LABELS: Record<WorkoutSplitKind, string> = {
  push: "Push",
  pull: "Pull",
  legs: "Legs",
  upper: "Upper",
  lower: "Lower",
  "full body": "Full body",
};

function splitPattern(kind: WorkoutSplitKind): RegExp {
  if (kind === "full body") {
    return /\bfull[-\s]?body\b/i;
  }
  return new RegExp(`\\b${kind}\\b`, "i");
}

function planMatchesSplitKind(
  plan: WorkoutPlan | null | undefined,
  kind: WorkoutSplitKind,
): boolean {
  const planType = plan?.workout_type?.trim().toLowerCase();
  return planType === kind;
}

function titleMatchesSplitKind(title: string, kind: WorkoutSplitKind): boolean {
  return splitPattern(kind).test(title.trim());
}

export function getWorkoutSplitKind(
  record: Pick<CompletedWorkoutRecord, "title" | "workout_plan">,
): WorkoutSplitKind | null {
  const planType = record.workout_plan?.workout_type?.trim().toLowerCase();
  if (
    planType === "push" ||
    planType === "pull" ||
    planType === "legs" ||
    planType === "upper" ||
    planType === "lower" ||
    planType === "full body"
  ) {
    return planType;
  }

  const title = record.title?.trim() ?? "";
  const kinds: WorkoutSplitKind[] = [
    "push",
    "pull",
    "legs",
    "upper",
    "lower",
    "full body",
  ];
  for (const kind of kinds) {
    if (titleMatchesSplitKind(title, kind)) {
      return kind;
    }
  }

  return null;
}

export function getRecommendedNextSplitKind(
  current: WorkoutSplitKind | null,
): WorkoutSplitKind | null {
  switch (current) {
    case "push":
      return "pull";
    case "pull":
      return "legs";
    case "legs":
      return "push";
    case "upper":
      return "lower";
    case "lower":
      return "upper";
    default:
      return null;
  }
}

export function splitKindLabel(kind: WorkoutSplitKind): string {
  return SPLIT_LABELS[kind];
}

function routineMatchesSplitKind(
  routine: Pick<SavedRoutinePreview, "title" | "workoutPlan">,
  kind: WorkoutSplitKind,
): boolean {
  if (planMatchesSplitKind(routine.workoutPlan, kind)) {
    return true;
  }
  return titleMatchesSplitKind(routine.title ?? "", kind);
}

export function findRoutineForSplitKind(
  kind: WorkoutSplitKind,
  savedWorkouts: readonly SavedRoutinePreview[],
): SavedRoutinePreview | null {
  return (
    savedWorkouts.find((routine) => routineMatchesSplitKind(routine, kind)) ??
    null
  );
}

export function buildNextSessionRecommendation(args: {
  completedWorkout: CompletedWorkoutRecord;
  savedWorkouts: readonly SavedRoutinePreview[];
}): NextSessionRecommendation | null {
  const currentKind = getWorkoutSplitKind(args.completedWorkout);
  const nextKind = getRecommendedNextSplitKind(currentKind);
  if (!nextKind) {
    return null;
  }

  const routinePreview = findRoutineForSplitKind(nextKind, args.savedWorkouts);
  const nextLabel = splitKindLabel(nextKind);
  const currentLabel = currentKind ? splitKindLabel(currentKind) : null;

  const subtitle = currentLabel
    ? `You just did ${currentLabel} — ${nextLabel} is up next.`
    : `${nextLabel} is a smart follow-up.`;

  return {
    splitKind: nextKind,
    title: routinePreview?.title ?? `${nextLabel} day`,
    headline: `Recommended: ${nextLabel}`,
    subtitle,
    routinePreview,
  };
}
