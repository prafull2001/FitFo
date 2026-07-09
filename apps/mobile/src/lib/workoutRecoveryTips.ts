import { getWorkoutComparisonKey } from "./workoutProgressInsights";
import {
  computeRecoveryMap,
  inferRecoveryMusclesFromWorkout,
  RECOVERY_MUSCLE_LABELS,
  RECOVERY_MUSCLES,
  type RecoveryMap,
  type RecoveryMuscle,
} from "./recovery";
import { getStreakDays } from "./stats";
import type {
  CompletedWorkoutRecord,
  ExperienceLevel,
  OnboardingGoal,
  UserProfile,
} from "../types";

export type RecoveryTipCategory =
  | "stretch"
  | "nutrition"
  | "hydrate"
  | "sleep"
  | "mobility";

export interface PostWorkoutRecoveryTip {
  id: string;
  category: RecoveryTipCategory;
  title: string;
  body: string;
}

export interface PostWorkoutRecoveryPlan {
  focusLabel: string;
  tips: PostWorkoutRecoveryTip[];
  primaryMuscles: RecoveryMuscle[];
}

export interface PersonalizedRecoveryInsight {
  id: string;
  title: string;
  body: string;
}

export interface PersonalizedRecoveryPlan {
  headline: string;
  summary: string;
  insights: PersonalizedRecoveryInsight[];
  tips: PostWorkoutRecoveryTip[];
}

export interface PersonalizedRecoveryContext {
  profile?: UserProfile | null;
  completedWorkouts: readonly CompletedWorkoutRecord[];
  recoveryMap?: RecoveryMap;
  latestWorkout?: CompletedWorkoutRecord | null;
  latestDurationSec?: number;
  nowMs?: number;
}

const LEG_MUSCLES = new Set<RecoveryMuscle>([
  "quads",
  "hamstrings",
  "glutes",
  "calves",
  "adductors",
]);

const UPPER_PULL_MUSCLES = new Set<RecoveryMuscle>(["back", "biceps", "forearms"]);

const UPPER_PUSH_MUSCLES = new Set<RecoveryMuscle>([
  "chest",
  "shoulders",
  "triceps",
]);

function hasAnyMuscle(muscles: RecoveryMuscle[], group: Set<RecoveryMuscle>): boolean {
  return muscles.some((muscle) => group.has(muscle));
}

function inferSessionFocus(
  workout: CompletedWorkoutRecord,
  muscles: RecoveryMuscle[],
): string {
  const comparisonKey = getWorkoutComparisonKey(workout);
  if (comparisonKey === "day:legs" || comparisonKey === "type:legs") {
    return "Leg day";
  }
  if (comparisonKey === "day:pull" || comparisonKey === "type:pull") {
    return "Pull day";
  }
  if (comparisonKey === "day:push" || comparisonKey === "type:push") {
    return "Push day";
  }
  if (comparisonKey === "day:upper" || comparisonKey === "type:upper") {
    return "Upper body";
  }
  if (comparisonKey === "day:lower" || comparisonKey === "type:lower") {
    return "Lower body";
  }

  if (hasAnyMuscle(muscles, LEG_MUSCLES) && !hasAnyMuscle(muscles, UPPER_PUSH_MUSCLES)) {
    return "Lower body";
  }
  if (hasAnyMuscle(muscles, UPPER_PULL_MUSCLES) && !hasAnyMuscle(muscles, UPPER_PUSH_MUSCLES)) {
    return "Pull session";
  }
  if (hasAnyMuscle(muscles, UPPER_PUSH_MUSCLES) && !hasAnyMuscle(muscles, UPPER_PULL_MUSCLES)) {
    return "Push session";
  }

  if (muscles.length > 0) {
    const labels = muscles
      .slice(0, 2)
      .map((muscle) => RECOVERY_MUSCLE_LABELS[muscle]);
    return labels.join(" + ");
  }

  return "Today's session";
}

function stretchTips(muscles: RecoveryMuscle[], focus: string): PostWorkoutRecoveryTip[] {
  if (hasAnyMuscle(muscles, LEG_MUSCLES)) {
    return [
      {
        id: "stretch-legs-quad",
        category: "stretch",
        title: "Unwind your legs",
        body: "Hold a quad stretch and a hamstring hinge for 30–45s each side. Light walking helps flush the legs too.",
      },
      {
        id: "stretch-legs-hips",
        category: "mobility",
        title: "Open the hips",
        body: "Try 90/90 hip switches or a couch stretch for 60s per side — great after squats and lunges.",
      },
    ];
  }

  if (hasAnyMuscle(muscles, UPPER_PULL_MUSCLES)) {
    return [
      {
        id: "stretch-pull-lats",
        category: "stretch",
        title: "Decompress your back",
        body: "Hang from a bar for 20–30s or do a gentle lat stretch — it takes tension off rows and pull-ups.",
      },
      {
        id: "stretch-pull-chest",
        category: "mobility",
        title: "Reset posture",
        body: "A doorway pec stretch for 30s per side balances all the pulling you just did.",
      },
    ];
  }

  if (hasAnyMuscle(muscles, UPPER_PUSH_MUSCLES)) {
    return [
      {
        id: "stretch-push-pecs",
        category: "stretch",
        title: "Open the chest",
        body: "Doorway stretch, 30s per side. Push days tighten the front of the shoulders — this keeps you moving well.",
      },
      {
        id: "stretch-push-triceps",
        category: "mobility",
        title: "Loosen pressing muscles",
        body: "Overhead triceps stretch + slow shoulder circles for 60s help pressing muscles recover faster.",
      },
    ];
  }

  return [
    {
      id: "stretch-general",
      category: "stretch",
      title: "Cool down for 5 minutes",
      body: `Light stretching for the muscles you trained in ${focus.toLowerCase()} — hold each stretch 30s, no bouncing.`,
    },
  ];
}

function nutritionTips(durationSec: number, focus: string): PostWorkoutRecoveryTip[] {
  const longSession = durationSec >= 55 * 60;
  return [
    {
      id: "nutrition-protein",
      category: "nutrition",
      title: "Refuel with protein",
      body: longSession
        ? "Aim for 30–45g protein in the next 2 hours — chicken, Greek yogurt, or a shake all work."
        : "Aim for 20–35g protein in the next 2 hours to support the work you just did.",
    },
    {
      id: "nutrition-carbs",
      category: "nutrition",
      title: "Add smart carbs",
      body:
        focus.includes("Leg") || focus.includes("Lower")
          ? "Pair protein with carbs (rice, fruit, oats) — leg days burn through glycogen."
          : "A banana, rice, or toast with your protein helps replenish what you burned.",
    },
  ];
}

function hydrateTip(durationSec: number): PostWorkoutRecoveryTip {
  const longSession = durationSec >= 50 * 60;
  return {
    id: "hydrate-water",
    category: "hydrate",
    title: "Rehydrate now",
    body: longSession
      ? "Drink 20–32 oz of water over the next hour. Add electrolytes if you were sweating hard."
      : "Drink 16–24 oz of water in the next hour — even a short session still needs fluids.",
  };
}

function sleepTip(durationSec: number): PostWorkoutRecoveryTip {
  const hardSession = durationSec >= 45 * 60;
  return {
    id: "sleep-recovery",
    category: "sleep",
    title: "Protect tonight's sleep",
    body: hardSession
      ? "Most recovery happens asleep. Try to get 7–9 hours tonight — that's when the real gains settle in."
      : "Keep your bedtime consistent tonight. Sleep is when your body rebuilds from training stress.",
  };
}

export function buildPostWorkoutRecoveryPlan(
  workout: CompletedWorkoutRecord,
  durationSec: number,
): PostWorkoutRecoveryPlan {
  const primaryMuscles = inferRecoveryMusclesFromWorkout(
    workout.exercises,
    workout.workout_plan ?? null,
  );
  const focus = inferSessionFocus(workout, primaryMuscles);
  const stretch = stretchTips(primaryMuscles, focus);
  const nutrition = nutritionTips(durationSec, focus);

  const tips: PostWorkoutRecoveryTip[] = [
    hydrateTip(durationSec),
    ...nutrition.slice(0, 1),
    ...stretch.slice(0, 2),
    sleepTip(durationSec),
  ];

  return {
    focusLabel: `${focus} recovery`,
    tips: dedupeTips(tips).slice(0, 4),
    primaryMuscles,
  };
}

function dedupeTips(tips: PostWorkoutRecoveryTip[]): PostWorkoutRecoveryTip[] {
  const seen = new Set<string>();
  return tips.filter((tip) => {
    if (seen.has(tip.id)) {
      return false;
    }
    seen.add(tip.id);
    return true;
  });
}

export function pickRecoveryNotificationTip(
  workout: CompletedWorkoutRecord,
  durationSec: number,
  slot: "soon" | "morning",
): PostWorkoutRecoveryTip {
  const plan = buildPostWorkoutRecoveryPlan(workout, durationSec);
  if (slot === "morning") {
    const stretch = plan.tips.find(
      (tip) => tip.category === "stretch" || tip.category === "mobility",
    );
    if (stretch) {
      return stretch;
    }
  }

  const priority = ["hydrate", "nutrition", "stretch", "mobility", "sleep"] as const;
  for (const category of priority) {
    const match = plan.tips.find((tip) => tip.category === category);
    if (match) {
      return match;
    }
  }

  return plan.tips[0] ?? {
    id: "recovery-default",
    category: "hydrate",
    title: "Recovery starts now",
    body: "Stretch, hydrate, and get protein in the next couple hours.",
  };
}

export function recoveryTipNotificationTitle(
  tip: PostWorkoutRecoveryTip,
  workoutTitle?: string | null,
): string {
  const session = workoutTitle?.trim();
  if (session) {
    return `After ${session}: ${tip.title}`;
  }
  return tip.title;
}

const GOAL_LABELS: Record<OnboardingGoal, string> = {
  build_muscle: "building muscle",
  lose_fat: "losing fat",
  get_stronger: "getting stronger",
  improve_cardio: "improving cardio",
  stay_active: "staying active",
  athletic_performance: "athletic performance",
};

const EXPERIENCE_RECOVERY_DAYS: Record<ExperienceLevel, number> = {
  beginner: 2,
  intermediate: 1,
  advanced: 1,
};

function countWorkoutsSince(
  workouts: readonly CompletedWorkoutRecord[],
  sinceMs: number,
  nowMs: number,
): number {
  let count = 0;
  for (const workout of workouts) {
    const completedMs = Date.parse(workout.completed_at ?? "");
    if (!Number.isFinite(completedMs) || completedMs > nowMs || completedMs < sinceMs) {
      continue;
    }
    count += 1;
  }
  return count;
}

function getDaysSinceLastWorkout(
  workouts: readonly CompletedWorkoutRecord[],
  nowMs: number,
): number | null {
  let latestMs = 0;
  for (const workout of workouts) {
    const completedMs = Date.parse(workout.completed_at ?? "");
    if (!Number.isFinite(completedMs) || completedMs > nowMs) {
      continue;
    }
    latestMs = Math.max(latestMs, completedMs);
  }
  if (latestMs <= 0) {
    return null;
  }
  return Math.floor((nowMs - latestMs) / (24 * 60 * 60 * 1000));
}

function getTopFatiguedMuscles(
  recoveryMap: RecoveryMap,
  limit = 3,
): RecoveryMuscle[] {
  return [...RECOVERY_MUSCLES]
    .filter((muscle) => recoveryMap[muscle].stage !== "ready")
    .sort((left, right) => recoveryMap[right].fatigueScore - recoveryMap[left].fatigueScore)
    .slice(0, limit);
}

function goalRecoveryTips(
  goals: OnboardingGoal[],
  experience: ExperienceLevel,
): PostWorkoutRecoveryTip[] {
  const tips: PostWorkoutRecoveryTip[] = [];
  const primaryGoal = goals[0];

  if (primaryGoal === "build_muscle" || goals.includes("build_muscle")) {
    tips.push({
      id: "goal-muscle-protein",
      category: "nutrition",
      title: "Feed the muscle you trained",
      body:
        experience === "beginner"
          ? "Aim for 25–35g protein within 2 hours, then another protein-rich meal before bed."
          : "Hit 30–45g protein post-session and keep total daily protein high on training days.",
    });
  }

  if (primaryGoal === "lose_fat" || goals.includes("lose_fat")) {
    tips.push({
      id: "goal-fat-hydration",
      category: "hydrate",
      title: "Hydrate without over-restricting",
      body:
        "Drink water steadily after training. Recovery still needs fuel — pair protein with fruit or whole grains.",
    });
  }

  if (primaryGoal === "get_stronger" || goals.includes("get_stronger")) {
    tips.push({
      id: "goal-strength-cns",
      category: "sleep",
      title: "Protect your nervous system",
      body:
        "Heavy sessions tax your CNS. Keep tonight's sleep long and avoid stacking max-effort days back-to-back.",
    });
  }

  if (primaryGoal === "improve_cardio" || goals.includes("improve_cardio")) {
    tips.push({
      id: "goal-cardio-mobility",
      category: "mobility",
      title: "Flush the legs and hips",
      body: "5–10 minutes of easy walking plus ankle and hip mobility helps cardio-heavy weeks recover faster.",
    });
  }

  if (primaryGoal === "athletic_performance") {
    tips.push({
      id: "goal-athletic-sleep",
      category: "sleep",
      title: "Treat sleep like training",
      body: "Athletes rebuild in bed. Aim for 8+ hours tonight and keep your wake time consistent.",
    });
  }

  return tips;
}

function fatigueRecoveryTips(fatiguedMuscles: RecoveryMuscle[]): PostWorkoutRecoveryTip[] {
  if (fatiguedMuscles.length === 0) {
    return [];
  }

  const labels = fatiguedMuscles.map((muscle) => RECOVERY_MUSCLE_LABELS[muscle]);
  const joined =
    labels.length === 1
      ? labels[0]
      : labels.length === 2
        ? `${labels[0]} and ${labels[1]}`
        : `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;

  return [
    {
      id: "fatigue-priority-rest",
      category: "stretch",
      title: `Ease off ${joined.toLowerCase()}`,
      body: `Your log shows ${joined.toLowerCase()} still carrying fatigue. Prioritize sleep, hydration, and lighter work there before going hard again.`,
    },
  ];
}

function historyRecoveryInsights(
  completedWorkouts: readonly CompletedWorkoutRecord[],
  profile: UserProfile | null | undefined,
  nowMs: number,
): PersonalizedRecoveryInsight[] {
  const insights: PersonalizedRecoveryInsight[] = [];
  const onboarding = profile?.onboarding;
  const streakDays = getStreakDays([...completedWorkouts]);
  const workoutsThisWeek = countWorkoutsSince(
    completedWorkouts,
    nowMs - 7 * 24 * 60 * 60 * 1000,
    nowMs,
  );
  const daysSinceLast = getDaysSinceLastWorkout(completedWorkouts, nowMs);

  if (onboarding?.goals?.length) {
    const goalText = onboarding.goals
      .slice(0, 2)
      .map((goal) => GOAL_LABELS[goal])
      .join(" and ");
    insights.push({
      id: "profile-goals",
      title: "Built around your goals",
      body: `Tips are tuned for ${goalText} at ${onboarding.days_per_week} days/week.`,
    });
  }

  if (onboarding?.experience_level) {
    const restDays = EXPERIENCE_RECOVERY_DAYS[onboarding.experience_level];
    insights.push({
      id: "profile-experience",
      title: `${onboarding.experience_level[0].toUpperCase()}${onboarding.experience_level.slice(1)} recovery window`,
      body:
        onboarding.experience_level === "beginner"
          ? "Newer lifters often need an extra rest day between hard sessions for the same muscle group."
          : `Plan about ${restDays} lighter day${restDays === 1 ? "" : "s"} before repeating the same heavy pattern.`,
    });
  }

  if (onboarding?.age && onboarding.age >= 35) {
    insights.push({
      id: "profile-age",
      title: "Recovery scales with age",
      body: "Extra sleep, hydration, and mobility pay off more as training age and life stress add up.",
    });
  }

  if (streakDays >= 3) {
    insights.push({
      id: "history-streak",
      title: `${streakDays}-day streak`,
      body:
        streakDays >= 5
          ? "Strong consistency. Consider a lighter day or mobility session so quality stays high."
          : "Nice momentum. Keep protein and sleep steady so the streak stays productive.",
    });
  }

  if (workoutsThisWeek >= 4) {
    insights.push({
      id: "history-frequency",
      title: `${workoutsThisWeek} sessions this week`,
      body: "High weekly volume — prioritize protein, sleep, and at least one easy recovery block.",
    });
  }

  if (daysSinceLast != null && daysSinceLast >= 4) {
    insights.push({
      id: "history-gap",
      title: "Welcome back",
      body: "Ease in with mobility and hydration today. Your first session back should feel smooth, not rushed.",
    });
  }

  return insights.slice(0, 4);
}

export function buildPersonalizedRecoveryPlan(
  context: PersonalizedRecoveryContext,
): PersonalizedRecoveryPlan {
  const nowMs = context.nowMs ?? Date.now();
  const profile = context.profile ?? null;
  const recoveryMap =
    context.recoveryMap ?? computeRecoveryMap(context.completedWorkouts, nowMs);
  const latestWorkout = context.latestWorkout ?? context.completedWorkouts[0] ?? null;
  const latestDurationSec = context.latestDurationSec ?? 45 * 60;

  const basePlan = latestWorkout
    ? buildPostWorkoutRecoveryPlan(latestWorkout, latestDurationSec)
    : null;

  const fatiguedMuscles = getTopFatiguedMuscles(recoveryMap);
  const onboarding = profile?.onboarding;
  const goalTips = onboarding
    ? goalRecoveryTips(onboarding.goals, onboarding.experience_level)
    : [];
  const fatigueTips = fatigueRecoveryTips(fatiguedMuscles);
  const insights = historyRecoveryInsights(context.completedWorkouts, profile, nowMs);

  const tips = dedupeTips([
    ...(basePlan?.tips ?? []),
    ...goalTips,
    ...fatigueTips,
    {
      id: "personalized-sleep",
      category: "sleep",
      title: "Tonight sets up tomorrow",
      body:
        onboarding?.experience_level === "advanced"
          ? "Advanced training needs advanced recovery. Protect 7–9 hours and keep alcohol/light late meals low tonight."
          : "Aim for 7–9 hours of sleep. Most adaptation happens after you leave the gym.",
    },
  ]).slice(0, 6);

  const headline = basePlan
    ? `Personalized ${basePlan.focusLabel.toLowerCase()}`
    : fatiguedMuscles.length > 0
      ? `Recovery plan for ${RECOVERY_MUSCLE_LABELS[fatiguedMuscles[0]].toLowerCase()}`
      : "Your recovery plan";

  const summary =
    fatiguedMuscles.length > 0
      ? `Based on your profile, recent training, and fatigue in ${fatiguedMuscles
          .slice(0, 2)
          .map((muscle) => RECOVERY_MUSCLE_LABELS[muscle].toLowerCase())
          .join(" and ")}.`
      : "Based on your goals, experience, and logged workout history.";

  return {
    headline,
    summary,
    insights,
    tips,
  };
}
