import { normalizeExerciseForAnalytics, type StrMuscleGroup } from "./strengthAnalytics";
import type { ActiveExercisePreview } from "../types";

export type ShareRadarGroup =
  | "Back"
  | "Legs"
  | "Chest"
  | "Arms"
  | "Core"
  | "Shoulders";

export const SHARE_RADAR_GROUPS: readonly ShareRadarGroup[] = [
  "Back",
  "Legs",
  "Chest",
  "Arms",
  "Core",
  "Shoulders",
] as const;

const BODY_SLUGS_BY_GROUP: Record<ShareRadarGroup, string[]> = {
  Chest: ["chest"],
  Back: ["upper-back", "lower-back", "trapezius"],
  Shoulders: ["deltoids"],
  Arms: ["biceps", "triceps", "forearm"],
  Legs: ["quadriceps", "hamstring", "glutes", "calves"],
  Core: ["abs", "obliques"],
};

function mapAnalyticsGroup(group: StrMuscleGroup): ShareRadarGroup | null {
  switch (group) {
    case "Chest":
      return "Chest";
    case "Back":
      return "Back";
    case "Shoulders":
      return "Shoulders";
    case "Arms":
      return "Arms";
    case "Legs":
      return "Legs";
    case "Core":
      return "Core";
    default:
      return null;
  }
}

export interface WorkoutMuscleShareData {
  radarValues: Record<ShareRadarGroup, number>;
  bodySlugs: string[];
}

export function buildWorkoutMuscleShareData(
  exercises: readonly ActiveExercisePreview[],
): WorkoutMuscleShareData {
  const counts: Record<ShareRadarGroup, number> = {
    Back: 0,
    Legs: 0,
    Chest: 0,
    Arms: 0,
    Core: 0,
    Shoulders: 0,
  };

  for (const exercise of exercises) {
    let completedSets = 0;
    for (const set of exercise.sets) {
      if (set.completed && !set.skipped) {
        completedSets += 1;
      }
    }
    if (completedSets <= 0) {
      continue;
    }

    const { primaryMuscleGroup } = normalizeExerciseForAnalytics(exercise.name);
    const mapped = mapAnalyticsGroup(primaryMuscleGroup);
    if (mapped) {
      counts[mapped] += completedSets;
    }
  }

  const maxCount = Math.max(1, ...SHARE_RADAR_GROUPS.map((group) => counts[group]));
  const radarValues = SHARE_RADAR_GROUPS.reduce(
    (acc, group) => {
      acc[group] = counts[group] / maxCount;
      return acc;
    },
    {} as Record<ShareRadarGroup, number>,
  );

  const activeGroups = SHARE_RADAR_GROUPS.filter((group) => counts[group] > 0);
  const bodySlugs = activeGroups.flatMap((group) => BODY_SLUGS_BY_GROUP[group]);

  return { radarValues, bodySlugs };
}

export interface ShareExerciseLine {
  id: string;
  label: string;
  setCount: number;
}

export interface WorkoutMuscleSplitRow {
  group: ShareRadarGroup;
  percent: number;
}

export function buildWorkoutMuscleSplitRows(
  exercises: readonly ActiveExercisePreview[],
): WorkoutMuscleSplitRow[] {
  const counts: Record<ShareRadarGroup, number> = {
    Back: 0,
    Legs: 0,
    Chest: 0,
    Arms: 0,
    Core: 0,
    Shoulders: 0,
  };

  for (const exercise of exercises) {
    let completedSets = 0;
    for (const set of exercise.sets) {
      if (set.completed && !set.skipped) {
        completedSets += 1;
      }
    }
    if (completedSets <= 0) {
      continue;
    }

    const { primaryMuscleGroup } = normalizeExerciseForAnalytics(exercise.name);
    const mapped = mapAnalyticsGroup(primaryMuscleGroup);
    if (mapped) {
      counts[mapped] += completedSets;
    }
  }

  const totalSets = SHARE_RADAR_GROUPS.reduce((sum, group) => sum + counts[group], 0);
  if (totalSets <= 0) {
    return [];
  }

  return SHARE_RADAR_GROUPS.map((group) => ({
    group,
    percent: Math.round((counts[group] / totalSets) * 100),
  }))
    .filter((row) => row.percent > 0)
    .sort((left, right) => right.percent - left.percent);
}

export function buildShareExerciseLines(
  exercises: readonly ActiveExercisePreview[],
): ShareExerciseLine[] {
  return exercises
    .map((exercise) => {
      const setCount = exercise.sets.filter((set) => set.completed && !set.skipped).length;
      if (setCount <= 0) {
        return null;
      }
      return {
        id: exercise.id,
        label: exercise.name,
        setCount,
      };
    })
    .filter((line): line is ShareExerciseLine => line != null)
    .slice(0, 8);
}
