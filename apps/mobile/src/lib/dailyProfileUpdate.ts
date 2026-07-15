import { buildPersonalizedRecoveryPlan } from "./workoutRecoveryTips";
import {
  buildWeeklyProgressInsights,
  buildWorkoutProgressInsights,
} from "./workoutProgressInsights";
import { getStreakDays } from "./stats";
import type { CompletedWorkoutRecord, UserProfile } from "../types";

export type DailyProfileUpdateTone = "fact" | "warning" | "celebration";

export interface DailyProfileUpdateBullet {
  tone: DailyProfileUpdateTone;
  text: string;
}

export interface DailyProfileUpdate {
  dayLabel: string;
  headline: string;
  body: string;
  tone: DailyProfileUpdateTone;
  bullets: DailyProfileUpdateBullet[];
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

function weeklyInsightTone(kind: string): DailyProfileUpdateTone {
  if (kind === "streak") {
    return "celebration";
  }
  return "fact";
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

  const weeklyInsights = buildWeeklyProgressInsights({
    allWorkouts: completedWorkouts,
    streakDays,
    nowMs,
  });
  for (const insight of weeklyInsights) {
    candidates.push({
      tone: weeklyInsightTone(insight.kind),
      headline: "This week",
      body: insight.message,
      priority: insight.kind === "streak" ? 72 : 58,
    });
  }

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
  if (latestWorkout?.exercises?.length) {
    const sessionInsights = buildWorkoutProgressInsights({
      workout: latestWorkout,
      priorWorkouts: completedWorkouts.slice(1),
    });
    for (const insight of sessionInsights) {
      const tone: DailyProfileUpdateTone =
        insight.kind === "weight_pr" || insight.kind === "rep_pr"
          ? "celebration"
          : "fact";
      candidates.push({
        tone,
        headline: latestWorkout.title?.trim() || "Latest session",
        body: insight.message,
        priority: tone === "celebration" ? 76 : 48,
      });
    }
  }

  const totalWorkouts = completedWorkouts.length;
  candidates.push({
    tone: "fact",
    headline: "Journey so far",
    body: `${totalWorkouts} workout${totalWorkouts === 1 ? "" : "s"} logged in FitFo.`,
    priority: 40,
  });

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
      headline: "Your daily update",
      body: "Log your first workout and this spot refreshes every day with journey facts, progress, and recovery notes.",
      tone: "fact",
      bullets: [],
    };
  }

  const candidates = buildCandidates({
    completedWorkouts: args.completedWorkouts,
    profile: args.profile,
    streakDays,
    nowMs,
  });

  if (candidates.length === 0) {
    return {
      dayLabel,
      headline: "Keep showing up",
      body: "Your profile update will pick up more detail as you log workouts this week.",
      tone: "fact",
      bullets: [],
    };
  }

  const seed = `${args.userId ?? "anon"}:${dayKey}`;
  const headlineIndex = stableDayIndex(seed, candidates.length);
  const ordered = [
    candidates[headlineIndex],
    ...candidates.filter((_, index) => index !== headlineIndex),
  ];
  const primary = ordered[0];
  const bullets = ordered
    .slice(1, 3)
    .map((candidate) => ({
      tone: candidate.tone,
      text: candidate.body,
    }));

  return {
    dayLabel,
    headline: primary.headline,
    body: primary.body,
    tone: primary.tone,
    bullets,
  };
}
