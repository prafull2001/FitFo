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
