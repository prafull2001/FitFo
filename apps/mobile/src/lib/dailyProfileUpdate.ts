import { getRoutineDisplayTitle, getCompletedWorkoutVolume } from "./fitfo";
import { buildPersonalizedRecoveryPlan } from "./workoutRecoveryTips";
import {
  buildWorkoutProgressInsights,
  countLoggedSets,
  getWeeklyProgressSnapshot,
  type WorkoutProgressInsight,
} from "./workoutProgressInsights";
import { getLongestStreakDays, getStreakDays } from "./stats";
import type { CompletedWorkoutRecord, UserProfile } from "../types";

const DAY_MS = 1000 * 60 * 60 * 24;

export type DailyProfileUpdateTone = "fact" | "warning" | "celebration";

export interface DailyProfileUpdateSlide {
  tone: DailyProfileUpdateTone;
  headline: string;
  body: string;
}

export interface DailyProfileUpdate {
  dayLabel: string;
  slides: DailyProfileUpdateSlide[];
}

/** @deprecated Use `slides` on `DailyProfileUpdate` instead. */
export interface DailyProfileUpdateBullet {
  tone: DailyProfileUpdateTone;
  text: string;
}

interface DailyProfileUpdateCandidate {
  tone: DailyProfileUpdateTone;
  headline: string;
  body: string;
  priority: number;
}

export function getLocalDayKey(nowMs = Date.now()): string {
  const date = new Date(nowMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatDailyProfileDayLabel(nowMs = Date.now()): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(new Date(nowMs));
}

function stableDayIndex(seed: string, count: number): number {
  if (count <= 0) {
    return 0;
  }
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return hash % count;
}

function insightToneFromId(id: string): DailyProfileUpdateTone {
  if (
    id === "history-gap" ||
    id === "history-frequency" ||
    id.startsWith("fatigue-")
  ) {
    return "warning";
  }
  if (id === "history-streak") {
    return "celebration";
  }
  return "fact";
}

function sessionInsightHeadline(
  insight: WorkoutProgressInsight,
  workoutTitle: string,
): string {
  if (insight.kind === "rep_pr") {
    return "New rep PR";
  }
  if (insight.kind === "weight_pr") {
    return "New weight PR";
  }
  if (insight.kind === "volume_vs_previous") {
    return "More volume";
  }
  return workoutTitle?.trim() || "Latest session";
}

const MAX_DAILY_SLIDES = 5;

function startOfLocalDay(date: Date): Date {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function formatCompactVolume(value: number): string {
  const rounded = Math.round(value);
  if (rounded >= 1_000_000) {
    const millions = rounded / 1_000_000;
    return `${millions >= 10 ? Math.round(millions) : millions.toFixed(1)}M`;
  }
  if (rounded >= 1_000) {
    const thousands = rounded / 1_000;
    return `${thousands >= 10 ? Math.round(thousands) : thousands.toFixed(1)}k`;
  }
  return `${rounded}`;
}

function formatSessionWhen(completedAt: string, nowMs: number): string {
  const completed = new Date(completedAt).getTime();
  if (!Number.isFinite(completed)) {
    return "Recently";
  }
  const today = startOfLocalDay(new Date(nowMs)).getTime();
  const completedDay = startOfLocalDay(new Date(completed)).getTime();
  const daysDiff = Math.round((today - completedDay) / DAY_MS);
  if (daysDiff <= 0) {
    return "Today";
  }
  if (daysDiff === 1) {
    return "Yesterday";
  }
  if (daysDiff < 7) {
    return `${daysDiff} days ago`;
  }
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(
    new Date(completed),
  );
}

function buildWeeklyCandidates(args: {
  completedWorkouts: readonly CompletedWorkoutRecord[];
  streakDays: number;
  nowMs: number;
}): DailyProfileUpdateCandidate[] {
  const { completedWorkouts, streakDays, nowMs } = args;
  const candidates: DailyProfileUpdateCandidate[] = [];
  const { thisWeek, lastWeek } = getWeeklyProgressSnapshot(completedWorkouts, { nowMs });
  const workoutDelta = thisWeek.workoutCount - lastWeek.workoutCount;

  if (thisWeek.workoutCount > 0) {
    const volumeLabel =
      thisWeek.totalVolume > 0
        ? `${formatCompactVolume(thisWeek.totalVolume)} lb moved`
        : null;
    const headline = volumeLabel
      ? `${thisWeek.workoutCount} workout${thisWeek.workoutCount === 1 ? "" : "s"} · ${volumeLabel}`
      : `${thisWeek.workoutCount} workout${thisWeek.workoutCount === 1 ? "" : "s"} logged`;

    const bodyParts: string[] = [];
    if (completedWorkouts.length <= 1) {
      bodyParts.push("First workout in the books — momentum starts here");
    } else if (workoutDelta > 0) {
      bodyParts.push(`+${workoutDelta} vs last week's ${lastWeek.workoutCount}`);
    } else if (workoutDelta === 0 && thisWeek.workoutCount > 1) {
      bodyParts.push(`Pacing last week's ${lastWeek.workoutCount} workouts`);
    } else if (thisWeek.workoutCount === 1 && lastWeek.workoutCount === 0) {
      bodyParts.push("First session of the week logged");
    } else if (workoutDelta < 0) {
      const needed = lastWeek.workoutCount - thisWeek.workoutCount + 1;
      bodyParts.push(`${needed} more to beat last week's ${lastWeek.workoutCount}`);
    }

    if (thisWeek.totalVolume > 0 && lastWeek.totalVolume > 0) {
      const deltaPct = Math.round(
        ((thisWeek.totalVolume - lastWeek.totalVolume) / lastWeek.totalVolume) * 100,
      );
      if (deltaPct >= 3) {
        bodyParts.push(`Volume up ${deltaPct}% week over week`);
      }
    }

    if (streakDays >= 3) {
      bodyParts.push(`${streakDays}-day streak live`);
    } else if (streakDays === 2) {
      bodyParts.push("2-day streak building");
    }

    candidates.push({
      tone: streakDays >= 3 ? "celebration" : "fact",
      headline,
      body: `${bodyParts.join(" · ")}.`,
      priority: streakDays >= 3 ? 74 : 62,
    });
  }

  if (streakDays >= 3 && thisWeek.workoutCount > 0) {
    const longest = getLongestStreakDays([...completedWorkouts]);
    candidates.push({
      tone: "celebration",
      headline: `${streakDays}-day streak`,
      body:
        longest > streakDays
          ? `Current run is ${streakDays} days · all-time best is ${longest}.`
          : streakDays === longest
            ? `This is your longest streak on record — ${streakDays} days straight.`
            : `${streakDays} consecutive training days logged.`,
      priority: 70,
    });
  }

  return candidates;
}

function buildLatestSessionCandidate(
  latestWorkout: CompletedWorkoutRecord,
  priorWorkouts: readonly CompletedWorkoutRecord[],
  nowMs: number,
): DailyProfileUpdateCandidate[] {
  const title = getRoutineDisplayTitle({
    sourceUrl: latestWorkout.source_url,
    title: latestWorkout.title,
    workoutPlan: latestWorkout.workout_plan,
  });
  const setCount = countLoggedSets(latestWorkout.exercises);
  const volume = getCompletedWorkoutVolume(latestWorkout.exercises ?? []);
  const when = formatSessionWhen(latestWorkout.completed_at, nowMs);

  const detailParts = [`${when}`];
  if (setCount > 0) {
    detailParts.unshift(`${setCount} ${setCount === 1 ? "set" : "sets"}`);
  }
  if (volume > 0) {
    detailParts.unshift(`${formatCompactVolume(volume)} lb`);
  }

  const candidates: DailyProfileUpdateCandidate[] = [
    {
      tone: "fact",
      headline: title,
      body: `${detailParts.join(" · ")}.`,
      priority: 56,
    },
  ];

  const sessionInsights = buildWorkoutProgressInsights({
    workout: latestWorkout,
    priorWorkouts,
  });
  for (const insight of sessionInsights) {
    const tone: DailyProfileUpdateTone =
      insight.kind === "weight_pr" || insight.kind === "rep_pr"
        ? "celebration"
        : "fact";
    candidates.push({
      tone,
      headline: sessionInsightHeadline(insight, title),
      body: insight.message,
      priority: tone === "celebration" ? 86 : 50,
    });
  }

  return candidates;
}

function buildJourneyCandidate(
  completedWorkouts: readonly CompletedWorkoutRecord[],
  streakDays: number,
): DailyProfileUpdateCandidate {
  const totalWorkouts = completedWorkouts.length;
  const longest = getLongestStreakDays([...completedWorkouts]);
  const totalVolume = completedWorkouts.reduce(
    (sum, workout) => sum + getCompletedWorkoutVolume(workout.exercises ?? []),
    0,
  );

  const headline = `${totalWorkouts} workouts logged`;
  const parts = [
    totalVolume > 0 ? `${formatCompactVolume(totalVolume)} lb total volume` : null,
    longest > 0 ? `${longest}-day best streak` : null,
    streakDays > 0 ? `${streakDays}-day streak now` : null,
  ].filter(Boolean);

  return {
    tone: "fact",
    headline,
    body: parts.length > 0 ? `${parts.join(" · ")}.` : "Your training history is building.",
    priority: 38,
  };
}

function buildCandidates(args: {
  completedWorkouts: readonly CompletedWorkoutRecord[];
  profile: UserProfile | null | undefined;
  streakDays: number;
  nowMs: number;
}): DailyProfileUpdateCandidate[] {
  const { completedWorkouts, profile, streakDays, nowMs } = args;
  const candidates: DailyProfileUpdateCandidate[] = [];

  if (completedWorkouts.length === 0) {
    return candidates;
  }

  const weeklyCandidates = buildWeeklyCandidates({
    completedWorkouts,
    streakDays,
    nowMs,
  });
  candidates.push(...weeklyCandidates);

  const recoveryPlan = buildPersonalizedRecoveryPlan({
    profile,
    completedWorkouts,
    nowMs,
  });
  for (const insight of recoveryPlan.insights) {
    const tone = insightToneFromId(insight.id);
    candidates.push({
      tone,
      headline: insight.title,
      body: insight.body,
      priority:
        tone === "warning" ? 90 : tone === "celebration" ? 70 : 52,
    });
  }

  const fatigueTip = recoveryPlan.tips.find((tip) => tip.id.startsWith("fatigue-"));
  if (fatigueTip) {
    candidates.push({
      tone: "warning",
      headline: fatigueTip.title,
      body: fatigueTip.body,
      priority: 88,
    });
  }

  const latestWorkout = completedWorkouts[0];
  if (latestWorkout) {
    candidates.push(
      ...buildLatestSessionCandidate(
        latestWorkout,
        completedWorkouts.slice(1),
        nowMs,
      ),
    );
  }

  candidates.push(buildJourneyCandidate(completedWorkouts, streakDays));

  const deduped = new Map<string, DailyProfileUpdateCandidate>();
  for (const candidate of candidates) {
    const key = `${candidate.headline}::${candidate.body}`;
    const existing = deduped.get(key);
    if (!existing || candidate.priority > existing.priority) {
      deduped.set(key, candidate);
    }
  }

  return [...deduped.values()].sort((left, right) => right.priority - left.priority);
}

export function buildDailyProfileUpdate(args: {
  completedWorkouts: readonly CompletedWorkoutRecord[];
  profile?: UserProfile | null;
  streakDays?: number;
  userId?: string | null;
  nowMs?: number;
}): DailyProfileUpdate {
  const nowMs = args.nowMs ?? Date.now();
  const dayKey = getLocalDayKey(nowMs);
  const dayLabel = formatDailyProfileDayLabel(nowMs);
  const streakDays =
    args.streakDays ??
    getStreakDays([...args.completedWorkouts]);

  if (args.completedWorkouts.length === 0) {
    return {
      dayLabel,
      slides: [
        {
          tone: "fact",
          headline: "Your daily update",
          body: "Log your first workout and this spot refreshes every day with journey facts, progress, and recovery notes.",
        },
      ],
    };
  }

  const candidates = (() => {
    try {
      return buildCandidates({
        completedWorkouts: args.completedWorkouts,
        profile: args.profile,
        streakDays,
        nowMs,
      });
    } catch {
      return [];
    }
  })();

  if (candidates.length === 0) {
    return {
      dayLabel,
      slides: [
        {
          tone: "fact",
          headline: "Keep showing up",
          body: "Your profile update will pick up more detail as you log workouts this week.",
        },
      ],
    };
  }

  const seed = `${args.userId ?? "anon"}:${dayKey}`;
  const startIndex = stableDayIndex(seed, candidates.length);
  const rotated = [
    ...candidates.slice(startIndex),
    ...candidates.slice(0, startIndex),
  ];

  return {
    dayLabel,
    slides: rotated.slice(0, MAX_DAILY_SLIDES).map((candidate) => ({
      tone: candidate.tone,
      headline: candidate.headline,
      body: candidate.body,
    })),
  };
}
