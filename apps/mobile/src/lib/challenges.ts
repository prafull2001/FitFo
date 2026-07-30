import type {
  ChallengeLogicMode,
  ChallengeMetricType,
  ChallengeRecord,
  ChallengeStatus,
  PublicChallengeSummary,
} from "../types";

export const CHALLENGE_METRIC_LABELS: Record<ChallengeMetricType, string> = {
  workout_count: "Workouts",
  exercise_pr: "PR weight",
  total_volume: "Volume",
  total_reps: "Reps",
};

export interface ChallengeMetricPreset {
  key: string;
  title: string;
  description: string;
  logicMode: ChallengeLogicMode;
  metricType: ChallengeMetricType;
  targetExercises?: string[];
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
    title: "First to a weight PR",
    description: "Choose any exercise and target — first friend to log it wins.",
    logicMode: "competitive_race",
    metricType: "exercise_pr",
    targetExercises: ["Bench Press"],
    targetValue: 225,
  },
  {
    key: "coop_bench_club",
    title: "Combined PR club",
    description: "Pick a lift and add everyone's best numbers toward a shared goal.",
    logicMode: "collaborative_coop",
    metricType: "exercise_pr",
    targetExercises: ["Bench Press"],
    targetValue: 1000,
  },
  {
    key: "coop_volume",
    title: "Volume grind",
    description: "Stack total training volume from any workouts toward a shared target.",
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
  if (metric === "total_reps") {
    return `${Math.round(value).toLocaleString()} reps`;
  }
  // weights / volume
  const rounded = Math.round(value);
  return `${rounded.toLocaleString()} lb`;
}

/** Compact form for leaderboard rows and progress captions (12.4k lb). */
export function formatMetricValueCompact(
  value: number,
  metric: ChallengeMetricType,
): string {
  const abs = Math.abs(value);
  if (metric === "workout_count") {
    return `${Math.round(value)}`;
  }
  const unit = metric === "total_reps" ? "" : " lb";
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M${unit}`;
  }
  if (abs >= 10_000) {
    return `${(value / 1000).toFixed(0)}k${unit}`;
  }
  return `${Math.round(value).toLocaleString()}${unit}`;
}

// --- Public challenges ------------------------------------------------------

/**
 * Ionicons names, narrowed to the set we actually use, so this stays a pure
 * logic module without importing the icon component.
 */
export type ChallengeIconName =
  | "barbell-outline"
  | "trophy-outline"
  | "repeat-outline"
  | "calendar-outline";

/**
 * The icon for a challenge card, derived from what it measures.
 *
 * Challenges deliberately do NOT render their `cover_emoji`: a shelf of cards
 * each carrying a different unrelated emoji reads as noise, where one
 * monochrome glyph per metric reads as a system. The column is still populated
 * server-side for any future surface that wants it (e.g. a share card).
 */
export function publicChallengeIcon(
  metric: ChallengeMetricType,
): ChallengeIconName {
  switch (metric) {
    case "workout_count":
      return "calendar-outline";
    case "exercise_pr":
      return "trophy-outline";
    case "total_reps":
      return "repeat-outline";
    default:
      return "barbell-outline";
  }
}

/** 0..1 progress toward the goal for a public challenge card. */
export function publicChallengeProgress(
  challenge: PublicChallengeSummary,
): number {
  const target = challenge.target_value ?? 0;
  if (target <= 0) return 0;
  const value =
    challenge.logic_mode === "collaborative_coop"
      ? challenge.group_progress
      : challenge.my_value;
  return clamp01(value / target);
}

/**
 * "3 days left" / "Ends today" / "Ended". Returns null when the challenge has
 * no deadline, so the caller can omit the chip entirely.
 */
export function challengeTimeRemaining(
  endAt: string | null | undefined,
  now: number = Date.now(),
): string | null {
  if (!endAt) return null;
  const end = Date.parse(endAt);
  if (!Number.isFinite(end)) return null;
  const ms = end - now;
  if (ms <= 0) return "Ended";
  const hours = ms / 3_600_000;
  if (hours < 1) return "Ends within the hour";
  if (hours < 24) return `${Math.floor(hours)}h left`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "1 day left";
  if (days < 14) return `${days} days left`;
  return `${Math.floor(days / 7)} weeks left`;
}

/**
 * "Starts Monday"-style label for a scheduled challenge (pending with a
 * future start). Null for anything already running — callers show the usual
 * time-remaining line instead.
 */
export function challengeStartsLabel(
  challenge: Pick<PublicChallengeSummary, "status" | "start_at">,
  now: number = Date.now(),
): string | null {
  if (challenge.status !== "pending" || !challenge.start_at) return null;
  const start = Date.parse(challenge.start_at);
  if (!Number.isFinite(start) || start <= now) return null;
  const startDate = new Date(start);
  const nowDate = new Date(now);
  const dayDiff = Math.round(
    (new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate()).getTime() -
      new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime()) /
      86_400_000,
  );
  if (dayDiff <= 0) return "Starts today";
  if (dayDiff === 1) return "Starts tomorrow";
  if (dayDiff <= 6) {
    return `Starts ${startDate.toLocaleDateString(undefined, { weekday: "long" })}`;
  }
  return `Starts ${startDate.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

/** One-line goal statement for a public challenge card. */
export function publicChallengeGoalLine(
  challenge: PublicChallengeSummary,
): string {
  const target =
    challenge.target_value != null
      ? formatMetricValue(challenge.target_value, challenge.metric_type)
      : null;
  const exercise = challenge.target_exercises[0];
  const scope =
    challenge.logic_mode === "collaborative_coop" ? "Together" : "Race";
  if (!target) {
    return exercise ? `${scope} · ${exercise}` : scope;
  }
  switch (challenge.metric_type) {
    case "workout_count":
      return `${scope} to ${Math.round(challenge.target_value!)} workouts`;
    case "exercise_pr":
      return `${scope} to a ${target} ${exercise ?? "lift"}`;
    case "total_reps":
      return `${scope} to ${target}${exercise ? ` of ${exercise}` : ""}`;
    default:
      return `${scope} to ${target} of volume`;
  }
}

/** Compact "1.2k in" style participant count for a browse card. */
export function participantCountLabel(count: number): string {
  if (count >= 1000) {
    return `${(count / 1000).toFixed(count >= 10_000 ? 0 : 1).replace(/\.0$/, "")}k in`;
  }
  if (count === 1) return "1 in";
  return `${count} in`;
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
