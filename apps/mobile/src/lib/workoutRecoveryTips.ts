import { getWorkoutComparisonKey } from "./workoutProgressInsights";
import {
  inferRecoveryMusclesFromWorkout,
  RECOVERY_MUSCLE_LABELS,
  type RecoveryMuscle,
} from "./recovery";
import type { CompletedWorkoutRecord } from "../types";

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
