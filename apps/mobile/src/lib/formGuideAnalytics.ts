import { posthog } from "./posthog";

export function trackFormGuideOpened(
  exerciseName: string,
  source: "preview" | "active_workout",
): void {
  posthog.capture("form_guide_opened", { exercise_name: exerciseName, source });
}

export function trackFormVideoPlayed(exerciseName: string): void {
  posthog.capture("form_video_played", { exercise_name: exerciseName });
}

// Exported for future step-scroll tracking; not yet wired to a UI event.
export function trackFormStepViewed(
  exerciseName: string,
  stepNumber: number,
): void {
  posthog.capture("form_step_viewed", {
    exercise_name: exerciseName,
    step_number: stepNumber,
  });
}

export function trackFormGuideOpenedDuringWorkout(
  exerciseName: string,
  workoutId: string,
): void {
  posthog.capture("form_guide_opened_during_workout", {
    exercise_name: exerciseName,
    workout_id: workoutId,
  });
}
