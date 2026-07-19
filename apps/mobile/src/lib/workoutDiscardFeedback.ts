export const WORKOUT_DISCARD_REASONS = [
  { id: "ran_out_of_time", label: "Ran out of time" },
  { id: "too_hard", label: "Felt too hard" },
  { id: "wrong_workout", label: "Wrong workout" },
  { id: "interrupted", label: "Got interrupted" },
  { id: "just_testing", label: "Just testing" },
  { id: "other", label: "Something else" },
] as const;

export type WorkoutDiscardReasonId =
  (typeof WORKOUT_DISCARD_REASONS)[number]["id"];

export type WorkoutDiscardFeedbackContext = {
  title: string;
  durationSeconds: number;
  setsCompleted: number;
  exerciseCount: number;
};

/** Skip the survey for near-instant discards so we don't nag. */
export function shouldAskWorkoutDiscardFeedback(
  context: WorkoutDiscardFeedbackContext,
): boolean {
  return context.durationSeconds >= 45 || context.setsCompleted > 0;
}
