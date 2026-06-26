import type {
  CoachingProgram,
  CoachingProgramWorkout,
  SavedRoutinePreview,
  WorkoutPlan,
} from "../types";

function parseSets(value?: string | null): number {
  if (!value) return 3;
  const match = String(value).match(/\d+/);
  const n = match ? parseInt(match[0], 10) : 3;
  return Number.isFinite(n) && n > 0 ? Math.min(n, 10) : 3;
}

function parseReps(value?: string | null): number {
  if (!value) return 10;
  const match = String(value).match(/\d+/);
  const n = match ? parseInt(match[0], 10) : 10;
  return Number.isFinite(n) && n > 0 ? n : 10;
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
      rest_sec: 90,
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
    scheduledWorkoutId?: string | null;
  },
): SavedRoutinePreview {
  const plan = coachingWorkoutToPlan(workout, {
    programName: args.program.name,
    weekNumber: args.weekNumber,
  });
  const day = workout.day ?? 1;
  return {
    id: `coaching-${args.program.id}-w${args.weekNumber}-d${day}`,
    title: plan.title || workout.name,
    description: plan.notes || undefined,
    metaLeft: `${workout.exercises?.length ?? 0} exercises`,
    metaRight: `Week ${args.weekNumber}`,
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

export function parseCoachingSessionNotes(notes?: string | null): {
  week?: number;
  day?: number;
  name?: string;
  program_id?: string;
} {
  if (!notes?.trim()) return {};
  try {
    if (notes.trim().startsWith("{")) {
      const parsed = JSON.parse(notes) as Record<string, unknown>;
      return {
        week: typeof parsed.week === "number" ? parsed.week : undefined,
        day: typeof parsed.day === "number" ? parsed.day : undefined,
        name: typeof parsed.name === "string" ? parsed.name : undefined,
        program_id: typeof parsed.program_id === "string" ? parsed.program_id : undefined,
      };
    }
  } catch {
    // Plain-text legacy notes.
  }
  return { name: notes };
}
