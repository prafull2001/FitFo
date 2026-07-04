import { countProgress } from "../components/workout/workoutUtils";
import type { ActiveSessionPreview, ActiveWorkoutPresencePayload } from "../types";

export function buildActiveWorkoutPresencePayload(
  session: ActiveSessionPreview,
): ActiveWorkoutPresencePayload {
  const progress = countProgress(session.exercises ?? []);
  return {
    title: session.title.trim() || "Workout",
    started_at: new Date(session.startedAt).toISOString(),
    is_paused: session.workoutPausedAtWallMs != null,
    exercise_count: session.exercises?.length ?? 0,
    completed_set_count: progress.done,
    total_set_count: progress.total,
  };
}

export function formatElapsedDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}
