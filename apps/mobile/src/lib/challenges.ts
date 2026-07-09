import type {
  ChallengeLogicMode,
  ChallengeMetricType,
  ChallengeRecord,
  ChallengeStatus,
} from "../types";

export const CHALLENGE_METRIC_LABELS: Record<ChallengeMetricType, string> = {
  workout_count: "Workouts",
  exercise_pr: "PR weight",
  total_volume: "Volume",
};

export interface ChallengeMetricPreset {
  key: string;
  title: string;
  description: string;
  logicMode: ChallengeLogicMode;
  metricType: ChallengeMetricType;
  targetExerciseName?: string;
  targetValue?: number;
}

export const CHALLENGE_PRESETS: ChallengeMetricPreset[] = [
  {
    key: "race_50_workouts",
    title: "First to 50 workouts",
    description: "Race a friend to 50 logged sessions.",
    logicMode: "competitive_race",
    metricType: "workout_count",
    targetValue: 50,
  },
  {
    key: "race_bench_pr",
    title: "First to bench 225",
    description: "First to log a 225 lb bench press wins.",
    logicMode: "competitive_race",
    metricType: "exercise_pr",
    targetExerciseName: "Bench Press",
    targetValue: 225,
  },
  {
    key: "coop_bench_club",
    title: "1,000 lb bench club",
    description: "Combine everyone's best bench to reach 1,000 lbs together.",
    logicMode: "collaborative_coop",
    metricType: "exercise_pr",
    targetExerciseName: "Bench Press",
    targetValue: 1000,
  },
  {
    key: "coop_volume",
    title: "100k lb volume grind",
    description: "Stack every rep's volume toward a shared 100,000 lb goal.",
    logicMode: "collaborative_coop",
    metricType: "total_volume",
    targetValue: 100000,
  },
];

export function challengeStatusLabel(status: ChallengeStatus): string {
  switch (status) {
    case "pending":
      return "Pending";
    case "active":
      return "Active";
    case "completed":
      return "Completed";
    case "archived":
      return "Archived";
  }
}

export function challengeModeLabel(mode: ChallengeLogicMode): string {
  return mode === "collaborative_coop" ? "Co-op" : "Head-to-head";
}

/** 0..1 progress for the whole challenge (group total for co-op, leader for race). */
export function challengeProgressFraction(challenge: ChallengeRecord): number {
  const target = challenge.target_value ?? 0;
  if (target <= 0) {
    return 0;
  }
  if (challenge.logic_mode === "collaborative_coop") {
    return clamp01(challenge.group_progress / target);
  }
  const leader = challenge.participants.reduce(
    (best, p) => Math.max(best, p.current_value),
    0,
  );
  return clamp01(leader / target);
}

export function formatMetricValue(
  value: number,
  metric: ChallengeMetricType,
): string {
  if (metric === "workout_count") {
    return `${Math.round(value)}`;
  }
  // weights / volume
  const rounded = Math.round(value);
  return `${rounded.toLocaleString()} lb`;
}

export function challengeUserLabel(user?: {
  username?: string | null;
  full_name?: string | null;
} | null): string {
  const username = user?.username?.trim();
  if (username) {
    return `@${username.replace(/^@/, "")}`;
  }
  return user?.full_name?.trim() || "Friend";
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) {
    return 0;
  }
  return Math.max(0, Math.min(1, n));
}
