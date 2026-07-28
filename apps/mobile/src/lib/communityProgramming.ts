export const COMMUNITY_WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

/** The complete $30 intake contract. Keep this intentionally short. */
export const COMMUNITY_PROGRAMMING_INTAKE_FIELDS = [
  "training_days_per_week",
  "preferred_training_days",
  "goal",
  "experience_level",
  "equipment_level",
  "movement_restrictions",
] as const;

export const COMMUNITY_PROGRAMMING_INTAKE_QUESTION_COUNT =
  COMMUNITY_PROGRAMMING_INTAKE_FIELDS.length;

export function isCommunityProgrammingGateActive(
  isLowTier: boolean,
  programReady: boolean,
): boolean {
  return isLowTier && !programReady;
}

export type CommunityWeekday = (typeof COMMUNITY_WEEKDAYS)[number];
export type CommunityGoal =
  | "build_muscle"
  | "lose_fat"
  | "get_stronger"
  | "general_fitness";
export type CommunityExperience = "beginner" | "experienced";
export type CommunityEquipment =
  | "full_gym"
  | "dumbbells_bench"
  | "bodyweight_bands";
export type CommunityPerformance = "improving" | "same" | "declining";
export type CommunityRecovery = "good" | "average" | "poor";

export interface CommunityProgrammingIntake {
  training_days_per_week: number;
  preferred_training_days: CommunityWeekday[];
  goal: CommunityGoal;
  experience_level: CommunityExperience;
  equipment_level: CommunityEquipment;
  has_movement_restrictions: boolean;
  pain_regions: string[];
  restriction_notes: string | null;
}

export interface CommunityProgramAdjustment {
  id: string;
  adjustment_type: string;
  reason_code: string;
  explanation: string;
  created_at: string;
}

export interface CommunityProgramExercise {
  id: string;
  active_exercise_id: string | null;
  original_exercise_id: string;
  disabled: boolean;
  display_name: string;
  min_reps: number;
  max_reps: number;
  prescribed_weight: number | null;
  current_weight: number | null;
  current_target_reps: number;
  progression_explanation: string;
  previous_performance: {
    weight: number;
    set_1_reps: number;
    set_2_reps: number;
  } | null;
  exercise: {
    exercise_id: string;
    display_name: string;
    movement_group: string;
    movement_pattern: string;
    exercise_category: string;
    equipment_requirements: string[];
  };
}

export interface CommunityProgramDay {
  day_index: number;
  day_name: string;
  session_type: string;
  scheduled_weekday: CommunityWeekday;
  exercises: CommunityProgramExercise[];
}

export interface CommunityProgram {
  id: string;
  template_id: string;
  template_version: number;
  source_type: "community_30_template";
  split_code: string;
  split_name: string;
  template_family: string;
  status: "active" | "deload" | "paused" | "replaced" | "completed";
  completed_sessions: number;
  deload_active: boolean;
  deload_remaining_sessions: number;
  preferred_training_days: CommunityWeekday[];
  days: CommunityProgramDay[];
  next_day_index: number;
  next_workout: CommunityProgramDay | null;
  check_in_due: boolean;
  recent_adjustments: CommunityProgramAdjustment[];
}

export interface CommunityCurrentResponse {
  intake: CommunityProgrammingIntake | null;
  program: CommunityProgram | null;
}

export interface CommunityChangeRequestStatus {
  can_request: boolean;
  last_submitted_at: string | null;
  next_available_at: string | null;
}

export interface CommunityChangeRequestPhoto {
  uri: string;
  mimeType?: string | null;
  name?: string | null;
}

export interface CommunityChangeRequestResponse {
  ok: boolean;
  request_id: string;
  submitted_at: string;
  next_available_at: string;
}

export interface CommunityIntakeResponse {
  intake: CommunityProgrammingIntake;
  match: {
    split_code: string;
    template_family: string;
    template_id: string;
  };
}

export interface CommunityNextWorkoutResponse {
  program_id: string;
  session_index: number;
  deload_active: boolean;
  workout_id: string;
  workout: CommunityProgramDay;
}

export interface CommunityExerciseLogInput {
  exercise_assignment_id: string;
  completed_weight: number;
  set_1_reps: number;
  set_2_reps: number;
  pain_reported: boolean;
  pain_region?: string | null;
  note?: string | null;
}

export interface CommunityWorkoutCompletionResponse {
  program: CommunityProgram;
  progression_results: Array<{
    exercise_assignment_id: string;
    next_weight: number;
    next_target_reps: number;
    action: string;
    explanation: string;
  }>;
  pain_adjustments: Array<{
    action: string;
    exercise_assignment_id: string;
    replacement_exercise_id: string | null;
    explanation: string;
  }>;
}

export interface CommunityCheckInInput {
  workouts_completed: number;
  performance_trend: CommunityPerformance;
  recovery_rating: CommunityRecovery;
  joint_pain_reported: boolean;
  pain_regions: string[];
  painful_exercise_ids: string[];
  pain_note?: string | null;
  can_train_same_days: boolean;
  requested_training_days?: number | null;
  preferred_training_days?: CommunityWeekday[] | null;
}

export interface CommunityAdjustmentResult {
  action?: string;
  explanation?: string;
  program: CommunityProgram;
  actions?: Array<{ action: string; explanation: string }>;
}

export function communityWorkoutToPlan(
  next: CommunityNextWorkoutResponse,
): import("../types").WorkoutPlan {
  const exercises = next.workout.exercises
    .filter((exercise) => !exercise.disabled)
    .map((exercise) => ({
      name: exercise.display_name,
      sets: 2,
      reps: exercise.current_target_reps,
      duration_sec: null,
      rest_sec:
        exercise.exercise.exercise_category === "main_compound" ? 120 : 90,
      notes: `${exercise.min_reps}–${exercise.max_reps} rep range. ${exercise.progression_explanation}`,
    }));

  return {
    title: next.workout.day_name,
    workout_type: "hypertrophy",
    estimated_minutes: Math.max(30, Math.min(75, exercises.length * 8)),
    muscle_groups: [],
    equipment: [],
    blocks: [{ name: next.workout.day_name, exercises }],
    notes: next.deload_active
      ? "Recovery session · use the prescribed lighter weights and stop well before failure."
      : "Community programming · complete both working sets with clean form.",
  };
}

export function communityLogsFromSession(
  session: import("../types").ActiveSessionPreview,
): CommunityExerciseLogInput[] {
  const context = session.communityProgrammingContext;
  if (!context) return [];

  return context.exerciseAssignments.map((assignment) => {
    const exercise = session.exercises.find(
      (item) => item.id === assignment.sessionExerciseId,
    );
    const workingSets = (exercise?.sets ?? []).filter((set) => !set.isWarmup);
    const completedSets = workingSets.filter(
      (set) => set.completed && !set.skipped,
    );
    const weightSet =
      completedSets.find((set) => Number.isFinite(Number(set.loggedWeight))) ??
      workingSets.find((set) => Number.isFinite(Number(set.loggedWeight)));
    const rawWeight = weightSet?.loggedWeight?.trim()
      ? Number(weightSet.loggedWeight)
      : assignment.prescribedWeight ?? 0;
    const completedWeight =
      weightSet?.weightUnit === "kg"
        ? Math.round(rawWeight * 2.20462 * 100) / 100
        : rawWeight;
    const repsFor = (index: number) => {
      const set = workingSets[index];
      if (!set?.completed || set.skipped) return 0;
      const reps = Number.parseInt(set.loggedReps, 10);
      return Number.isFinite(reps) ? Math.max(0, reps) : 0;
    };
    const notes = workingSets
      .map((set) => set.notes?.trim())
      .filter((note): note is string => Boolean(note));
    const note = notes.length ? notes.join(" · ").slice(0, 500) : null;

    return {
      exercise_assignment_id: assignment.assignmentId,
      completed_weight:
        Number.isFinite(completedWeight) && completedWeight >= 0
          ? completedWeight
          : 0,
      set_1_reps: repsFor(0),
      set_2_reps: repsFor(1),
      pain_reported: false,
      pain_region: null,
      note,
    };
  });
}

/** Server already advanced this session (e.g. retry after a slow first success). */
export function isCommunityProgressionAlreadyAppliedError(
  error: unknown,
): boolean {
  const message =
    error instanceof Error ? error.message.trim().toLowerCase() : "";
  return (
    message.includes("workout_not_next_in_sequence") ||
    message.includes("already completed")
  );
}

export const COMMUNITY_PROGRESSION_FAILED_MESSAGE =
  "Your workout is in FitFo history, but automatic progression could not update. Open Programming and try again when your connection is stable.";

export function communityWeekdayLabel(day: string): string {
  return day.length ? `${day[0].toUpperCase()}${day.slice(1)}` : day;
}

export function communityGoalLabel(goal: CommunityGoal): string {
  return {
    build_muscle: "Build muscle",
    lose_fat: "Lose fat",
    get_stronger: "Get stronger",
    general_fitness: "Improve general fitness",
  }[goal];
}

export function communityEquipmentLabel(equipment: CommunityEquipment): string {
  return {
    full_gym: "Full gym",
    dumbbells_bench: "Dumbbells and a bench",
    bodyweight_bands: "Bodyweight and resistance bands",
  }[equipment];
}

export function communityProgrammingErrorMessage(
  error: unknown,
  fallback: string,
): string {
  const message = error instanceof Error ? error.message.trim() : "";
  if (
    !message ||
    message.startsWith("community_") ||
    message.startsWith("Database migration required.") ||
    /^[a-z][a-z0-9_]+$/.test(message)
  ) {
    return fallback;
  }
  return message;
}
