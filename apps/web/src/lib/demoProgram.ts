/**
 * Client-side port of the FitFo autopilot engine
 * (apps/api/app/services/autopilot/) for the /demo:
 *
 *  - SPLIT_BY_DAYS + day templates (templates.py SPLITS, simplified to named
 *    exercises instead of pattern pools)
 *  - week planning: available days -> split, workouts reshifted onto the days
 *    the member actually has (the "gone for the weekend" case)
 *  - Mifflin-St Jeor calorie/macro targets (nutrition.py build_targets)
 *  - double progression + check-in reactions (progression.py / engine.py),
 *    used to show the member what their check-in just changed
 *
 * Everything is pure and deterministic so the demo can run it in-browser.
 */

/* ─── Splits ─────────────────────────────────────────────────────────────── */

export const SPLIT_BY_DAYS: Record<number, string> = {
  3: "full_body_3",
  4: "upper_lower_4",
  5: "upper_lower_ppl_5",
  6: "ppl_6",
};

export const SPLIT_LABELS: Record<string, string> = {
  full_body_3: "3-day Full Body",
  upper_lower_4: "4-day Upper / Lower",
  upper_lower_ppl_5: "5-day Upper / Lower + PPL",
  ppl_6: "6-day Push / Pull / Legs",
};

export type PlannedExercise = {
  name: string;
  sets: number;
  repLo: number;
  repHi: number;
  /** Suggested working weight for the demo member (lb). */
  weight: number;
  /** Last session's logged numbers, shown as "LAST" in the tracker. */
  last?: { weight: number; reps: number } | null;
};

export type PlannedDay = { name: string; exercises: PlannedExercise[] };

const ex = (
  name: string,
  weight: number,
  repLo: number,
  repHi: number,
  last?: { weight: number; reps: number } | null,
): PlannedExercise => ({ name, sets: 2, repLo, repHi, weight, last: last ?? null });

/**
 * Day templates per split. Two working sets per exercise, rep ranges from the
 * engine's `_s(pattern, lo, hi)` slots; exercise names stand in for the
 * pattern pools until Ethan's approved list replaces them.
 */
export const SPLITS: Record<string, PlannedDay[]> = {
  full_body_3: [
    {
      name: "Full Body A",
      exercises: [
        ex("Barbell Back Squat", 185, 4, 6, { weight: 180, reps: 6 }),
        ex("Bench Press", 155, 4, 8, { weight: 150, reps: 8 }),
        ex("Seated Cable Row", 140, 6, 10, { weight: 140, reps: 9 }),
        ex("Seated DB Shoulder Press", 45, 4, 8, { weight: 45, reps: 7 }),
        ex("Leg Curl", 90, 6, 10, { weight: 85, reps: 10 }),
      ],
    },
    {
      name: "Full Body B",
      exercises: [
        ex("Romanian Deadlift", 205, 4, 8, { weight: 195, reps: 8 }),
        ex("Incline DB Press", 60, 4, 8, { weight: 55, reps: 8 }),
        ex("Lat Pulldown", 130, 4, 8, { weight: 130, reps: 7 }),
        ex("Walking Lunge", 40, 6, 10, { weight: 40, reps: 10 }),
        ex("Cable Lateral Raise", 15, 8, 12, { weight: 12.5, reps: 12 }),
      ],
    },
    {
      name: "Full Body C",
      exercises: [
        ex("Leg Press", 320, 6, 10, { weight: 310, reps: 10 }),
        ex("Weighted Chin-up", 10, 4, 8, { weight: 5, reps: 8 }),
        ex("Machine Chest Press", 140, 6, 10, { weight: 135, reps: 10 }),
        ex("Leg Extension", 110, 6, 10, { weight: 110, reps: 9 }),
        ex("Standing Calf Raise", 180, 8, 12, { weight: 170, reps: 12 }),
      ],
    },
  ],
  upper_lower_4: [
    {
      name: "Upper A",
      exercises: [
        ex("Bench Press", 155, 4, 8, { weight: 150, reps: 8 }),
        ex("Barbell Row", 145, 6, 10, { weight: 140, reps: 10 }),
        ex("Seated DB Shoulder Press", 45, 4, 8, { weight: 45, reps: 7 }),
        ex("Lat Pulldown", 130, 4, 8, { weight: 130, reps: 7 }),
        ex("Cable Triceps Pressdown", 55, 6, 10, { weight: 50, reps: 10 }),
        ex("Cable Lateral Raise", 15, 8, 12, { weight: 12.5, reps: 12 }),
      ],
    },
    {
      name: "Lower A",
      exercises: [
        ex("Barbell Back Squat", 185, 4, 6, { weight: 180, reps: 6 }),
        ex("Romanian Deadlift", 205, 4, 8, { weight: 195, reps: 8 }),
        ex("Leg Curl", 90, 6, 10, { weight: 85, reps: 10 }),
        ex("Leg Extension", 110, 6, 10, { weight: 110, reps: 9 }),
        ex("Standing Calf Raise", 180, 8, 12, { weight: 170, reps: 12 }),
        ex("Cable Crunch", 70, 8, 12, { weight: 70, reps: 12 }),
      ],
    },
    {
      name: "Upper B",
      exercises: [
        ex("Incline DB Press", 60, 4, 8, { weight: 55, reps: 8 }),
        ex("Weighted Chin-up", 10, 4, 8, { weight: 5, reps: 8 }),
        ex("Machine Chest Press", 140, 6, 10, { weight: 135, reps: 10 }),
        ex("Seated Cable Row", 140, 6, 10, { weight: 140, reps: 9 }),
        ex("EZ-Bar Curl", 60, 6, 10, { weight: 55, reps: 10 }),
        ex("Rear Delt Fly", 25, 8, 12, { weight: 22.5, reps: 12 }),
      ],
    },
    {
      name: "Lower B",
      exercises: [
        ex("Leg Press", 320, 6, 10, { weight: 310, reps: 10 }),
        ex("Hip Thrust", 225, 6, 10, { weight: 215, reps: 10 }),
        ex("Walking Lunge", 40, 6, 10, { weight: 40, reps: 10 }),
        ex("Seated Leg Curl", 95, 6, 10, { weight: 90, reps: 10 }),
        ex("Seated Calf Raise", 90, 8, 12, { weight: 90, reps: 11 }),
        ex("Hanging Knee Raise", 0, 8, 12, { weight: 0, reps: 12 }),
      ],
    },
  ],
  upper_lower_ppl_5: [
    {
      name: "Upper A",
      exercises: [
        ex("Bench Press", 155, 4, 8, { weight: 150, reps: 8 }),
        ex("Barbell Row", 145, 6, 10, { weight: 140, reps: 10 }),
        ex("Seated DB Shoulder Press", 45, 4, 8, { weight: 45, reps: 7 }),
        ex("Lat Pulldown", 130, 4, 8, { weight: 130, reps: 7 }),
        ex("Cable Triceps Pressdown", 55, 6, 10, { weight: 50, reps: 10 }),
      ],
    },
    {
      name: "Lower A",
      exercises: [
        ex("Barbell Back Squat", 185, 4, 6, { weight: 180, reps: 6 }),
        ex("Romanian Deadlift", 205, 4, 8, { weight: 195, reps: 8 }),
        ex("Leg Curl", 90, 6, 10, { weight: 85, reps: 10 }),
        ex("Standing Calf Raise", 180, 8, 12, { weight: 170, reps: 12 }),
        ex("Cable Crunch", 70, 8, 12, { weight: 70, reps: 12 }),
      ],
    },
    {
      name: "Push",
      exercises: [
        ex("Incline DB Press", 60, 4, 8, { weight: 55, reps: 8 }),
        ex("Machine Chest Press", 140, 6, 10, { weight: 135, reps: 10 }),
        ex("Cable Lateral Raise", 15, 8, 12, { weight: 12.5, reps: 12 }),
        ex("Overhead Triceps Extension", 45, 6, 10, { weight: 40, reps: 10 }),
      ],
    },
    {
      name: "Pull",
      exercises: [
        ex("Weighted Chin-up", 10, 4, 8, { weight: 5, reps: 8 }),
        ex("Seated Cable Row", 140, 6, 10, { weight: 140, reps: 9 }),
        ex("Rear Delt Fly", 25, 8, 12, { weight: 22.5, reps: 12 }),
        ex("EZ-Bar Curl", 60, 6, 10, { weight: 55, reps: 10 }),
      ],
    },
    {
      name: "Legs",
      exercises: [
        ex("Leg Press", 320, 6, 10, { weight: 310, reps: 10 }),
        ex("Hip Thrust", 225, 6, 10, { weight: 215, reps: 10 }),
        ex("Walking Lunge", 40, 6, 10, { weight: 40, reps: 10 }),
        ex("Seated Calf Raise", 90, 8, 12, { weight: 90, reps: 11 }),
      ],
    },
  ],
  ppl_6: [
    {
      name: "Push A",
      exercises: [
        ex("Bench Press", 155, 4, 8, { weight: 150, reps: 8 }),
        ex("Seated DB Shoulder Press", 45, 4, 8, { weight: 45, reps: 7 }),
        ex("Cable Lateral Raise", 15, 8, 12, { weight: 12.5, reps: 12 }),
        ex("Cable Triceps Pressdown", 55, 6, 10, { weight: 50, reps: 10 }),
      ],
    },
    {
      name: "Pull A",
      exercises: [
        ex("Barbell Row", 145, 6, 10, { weight: 140, reps: 10 }),
        ex("Lat Pulldown", 130, 4, 8, { weight: 130, reps: 7 }),
        ex("Rear Delt Fly", 25, 8, 12, { weight: 22.5, reps: 12 }),
        ex("EZ-Bar Curl", 60, 6, 10, { weight: 55, reps: 10 }),
      ],
    },
    {
      name: "Legs A",
      exercises: [
        ex("Barbell Back Squat", 185, 4, 6, { weight: 180, reps: 6 }),
        ex("Romanian Deadlift", 205, 4, 8, { weight: 195, reps: 8 }),
        ex("Leg Curl", 90, 6, 10, { weight: 85, reps: 10 }),
        ex("Standing Calf Raise", 180, 8, 12, { weight: 170, reps: 12 }),
      ],
    },
    {
      name: "Push B",
      exercises: [
        ex("Incline DB Press", 60, 4, 8, { weight: 55, reps: 8 }),
        ex("Machine Chest Press", 140, 6, 10, { weight: 135, reps: 10 }),
        ex("Overhead Triceps Extension", 45, 6, 10, { weight: 40, reps: 10 }),
        ex("Cable Lateral Raise", 15, 8, 12, { weight: 12.5, reps: 12 }),
      ],
    },
    {
      name: "Pull B",
      exercises: [
        ex("Weighted Chin-up", 10, 4, 8, { weight: 5, reps: 8 }),
        ex("Seated Cable Row", 140, 6, 10, { weight: 140, reps: 9 }),
        ex("Face Pull", 45, 8, 12, { weight: 42.5, reps: 12 }),
        ex("Hammer Curl", 30, 6, 10, { weight: 27.5, reps: 10 }),
      ],
    },
    {
      name: "Legs B",
      exercises: [
        ex("Leg Press", 320, 6, 10, { weight: 310, reps: 10 }),
        ex("Hip Thrust", 225, 6, 10, { weight: 215, reps: 10 }),
        ex("Seated Leg Curl", 95, 6, 10, { weight: 90, reps: 10 }),
        ex("Seated Calf Raise", 90, 8, 12, { weight: 90, reps: 11 }),
      ],
    },
  ],
};

/* ─── Week planning from availability ────────────────────────────────────── */

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export type WeekPlan = {
  splitKey: string;
  splitLabel: string;
  /** One entry per weekday: workout name or null (rest/unavailable). */
  assignments: (string | null)[];
  changed: boolean;
  /** Why the week looks the way it does. Shown to the member verbatim. */
  note: string;
  mode: "normal" | "reduced" | "back_to_back" | "travel" | "deload";
  /** Applied to every prescribed load. 0.6 during a deload week. */
  loadMultiplier: number;
};

/** Longest run of consecutive available days (the recovery hazard). */
function longestRun(available: boolean[]): number {
  let best = 0;
  let run = 0;
  for (const day of available) {
    run = day ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/**
 * Place `count` workouts on available days without ever stacking 3 training
 * days in a row (unless the split is built for it) — a rest day is inserted
 * after two consecutive sessions when there's room to spare.
 */
function placeWorkouts(
  available: boolean[],
  names: string[],
  allowLongRuns: boolean,
): (string | null)[] {
  const assignments: (string | null)[] = WEEKDAYS.map(() => null);
  let next = 0;
  let run = 0;
  for (let i = 0; i < WEEKDAYS.length && next < names.length; i++) {
    if (!available[i]) {
      run = 0;
      continue;
    }
    const remainingSlots = available.slice(i + 1).filter(Boolean).length;
    const remainingWork = names.length - next;
    // Skip (insert rest) only when the rest still fits every workout in.
    if (!allowLongRuns && run >= 2 && remainingSlots >= remainingWork) {
      run = 0;
      continue;
    }
    assignments[i] = names[next++];
    run += 1;
  }
  return assignments;
}

/**
 * Week planner v2 — availability plus recovery science, not just day counting:
 *  - deload flag overrides everything: same split, 60% loads, no remap
 *  - <=2 days: minimalist full-body maintenance week (excluded from stall math)
 *  - 5 days all back-to-back: downgrade to 4-day upper/lower with rest inserted
 *  - never 3+ consecutive hard days unless the member runs the 6-day split
 */
export function planWeek(
  available: boolean[],
  preferredDays: number,
  deload = false,
  /**
   * The member's own session names, in order. Passed in so a renamed or
   * rebuilt program still labels the week correctly — the split template is
   * only a fallback.
   */
  dayNames?: string[],
): WeekPlan {
  const availableCount = available.filter(Boolean).length;
  const namesFor = (fallback: PlannedDay[]) =>
    dayNames && dayNames.length ? dayNames : fallback.map((d) => d.name);

  // Travel fallback: too few days to run a split — protect the base, pause the math.
  if (availableCount <= 2) {
    const names = namesFor(SPLITS.full_body_3).slice(0, availableCount);
    const note =
      availableCount === 0
        ? "No training days marked this week. Nothing is scheduled, and this week is excluded from progression and adherence math. Mark a day open whenever you get one."
        : `Travel week: ${availableCount === 1 ? "one full-body session" : "two full-body sessions"} to hold your base. This week is excluded from progression and adherence math, so pick the plan back up when you land.`;
    return {
      splitKey: "full_body_3",
      splitLabel: availableCount === 1 ? "1-day minimalist Full Body" : "2-day minimalist Full Body",
      assignments: placeWorkouts(available, names, true),
      changed: true,
      mode: "travel",
      note,
      loadMultiplier: 1,
    };
  }

  let days = Math.max(3, Math.min(6, Math.min(availableCount, preferredDays)));
  let mode: WeekPlan["mode"] = days !== preferredDays ? "reduced" : "normal";

  // Back-to-back downgrade: 5 crammed consecutive days recover worse than 4
  // spaced ones — the fatigue would trigger a fake deload two weeks from now.
  if (days === 5 && longestRun(available) >= 4) {
    days = 4;
    mode = "back_to_back";
  }

  const splitKey = SPLIT_BY_DAYS[days];
  const template = SPLITS[splitKey];
  // Never schedule more sessions than the member's program actually has.
  const names = namesFor(template).slice(0, Math.max(1, Math.min(days, namesFor(template).length)));
  const assignments = placeWorkouts(available, names, splitKey === "ppl_6");

  if (deload) {
    return {
      splitKey,
      splitLabel: `${SPLIT_LABELS[splitKey]} · deload`,
      assignments,
      changed: true,
      mode: "deload",
      note: "Deload week programmed: same days, 60% of your working weights, every set at RIR 3-4. Your soreness data earned this, and progression resumes next week.",
      loadMultiplier: 0.6,
    };
  }

  const note =
    mode === "back_to_back"
      ? "You have 5 days but they're back-to-back, so this week runs the 4-day upper / lower with rest built in. Spacing beats squeezing."
      : mode === "reduced"
        ? `Fewer days this week, so you're on the ${SPLIT_LABELS[splitKey].toLowerCase()}. Same lifts, reshifted across the days you have.`
        : `${SPLIT_LABELS[splitKey]} on your available days. Drop a day and the program rebuilds around it. Nothing gets skipped, it reshifts.`;

  return {
    splitKey,
    splitLabel: SPLIT_LABELS[splitKey],
    assignments,
    changed: mode !== "normal",
    mode,
    note,
    loadMultiplier: 1,
  };
}

/* ─── Progression (progression.py) ───────────────────────────────────────── */

const LOWER_KEYWORDS = /squat|deadlift|leg|lunge|calf|hip thrust/i;

export function weightIncrement(name: string): number {
  return LOWER_KEYWORDS.test(name) ? 10 : 5;
}

export type ProgressionAction = "weight_up_reset" | "rep_up" | "hold" | "back_off";

/**
 * Double progression: both sets at target -> add a rep; at top of range ->
 * add weight and reset reps; two straight sessions of double misses -> back
 * off ~7.5%.
 */
export function nextPrescription(
  exercise: PlannedExercise,
  set1: number,
  set2: number,
  target: number,
): { action: ProgressionAction; note: string } {
  const completed = set1 >= target && set2 >= target;
  if (completed) {
    if (target >= exercise.repHi) {
      const inc = weightIncrement(exercise.name);
      return {
        action: "weight_up_reset",
        note: `Every set hit ${target} at the top of the range, so next session goes up ${inc} lb and resets to ${exercise.repLo} reps.`,
      };
    }
    return {
      action: "rep_up",
      note: `Every set hit ${target}, so next session targets ${target + 1} reps at the same weight.`,
    };
  }
  if (set1 < target && set2 < target) {
    return {
      action: "back_off",
      note: `Missed ${target} across the board. Miss again next session and the weight backs off about 7.5% to rebuild.`,
    };
  }
  return { action: "hold", note: `One set missed ${target}, so weight and target hold steady.` };
}

/* ─── Nutrition targets (nutrition.py build_targets) ─────────────────────── */

export const ACTIVITY_MULT: Record<string, number> = {
  sedentary: 1.35,
  light: 1.5,
  moderate: 1.65,
  high: 1.8,
};

export const GOAL_RATE: Record<string, Record<string, number>> = {
  lose_fat: { steady: -0.5, standard: -0.75, aggressive: -1.0 },
  build_muscle: { steady: 0.1, standard: 0.25, aggressive: 0.35 },
  recomp: { steady: 0.0, standard: -0.15, aggressive: -0.25 },
  get_fit: { steady: 0.0, standard: 0.0, aggressive: -0.25 },
};

export type NutritionTargets = { kcal: number; p: number; c: number; f: number; weeklyPct: number };

export function buildTargets(input: {
  sex: "male" | "female";
  age: number;
  heightIn: number;
  weightLb: number;
  activity: string;
  daysPerWeek: number;
  goal: string;
  pace: string;
}): NutritionTargets {
  const kg = input.weightLb * 0.4536;
  const cm = input.heightIn * 2.54;
  const bmr =
    10 * kg + 6.25 * cm - 5 * input.age + (input.sex === "male" ? 5 : -161);
  const maintenance = bmr * ((ACTIVITY_MULT[input.activity] ?? 1.5) + 0.02 * input.daysPerWeek);
  const weeklyPct = GOAL_RATE[input.goal]?.[input.pace] ?? 0;
  const dailyDelta = (weeklyPct / 100) * input.weightLb * (3500 / 7);
  const kcal = Math.max(Math.round((maintenance + dailyDelta) / 10) * 10, Math.round(bmr));
  const p = Math.round(
    input.weightLb * (input.goal === "lose_fat" || input.goal === "recomp" ? 1.0 : 0.9),
  );
  const f = Math.round(Math.max(input.weightLb * 0.3, 40));
  const c = Math.max(50, Math.round((kcal - p * 4 - f * 9) / 4));
  return { kcal, p, c, f, weeklyPct };
}

/* ─── Check-in reaction (engine.py rules, single-day demo cut) ───────────── */

export type StressLevel = "calm" | "normal" | "high" | "maxed";
export type HungerLevel = "low" | "ok" | "high";

export type CheckinInput = {
  soreness: number; // 0-10 muscle soreness (not joint pain)
  sleepHours: number;
  energy: number; // 0-10
  stress: StressLevel;
  hunger: HungerLevel;
  /** null = no pain; else "knee" | "low back" | "shoulder" | ... */
  pain: string | null;
  weightLb: number | null;
};

/**
 * What tonight's autopilot pass would say about this check-in. Engine v2
 * priority order: pain swap > life-stress mode > acute rest > deload watch >
 * hunger > calorie guardrails. Stress separates "life is heavy" from
 * "training is heavy" so a stressed member never gets a calorie cut, and pain
 * routes to an exercise swap instead of a full deload.
 */
export function checkinReactions(input: CheckinInput, goal: string): string[] {
  const notes: string[] = [];
  const highStress = input.stress === "high" || input.stress === "maxed";

  if (input.pain) {
    notes.push(
      `${input.pain[0].toUpperCase()}${input.pain.slice(1)} pain flagged. Tonight swaps the exercises loading it for joint-friendly variants. No deload needed for a joint issue.`,
    );
  }
  if (highStress && input.soreness < 7) {
    notes.push(
      "Stress is high but muscles are fine, so you're in life-stress mode: volume holds, intensity drops 10%, and calories don't move. Water retention from stress can mask fat loss, so the scale gets extra patience this week.",
    );
  } else if (input.soreness >= 8 && input.sleepHours < 6 && input.energy <= 3) {
    notes.push(
      "Soreness 8+, short sleep and low energy together. Tonight's update pushes your next session back a day.",
    );
  } else if (input.soreness >= 7) {
    notes.push(
      `Muscle soreness ${input.soreness}/10 logged. Three high-soreness days in a rolling five plus a stall programs a 60% deload week.`,
    );
  } else if (!input.pain) {
    notes.push("Recovery looks fine, so progression runs as planned tonight.");
  }

  if (input.hunger === "high") {
    notes.push(
      goal === "lose_fat"
        ? "High hunger while on track rotates in a satiety tip instead of cutting further."
        : "High hunger noted, so satiety tips rotate in tonight.",
    );
  } else if (input.hunger === "low" && goal === "lose_fat") {
    notes.push(
      "Low hunger on a cut gets watched: if the scale stalls while intake sits near your floor, calories hold or go up. The engine never cuts below your BMR.",
    );
  }

  notes.push(
    "Calories move ±125 at most once per 7 days, off your smoothed weight trend. One weigh-in never changes your plan.",
  );
  return notes.slice(0, 3);
}

/* ─── Quiz (forms.py INTAKE_QUIZ, demo cut) ──────────────────────────────── */

export type Dietary = {
  patterns: string[];
  allergens: string[];
  dislikes: string[];
};

export type QuizAnswers = {
  program: "jacob" | "nuno" | "custom";
  dietary?: Dietary;
  // custom-only training answers
  equipment?: "full_gym" | "home_gym";
  daysPerWeek?: number;
  sessionMinutes?: number;
  experience?: "new" | "intermediate" | "advanced";
  // nutrition answers (everyone)
  goal: string;
  sex: "male" | "female";
  age: number;
  heightIn: number;
  weightLb: number;
  activity: string;
  pace: string;
};

export type DemoConfig = {
  programName: string;
  splitKey: string;
  preferredDays: number;
  targets: NutritionTargets;
  goal: string;
  /** Food rules from the quiz, applied to the meal plan. */
  dietary: Dietary;
  /**
   * Custom builds go to the coaches first: the plan lands in the app once
   * they've reviewed it (about an hour). Jacob's and Nuno's programs are
   * already written, so they unlock the moment the quiz ends.
   */
  pending: boolean;
  /** Epoch ms the custom plan is expected to land. null when instant. */
  readyAt: number | null;
};

/** How long a custom build takes to come back from the coaches. */
export const CUSTOM_BUILD_MINUTES = 60;

/** Jacob's and Nuno's tracks are fixed; custom routes through the engine table. */
export function resolveQuiz(answers: QuizAnswers): DemoConfig {
  let splitKey: string;
  let preferredDays: number;
  let programName: string;

  if (answers.program === "jacob") {
    splitKey = "ppl_6";
    preferredDays = 6;
    programName = "Jacob's Program";
  } else if (answers.program === "nuno") {
    splitKey = "upper_lower_4";
    preferredDays = 4;
    programName = "Nuno's Program";
  } else {
    let days = answers.daysPerWeek ?? 4;
    // New-lifter cap from assign_track: 6 days -> 5, explained not hidden.
    if (answers.experience === "new" && days > 5) days = 5;
    days = Math.max(3, Math.min(6, days));
    preferredDays = days;
    splitKey = SPLIT_BY_DAYS[days];
    programName = "Custom Program";
  }

  const targets = buildTargets({
    sex: answers.sex,
    age: answers.age,
    heightIn: answers.heightIn,
    weightLb: answers.weightLb,
    activity: answers.activity,
    daysPerWeek: preferredDays,
    goal: answers.goal,
    pace: answers.pace,
  });

  const pending = answers.program === "custom";
  return {
    programName,
    splitKey,
    preferredDays,
    targets,
    goal: answers.goal,
    dietary: answers.dietary ?? { patterns: [], allergens: [], dislikes: [] },
    pending,
    readyAt: pending ? Date.now() + CUSTOM_BUILD_MINUTES * 60_000 : null,
  };
}

/** Default config when the viewer skips the quiz. */
export const DEFAULT_CONFIG: DemoConfig = {
  programName: "Nuno's Program",
  splitKey: "upper_lower_4",
  preferredDays: 4,
  targets: { kcal: 2600, p: 190, c: 280, f: 72, weeklyPct: -0.5 },
  goal: "lose_fat",
  dietary: { patterns: [], allergens: [], dislikes: [] },
  pending: false,
  readyAt: null,
};

/* ─── Exercise library (for the builder / editor) ────────────────────────── */

/**
 * Pool the member picks from when editing a session or building a program
 * from scratch. Grouped by movement pattern so swaps stay like-for-like —
 * the same guardrail the engine's EXERCISE_POOLS enforce server-side.
 */
export const EXERCISE_LIBRARY: { group: string; items: string[] }[] = [
  {
    group: "Chest",
    items: [
      "Bench Press",
      "Incline DB Press",
      "Machine Chest Press",
      "Cable Fly",
      "Push-up",
      "Dip",
    ],
  },
  {
    group: "Back",
    items: [
      "Barbell Row",
      "Seated Cable Row",
      "Lat Pulldown",
      "Weighted Chin-up",
      "Chest-Supported Row",
      "Straight-Arm Pulldown",
    ],
  },
  {
    group: "Legs",
    items: [
      "Barbell Back Squat",
      "Romanian Deadlift",
      "Leg Press",
      "Hip Thrust",
      "Walking Lunge",
      "Bulgarian Split Squat",
      "Leg Curl",
      "Seated Leg Curl",
      "Leg Extension",
    ],
  },
  {
    group: "Shoulders",
    items: [
      "Seated DB Shoulder Press",
      "Cable Lateral Raise",
      "DB Lateral Raise",
      "Rear Delt Fly",
      "Face Pull",
    ],
  },
  {
    group: "Arms",
    items: [
      "EZ-Bar Curl",
      "Hammer Curl",
      "Incline DB Curl",
      "Cable Triceps Pressdown",
      "Overhead Triceps Extension",
      "Skullcrusher",
    ],
  },
  {
    group: "Calves & core",
    items: [
      "Standing Calf Raise",
      "Seated Calf Raise",
      "Cable Crunch",
      "Hanging Knee Raise",
      "Plank",
    ],
  },
];

/** Sensible starting prescription for an exercise added by hand. */
export function defaultPrescription(name: string): PlannedExercise {
  const isCompound =
    /squat|deadlift|bench|press|row|chin|pulldown|lunge|thrust|dip|push-up/i.test(name);
  const isSmall = /raise|fly|curl|pressdown|extension|crunch|plank|face pull/i.test(name);
  return {
    name,
    sets: isSmall ? 3 : 2,
    repLo: isCompound ? 5 : isSmall ? 10 : 8,
    repHi: isCompound ? 8 : isSmall ? 15 : 12,
    weight: 0,
    last: null,
  };
}

/** A fresh, empty day for the from-scratch builder. */
export function blankDay(index: number): PlannedDay {
  return { name: `Day ${index + 1}`, exercises: [] };
}
