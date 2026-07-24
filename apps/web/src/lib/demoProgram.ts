/**
 * Client-side port of the FitFo programming rules that the coaches work from
 * (the training and nutrition services in apps/api):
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
 * days in a row (unless the split is built for it). A rest day is inserted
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

/* ─── Rebuilding a week's sessions when days are lost ────────────────────── */

/**
 * Movement bucket for an exercise, in priority order. Legs is tested first so
 * "Leg Curl" and "Seated Leg Curl" land in legs rather than arms.
 */
const MOVEMENT_GROUPS: { group: string; re: RegExp }[] = [
  { group: "legs", re: /squat|deadlift|\bleg\b|lunge|calf|hip thrust|glute/i },
  { group: "push", re: /bench|chest|\bfly\b|push-?up|\bdip\b/i },
  { group: "pull", re: /\brow\b|pulldown|chin-?up|pull-?up|pullover|shrug/i },
  { group: "delts", re: /shoulder press|lateral|rear delt|face pull|overhead press/i },
  { group: "arms", re: /curl|pressdown|triceps|skullcrusher/i },
  { group: "core", re: /crunch|plank|knee raise|rollout/i },
];

function movementGroup(name: string): string {
  for (const { group, re } of MOVEMENT_GROUPS) if (re.test(name)) return group;
  return "push";
}

/** Session names for a rebuilt week of `count` sessions. */
function rebuiltNames(count: number): string[] {
  if (count <= 3) return ["Full Body A", "Full Body B", "Full Body C"].slice(0, count);
  if (count === 4) return SPLITS.upper_lower_4.map((d) => d.name);
  if (count === 5) return SPLITS.upper_lower_ppl_5.map((d) => d.name);
  return SPLITS.ppl_6.map((d) => d.name);
}

/**
 * Rebuild the member's own program into `count` balanced sessions.
 *
 * This is the answer to losing days: a 4-day upper/lower run over 3 days as
 * written trains upper twice and lower once, which is a lopsided week rather
 * than a shorter one. Dealing the member's actual exercises round-robin by
 * movement pattern keeps every muscle in the week at a similar frequency, and
 * keeps their own lifts (including anything they swapped in) instead of
 * dropping them for a stock template.
 */
export function rebuildSessions(source: PlannedDay[], count: number): PlannedDay[] {
  const names = rebuiltNames(Math.max(1, count));
  const days: PlannedDay[] = names.map((name) => ({ name, exercises: [] }));

  // Dedupe by exercise name. The same lift usually appears on more than one
  // day of a split, and a rebuilt session shouldn't run it twice.
  const seen = new Set<string>();
  const buckets = new Map<string, PlannedExercise[]>();
  for (const day of source) {
    for (const exercise of day.exercises) {
      const key = exercise.name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const group = movementGroup(exercise.name);
      const bucket = buckets.get(group);
      if (bucket) bucket.push(exercise);
      else buckets.set(group, [exercise]);
    }
  }

  // Cap length so a rebuilt session is still finishable in one gym trip.
  const cap = count <= 2 ? 7 : 6;

  // Deal one pattern at a time across every session before moving to the next.
  // Dealing a whole bucket out first would front-load the earliest day with
  // legs and leave it without a press or a pull, which is the lopsided week
  // this is supposed to fix.
  const hasStock = () => MOVEMENT_GROUPS.some(({ group }) => buckets.get(group)?.length);
  let from = 0;
  while (days.some((d) => d.exercises.length < cap) && hasStock()) {
    let picked = -1;
    for (let k = 0; k < MOVEMENT_GROUPS.length; k++) {
      const i = (from + k) % MOVEMENT_GROUPS.length;
      if (buckets.get(MOVEMENT_GROUPS[i].group)?.length) {
        picked = i;
        break;
      }
    }
    if (picked < 0) break;
    const queue = buckets.get(MOVEMENT_GROUPS[picked].group)!;
    for (const day of days) {
      if (!queue.length) break;
      if (day.exercises.length >= cap) continue;
      day.exercises.push(queue.shift()!);
    }
    from = picked + 1;
  }

  return days;
}

/* ─── Week proposals ─────────────────────────────────────────────────────── */

/** One of the two ways a lost-days week can be run. */
export type WeekChoice = {
  id: string;
  title: string;
  /** What this option actually does to the week. */
  detail: string;
  /** Why a member would pick it over the other one. */
  tradeoff: string;
  recommended: boolean;
  /**
   * True when the sessions themselves get rewritten rather than reordered.
   * Those go to Jacob and Nuno before they land; a reorder is instant.
   */
  needsCoach: boolean;
  plan: WeekPlan;
  sessions: PlannedDay[];
};

export type WeekProposal = {
  /**
   * "settled": the week runs as written.
   * "structural": running it as written would change what the week trains, so
   * the member gets the reason and two ways out instead of a silent reshuffle.
   */
  kind: "settled" | "structural";
  /** The week as it stands right now, before any choice is made. */
  plan: WeekPlan;
  sessions: PlannedDay[];
  /** Plain-English reason the week can't just run as written. */
  reason: string;
  choices: WeekChoice[];
};

function buildPlan(
  available: boolean[],
  sessions: PlannedDay[],
  opts: {
    splitKey: string;
    label: string;
    note: string;
    mode: WeekPlan["mode"];
    changed: boolean;
    allowLongRuns?: boolean;
    loadMultiplier?: number;
  },
): WeekPlan {
  return {
    splitKey: opts.splitKey,
    splitLabel: opts.label,
    assignments: placeWorkouts(
      available,
      sessions.map((s) => s.name),
      opts.allowLongRuns ?? false,
    ),
    changed: opts.changed,
    note: opts.note,
    mode: opts.mode,
    loadMultiplier: opts.loadMultiplier ?? 1,
  };
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** "Upper A, Lower A and Upper B": session lists read to the member as prose. */
function listOf(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Week planner v3.
 *
 * Placement (which day each session lands on) is automatic and silent. Anything
 * that changes *what the week trains* is not: the member gets the reason in
 * their own session names and two real options, because "your program shrank"
 * is a coaching decision rather than a scheduling one.
 */
export function proposeWeek(
  available: boolean[],
  program: PlannedDay[],
  deload = false,
): WeekProposal {
  const count = available.filter(Boolean).length;
  const runLength = longestRun(available);
  const programDays = Math.max(1, program.length);
  const settled = (plan: WeekPlan, sessions: PlannedDay[]): WeekProposal => ({
    kind: "settled",
    plan,
    sessions,
    reason: "",
    choices: [],
  });

  // A deload is already the coaches' answer to a hard block, so it isn't put
  // back to the member as a question.
  if (deload) {
    return settled(
      buildPlan(available, program, {
        splitKey: "deload",
        label: "Deload week",
        mode: "deload",
        changed: true,
        loadMultiplier: 0.6,
        // The week card prepends "Deload programmed:" itself, so the note
        // must not repeat the label or the banner reads doubled.
        note: "Same sessions, 60% of your working weights, every set left 3 to 4 reps short. Your check-ins earned this and you are back on full loads next week.",
      }),
      program,
    );
  }

  if (count === 0) {
    return settled(
      buildPlan(available, program, {
        splitKey: "none",
        label: "No training days",
        mode: "travel",
        changed: true,
        note: "No days marked available this week. Nothing is scheduled and nothing counts against you. Mark a day the moment you get one back.",
      }),
      program,
    );
  }

  /* Enough days for the program as written. */
  if (count >= programDays) {
    // Five hard days stacked back to back recover worse than four spaced out,
    // and the debt usually shows up as a stall a fortnight later, not this week.
    //
    // Only a 5-day program with exactly 5 days to put it in is at risk: with
    // spare days the placer inserts the rest itself, and a 6-day push/pull/legs
    // is built to run consecutively in the first place.
    if (programDays === 5 && count === 5 && runLength >= 4) {
      const spaced = rebuildSessions(program, 4);
      const middle = Math.floor(program.length / 2);
      const lightened = program.map((day, i) =>
        i === middle
          ? { name: `${day.name} (lighter)`, exercises: day.exercises.slice(0, 4) }
          : day,
      );
      return {
        kind: "structural",
        plan: buildPlan(available, program, {
          splitKey: "as_written",
          label: `${programDays}-day, back to back`,
          mode: "back_to_back",
          changed: false,
          allowLongRuns: true,
          note: `Your available days run ${runLength} in a row. Pick how you want to handle it.`,
        }),
        sessions: program,
        reason: `You have ${count} days but ${runLength} of them run back to back. Training hard on consecutive days is fine once. A whole block of it is where soreness stops clearing and lifts start stalling a fortnight later.`,
        choices: [
          {
            id: "space",
            title: "Four sessions with rest built in",
            detail:
              "Your lifts get folded into four sessions and a rest day goes inside the run.",
            tradeoff:
              "Same weekly volume for every muscle, one less session, and you actually recover between the hard days.",
            recommended: true,
            needsCoach: true,
            sessions: spaced,
            plan: buildPlan(available, spaced, {
              splitKey: "upper_lower_4",
              label: "4-day Upper / Lower",
              mode: "back_to_back",
              changed: true,
              note: "Rebuilt as four sessions with a rest day inside the run. Spacing beats squeezing, and your weekly volume per muscle is unchanged.",
            }),
          },
          {
            id: "lighten",
            title: `Keep all ${count} days, lighten the middle one`,
            detail: `Every session stays where it is. ${program[middle]?.name ?? "The middle session"} drops to four exercises so it stops adding fatigue.`,
            tradeoff:
              "You keep the frequency you asked for. Slightly less total volume, and the middle session becomes a pump day rather than a hard one.",
            recommended: false,
            needsCoach: false,
            sessions: lightened,
            plan: buildPlan(available, lightened, {
              splitKey: "as_written",
              label: `${programDays}-day, middle session lightened`,
              mode: "back_to_back",
              changed: true,
              allowLongRuns: true,
              note: "All your days kept. The middle session of the run is trimmed to four exercises so the block stops digging a hole.",
            }),
          },
        ],
      };
    }

    return settled(
      buildPlan(available, program, {
        splitKey: "as_written",
        label: `${programDays}-day program`,
        mode: "normal",
        changed: false,
        allowLongRuns: programDays >= 6,
        note: `Your ${programDays} sessions across the days you marked available. Mark a day off and the week gets rebuilt around it rather than quietly dropping a session.`,
      }),
      program,
    );
  }

  /* Fewer days than the program needs: the frequency decision. */
  const rebuilt = rebuildSessions(program, count);
  const kept = program.slice(0, count);
  const carried = program.slice(count).map((d) => d.name);
  const trained = new Set(kept.flatMap((d) => d.exercises.map((e) => movementGroup(e.name))));
  const missing = ["legs", "push", "pull"].filter((g) => !trained.has(g));
  const maintenance = count <= 2;

  const reason = maintenance
    ? `Only ${count} ${plural(count, "day", "days")} this week against your ${programDays}-day program. That is not enough to run the split, so the job changes from making progress to holding what you have built. A week like this will not count against your progress.`
    : `You have ${count} days and your program runs ${programDays}. Straight through, that gives you ${kept.map((d) => d.name).join(", ")}${
        missing.length
          ? `, so ${listOf(missing)} ${plural(missing.length, "gets", "get")} skipped entirely`
          : ", which trains some muscles twice and others once"
      }. That is a lopsided week, not a shorter one.`;

  return {
    kind: "structural",
    plan: buildPlan(available, kept, {
      splitKey: "as_written",
      label: `${count} of ${programDays} sessions`,
      mode: "reduced",
      changed: true,
      note: `${count} ${plural(count, "day", "days")} available against a ${programDays}-day program. Pick how you want the week to run.`,
    }),
    sessions: kept,
    reason,
    choices: [
      {
        id: "rebuild",
        title: maintenance
          ? `${count} full-body ${plural(count, "session", "sessions")}`
          : `Rebuild the week as ${count} sessions`,
        detail: maintenance
          ? "Your own lifts, folded into whole-body sessions so everything gets touched at least once."
          : `Your lifts get redealt across ${count} sessions so every pattern still shows up in the week.`,
        tradeoff: maintenance
          ? "You hold your strength and your joints get a break. You will not add weight this week, and that is the point."
          : "Nothing gets skipped and no muscle gets trained twice as often as another. Each session is a bit broader than usual.",
        recommended: true,
        needsCoach: true,
        sessions: rebuilt,
        plan: buildPlan(available, rebuilt, {
          splitKey: count <= 3 ? "full_body_3" : SPLIT_BY_DAYS[count] ?? "as_written",
          label: maintenance
            ? `${count}-day maintenance`
            : count <= 3
              ? `${count}-day Full Body`
              : SPLIT_LABELS[SPLIT_BY_DAYS[count]] ?? `${count}-day`,
          mode: maintenance ? "travel" : "reduced",
          changed: true,
          note: maintenance
            ? `Rebuilt as ${count} whole-body ${plural(count, "session", "sessions")} to hold your base. Short weeks like this are left out of your progress math, so nothing here counts against you.`
            : `Rebuilt as ${count} balanced sessions using your own lifts, so every pattern is still trained this week.`,
        }),
      },
      {
        id: "carry",
        title: maintenance
          ? "Train what you can, leave the rest"
          : `Run ${count} sessions and carry the rest over`,
        detail: carried.length
          ? `You run ${listOf(kept.map((d) => d.name))} this week, and ${listOf(carried)} ${plural(carried.length, "leads", "lead")} next week instead of being skipped.`
          : "Your sessions stay exactly as written and pick up where they left off.",
        tradeoff:
          "Your sessions stay untouched and your progression carries on unbroken. This week is lopsided, but it evens out across the fortnight.",
        recommended: false,
        needsCoach: false,
        sessions: kept,
        plan: buildPlan(available, kept, {
          splitKey: "as_written",
          label: `${count} of ${programDays} sessions`,
          mode: "reduced",
          changed: true,
          note: carried.length
            ? `Running your program in order and carrying ${listOf(carried)} into next week. Nothing is skipped, the rotation just shifts.`
            : "Running your program in order across the days you have.",
        }),
      },
    ],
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
 * What the plan takes from this check-in, in the standing-weekly-rules voice:
 * what the rules do with a day like this, reviewed weekly. Nothing here
 * promises a same-day personal move on one check-in.
 * Priority: pain first, then life stress vs training stress, then recovery,
 * then hunger, then the calorie guardrails.
 */
export function checkinReactions(input: CheckinInput, goal: string): string[] {
  const notes: string[] = [];
  const highStress = input.stress === "high" || input.stress === "maxed";

  if (input.pain) {
    notes.push(
      `${input.pain[0].toUpperCase()}${input.pain.slice(1)} pain flagged. Exercises loading that joint get swapped for joint-friendly angles in your next weekly rewrite. A sore joint needs a different movement, not a lighter week.`,
    );
  }
  if (highStress && input.soreness < 7) {
    notes.push(
      "Stress is high but your muscles are fine, so the plan holds your volume and eases intensity rather than cutting food. Stress holds water, which can hide fat loss, so the scale gets patience this week.",
    );
  } else if (input.soreness >= 8 && input.sleepHours < 6 && input.energy <= 3) {
    notes.push(
      "Soreness 8+, short sleep and low energy logged together. Days like this next to stalled lifts are what earn a lighter week in the weekly rewrite.",
    );
  } else if (input.soreness >= 7) {
    notes.push(
      `Muscle soreness ${input.soreness}/10 logged. A run of days like this next to stalled lifts is what earns a lighter week in the weekly rewrite.`,
    );
  } else if (!input.pain) {
    notes.push("Recovery looks good, so the plan carries on as written.");
  }

  if (input.hunger === "high") {
    notes.push(
      goal === "lose_fat"
        ? "Hunger is high while the scale is on track, so the plan leans on food that fills you up rather than a smaller target."
        : "Hunger is high, so expect fuller, higher-volume meals in your plan.",
    );
  } else if (input.hunger === "low" && goal === "lose_fat") {
    notes.push(
      "Low hunger on a cut is worth watching. If the scale stalls while you are eating this little, the plan holds or raises your calories instead of cutting again.",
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
  /** Intake body weight (lb); the starting point of the member's trend. */
  weightLb: number;
  /**
   * Food rules, asked on the meal plan add-on rather than the intake. Empty
   * for every member who has not taken the add-on, which leaves the food
   * pools unfiltered.
   */
  dietary: Dietary;
  /**
   * True while the coaches are still writing a custom program. Jacob's and
   * Nuno's standard programs are already built, so those open immediately.
   * Every custom program is written by hand, so the member is told it is being
   * built. Never a time promise, a countdown or an estimate.
   */
  pending: boolean;
};

/** The one line the app uses everywhere a custom program is still being written. */
export const PROGRAM_BUILDING_LINE =
  "Your program is being built by the team. It lands here once they have approved it.";

/** Row-sized version of the same fact, for places that show one short line. */
export const PROGRAM_BUILDING_SHORT = "Being built by the team";

/**
 * The meal plan is a paid add-on: Jacob and Nuno write the meals by hand around
 * each member's targets, so it is priced on top of the membership.
 *
 * The tracking is NOT gated. Targets, macro rings and food logging come with
 * every membership, because a member who cannot log is a member the coaches
 * cannot coach, and what they log is what drives the whole plan.
 */
/**
 * A one-time upgrade, not a subscription: paying it includes written meal plans
 * for the rest of the current month, which is why this string carries no "/mo".
 */
export const MEAL_PLAN_PRICE = "$30";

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
    weightLb: answers.weightLb,
    dietary: answers.dietary ?? { patterns: [], allergens: [], dislikes: [] },
    pending,
  };
}

/** Default config when the viewer skips the quiz. */
export const DEFAULT_CONFIG: DemoConfig = {
  programName: "Nuno's Program",
  splitKey: "upper_lower_4",
  preferredDays: 4,
  targets: { kcal: 2600, p: 190, c: 280, f: 72, weeklyPct: -0.5 },
  goal: "lose_fat",
  weightLb: 178,
  dietary: { patterns: [], allergens: [], dislikes: [] },
  pending: false,
};

/* ─── Exercise library (for the builder / editor) ────────────────────────── */

/**
 * Pool the member picks from when editing a session or building a program
 * from scratch. Grouped by movement pattern so swaps stay like-for-like,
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
