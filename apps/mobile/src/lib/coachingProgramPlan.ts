import type {
  CoachingProgram,
  CoachingProgramWorkout,
  SavedRoutinePreview,
  WorkoutPlan,
} from "../types";

function parseSets(value?: string | number | null): number {
  if (value == null || value === "") return 3;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  const match = String(value).match(/\d+/);
  const n = match ? parseInt(match[0], 10) : 3;
  return Number.isFinite(n) && n > 0 ? n : 3;
}

function parseReps(value?: string | number | null): number {
  if (value == null || value === "") return 10;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  const match = String(value).match(/\d+/);
  const n = match ? parseInt(match[0], 10) : 10;
  return Number.isFinite(n) && n > 0 ? n : 10;
}

// Honor the coach's prescribed per-exercise rest when present (strength mains
// are prescribed 240-300s); fall back to 90s only when none was set. The
// backend ships rest_sec on each exercise even though the TS type omits it.
function parseRest(value?: string | number | null): number {
  if (value == null || value === "") return 90;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  const match = String(value).match(/\d+/);
  const n = match ? parseInt(match[0], 10) : 90;
  return Number.isFinite(n) && n > 0 ? n : 90;
}

/** First name for coach attribution copy in the app. */
export function coachFirstName(coachName: string): string {
  const trimmed = coachName.trim();
  if (!trimmed) {
    return "Your coach";
  }
  return trimmed.split(/\s+/)[0] ?? trimmed;
}

/** Subtitle for coach-assigned workouts on preview and calendar cards. */
export function coachingWorkoutSubtitle(
  coachName: string,
  weekMeta?: string | null,
): string {
  const first = coachFirstName(coachName);
  const base = `Your coach ${first} gave you this`;
  const meta = weekMeta?.trim();
  if (meta && meta !== "Ready" && /^Week\b/i.test(meta)) {
    return `${base} · ${meta}`;
  }
  return base;
}

export function coachingRoutinePreviewSubtitle(
  routine: { badgeLabel?: string; metaRight?: string; description?: string },
  coachName?: string | null,
): string | null {
  if (routine.badgeLabel === "Coaching" && coachName?.trim()) {
    return coachingWorkoutSubtitle(coachName, routine.metaRight);
  }
  const description = routine.description?.trim();
  return description || null;
}

export function coachingWorkoutToPlan(
  workout: CoachingProgramWorkout,
  args: { programName: string; weekNumber: number },
): WorkoutPlan {
  const exercises = (workout.exercises ?? [])
    .filter((ex) => ex.name?.trim())
    .map((ex) => ({
      name: ex.name.trim(),
      sets: parseSets(ex.sets),
      reps: parseReps(ex.reps),
      duration_sec: null,
      rest_sec: parseRest((ex as { rest_sec?: string | number | null }).rest_sec),
      notes: ex.notes?.trim() || null,
    }));

  const title = workout.name?.trim() || `Week ${args.weekNumber} session`;
  return {
    title,
    workout_type: "hypertrophy",
    estimated_minutes: Math.max(30, Math.min(90, exercises.length * 8)),
    muscle_groups: [],
    equipment: [],
    blocks: [{ name: title, exercises }],
    notes: `${args.programName} · Week ${args.weekNumber}`,
  };
}

export function coachingWorkoutToRoutine(
  workout: CoachingProgramWorkout,
  args: {
    program: CoachingProgram;
    weekNumber: number;
    coachName?: string | null;
    scheduledWorkoutId?: string | null;
  },
): SavedRoutinePreview {
  const plan = coachingWorkoutToPlan(workout, {
    programName: args.program.name,
    weekNumber: args.weekNumber,
  });
  const day = workout.day ?? 1;
  const metaRight = `Week ${args.weekNumber} · Day ${day}`;
  const coachName = args.coachName?.trim();
  return {
    id: `coaching-${args.program.id}-w${args.weekNumber}-d${day}`,
    title: plan.title || workout.name,
    description: coachName
      ? coachingWorkoutSubtitle(coachName, metaRight)
      : plan.notes || "",
    metaLeft: `${workout.exercises?.length ?? 0} exercises`,
    metaRight,
    badgeLabel: "Coaching",
    workoutPlan: plan,
    scheduledWorkoutId: args.scheduledWorkoutId ?? undefined,
  };
}

export interface CoachingWorkoutContext {
  programId: string;
  week: number;
  day: number;
  clientId: string;
}

export function coachingLogsFromSession(
  session: import("../types").ActiveSessionPreview,
): Array<{
  exercise_name: string;
  set_number: number;
  reps?: number;
  weight_lbs?: number;
  notes?: string;
}> {
  const logs: Array<{
    exercise_name: string;
    set_number: number;
    reps?: number;
    weight_lbs?: number;
    notes?: string;
  }> = [];

  for (const exercise of session.exercises) {
    exercise.sets.forEach((set, index) => {
      if (!set.completed || set.skipped) return;
      const reps = parseInt(set.loggedReps, 10);
      const weight = parseFloat(set.loggedWeight);
      logs.push({
        exercise_name: exercise.name,
        set_number: index + 1,
        ...(Number.isFinite(reps) ? { reps } : {}),
        ...(Number.isFinite(weight)
          ? {
              weight_lbs:
                set.weightUnit === "kg" ? Math.round(weight * 2.20462 * 10) / 10 : weight,
            }
          : {}),
        ...(set.notes?.trim() ? { notes: set.notes.trim() } : {}),
      });
    });
  }
  return logs;
}

export function sessionKeyForCoachingWorkout(week: number, day: number): string {
  return `${week}:${day}`;
}

function normalizeWorkoutName(value?: string | null): string {
  return (value ?? "").trim().toLowerCase();
}

function coerceMetaInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return undefined;
}

/** True when a finished session title matches a plan day name (allows brand prefixes). */
export function coachingWorkoutNamesMatch(
  planName: string | null | undefined,
  sessionTitle: string | null | undefined,
): boolean {
  const plan = normalizeWorkoutName(planName);
  const title = normalizeWorkoutName(sessionTitle);
  if (!plan || !title) return false;
  if (plan === title) return true;
  // Active sessions title-case and may prefix the program ("Fitfo Upper A").
  if (title.endsWith(plan) || plan.endsWith(title)) return true;
  if (plan.length >= 4 && title.includes(plan)) return true;
  return false;
}

/**
 * Match a finished workout's title back to a plan day in the given week so a
 * completion made outside the plan's own "Start" button can still be recorded
 * as a coaching session. Comparison is case-insensitive/trimmed to tolerate the
 * title-casing applied when a workout becomes an active session. Returns null
 * when there's no active program, no matching (non-rest) day, or a blank title.
 */
export function findCoachingPlanDayByName(
  program: CoachingProgram | null | undefined,
  weekNumber: number | null | undefined,
  title: string | null | undefined,
): { week: number; day: number; name: string; program_id: string } | null {
  if (!program) return null;
  const week = weekNumber ?? 1;
  const target = normalizeWorkoutName(title);
  if (!target) return null;
  const workouts = program.weeks?.[week - 1]?.workouts ?? [];
  for (let i = 0; i < workouts.length; i += 1) {
    const workout = workouts[i];
    if ((workout.exercises?.length ?? 0) === 0) continue;
    if (!coachingWorkoutNamesMatch(workout.name, title)) continue;
    return {
      week,
      day: workout.day ?? i + 1,
      name: workout.name,
      program_id: program.id,
    };
  }
  return null;
}

/** Program week index (1-based) for a completion timestamp from `start_date`. */
export function programWeekForCompletedAt(
  program: CoachingProgram | null | undefined,
  completedAt: string | Date | null | undefined,
): number | null {
  if (!program) return null;
  const weekCount = program.weeks?.length ?? 0;
  if (weekCount <= 0) return null;
  const startRaw = program.start_date?.trim();
  if (!startRaw) return 1;
  const startMs = Date.parse(`${startRaw.slice(0, 10)}T00:00:00.000Z`);
  const completedMs =
    completedAt instanceof Date
      ? completedAt.getTime()
      : Date.parse(String(completedAt ?? ""));
  if (!Number.isFinite(startMs) || !Number.isFinite(completedMs)) return 1;
  const elapsedDays = Math.floor((completedMs - startMs) / 86_400_000);
  return Math.max(1, Math.min(weekCount, Math.floor(elapsedDays / 7) + 1));
}

/**
 * Match a finished workout title to the plan day in the week that contained
 * `completedAt` (not necessarily the current calendar week). Falls back to
 * `fallbackWeek` when start_date / timestamp math is unavailable.
 */
export function findCoachingPlanDayByCompletedWorkout(
  program: CoachingProgram | null | undefined,
  title: string | null | undefined,
  completedAt: string | Date | null | undefined,
  fallbackWeek?: number | null,
): { week: number; day: number; name: string; program_id: string } | null {
  const week =
    programWeekForCompletedAt(program, completedAt) ?? fallbackWeek ?? 1;
  return findCoachingPlanDayByName(program, week, title);
}

type CoachingSessionLike = {
  day?: number | null;
  completed_at?: string | null;
  notes?: string | null;
};

/**
 * True when an existing coaching session already covers this plan day.
 * Same-named sessions from other weeks must not block the target week.
 */
export function coachingSessionAlreadyCoversPlanDay(
  sessions: CoachingSessionLike[] | null | undefined,
  matched: { week: number; day: number; name: string },
): boolean {
  const key = sessionKeyForCoachingWorkout(matched.week, matched.day);
  return (sessions ?? []).some((s) => {
    if (!s.completed_at) return false;
    const meta = parseCoachingSessionNotes(s.notes);
    const sessionWeek = meta.week ?? matched.week;
    const sessionDay = meta.day ?? s.day;
    if (
      sessionDay != null &&
      sessionKeyForCoachingWorkout(sessionWeek, sessionDay) === key
    ) {
      return true;
    }
    if (sessionWeek !== matched.week) return false;
    return coachingWorkoutNamesMatch(matched.name, meta.name);
  });
}

export function isProgramWeekLocked(week?: { status?: string; workouts?: unknown[] } | null): boolean {
  if (!week) return true;
  if (week.status === "locked") return true;
  return (week.workouts?.length ?? 0) === 0 && week.status !== "generated";
}

export function countGeneratedWeeks(weeks: { status?: string; workouts?: unknown[] }[]): number {
  return weeks.filter((w) => !isProgramWeekLocked(w)).length;
}

/**
 * Calendar `current_week` can land on a locked rolling week before Monday
 * check-in unlocks it. Prefer the latest trainable week so Training Plan stays
 * usable, while callers can still detect that a newer week is waiting.
 */
export function resolveTrainableProgramWeek(
  weeks: { status?: string; workouts?: unknown[] }[],
  calendarWeek: number | null | undefined,
): {
  displayWeek: number;
  calendarWeek: number;
  calendarWeekLocked: boolean;
  hasTrainableWeek: boolean;
} {
  const total = weeks.length;
  if (!total) {
    return {
      displayWeek: 1,
      calendarWeek: 1,
      calendarWeekLocked: true,
      hasTrainableWeek: false,
    };
  }
  const cal = Math.min(Math.max(calendarWeek ?? 1, 1), total);
  const calLocked = isProgramWeekLocked(weeks[cal - 1]);
  if (!calLocked) {
    return {
      displayWeek: cal,
      calendarWeek: cal,
      calendarWeekLocked: false,
      hasTrainableWeek: true,
    };
  }
  for (let i = cal - 1; i >= 1; i -= 1) {
    if (!isProgramWeekLocked(weeks[i - 1])) {
      return {
        displayWeek: i,
        calendarWeek: cal,
        calendarWeekLocked: true,
        hasTrainableWeek: true,
      };
    }
  }
  for (let i = cal + 1; i <= total; i += 1) {
    if (!isProgramWeekLocked(weeks[i - 1])) {
      return {
        displayWeek: i,
        calendarWeek: cal,
        calendarWeekLocked: true,
        hasTrainableWeek: true,
      };
    }
  }
  return {
    displayWeek: cal,
    calendarWeek: cal,
    calendarWeekLocked: true,
    hasTrainableWeek: false,
  };
}

/**
 * Resolve which program workout to launch when a member taps "Start workout".
 * Prefers the workout whose `day` matches the dashboard's target day, else the
 * first week workout that actually has exercises. Returns null when nothing is
 * trainable (caller should fall back to opening the plan).
 */
export function resolveCoachingWorkoutToStart({
  program,
  weekNumber,
  day,
}: {
  program: CoachingProgram | null | undefined;
  weekNumber: number;
  day?: number | null;
}): { workout: CoachingProgramWorkout; weekNumber: number } | null {
  const weeks = program?.weeks ?? [];
  if (!weeks.length) return null;
  const safeWeek = Math.max(0, Math.min(weeks.length, weekNumber) - 1);
  const week = weeks[safeWeek];
  const workouts = week?.workouts ?? [];
  const byDay =
    day != null
      ? workouts.find((w, idx) => (w.day ?? idx + 1) === day)
      : null;
  const workout =
    byDay ?? workouts.find((w) => (w.exercises?.length ?? 0) > 0) ?? null;
  if (!workout || (workout.exercises?.length ?? 0) === 0) return null;
  return { workout, weekNumber: safeWeek + 1 };
}

/** True when at least one week has real generated workouts to train from. */
export function hasTrainableCoachingProgram(
  program: { weeks?: { status?: string; workouts?: unknown[] }[] } | null | undefined,
): boolean {
  if (!program?.weeks?.length) return false;
  return countGeneratedWeeks(program.weeks) > 0;
}

export function parseCoachingSessionNotes(
  notes?: string | Record<string, unknown> | null,
): {
  week?: number;
  day?: number;
  name?: string;
  program_id?: string;
} {
  if (notes == null) return {};

  const fromObject = (parsed: Record<string, unknown>) => ({
    week: coerceMetaInt(parsed.week),
    day: coerceMetaInt(parsed.day),
    name: typeof parsed.name === "string" ? parsed.name : undefined,
    program_id:
      typeof parsed.program_id === "string" ? parsed.program_id : undefined,
  });

  if (typeof notes === "object" && !Array.isArray(notes)) {
    return fromObject(notes);
  }

  const text = String(notes).trim();
  if (!text) return {};
  try {
    if (text.startsWith("{")) {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      return fromObject(parsed);
    }
  } catch {
    // Plain-text legacy notes.
  }
  return { name: text };
}
