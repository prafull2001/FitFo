import { countProgress } from "../components/workout/workoutUtils";
import type {
  ActiveExercisePreview,
  ActiveSessionPreview,
  ActiveWorkoutPresencePayload,
} from "../types";
import {
  getWorkoutPausedAccumulatorMs,
  isWorkoutTimerPaused,
} from "./workoutTimer";

export function deriveCurrentExerciseProgress(
  exercises: ActiveExercisePreview[],
): {
  exerciseName: string | null;
  setNumber: number | null;
} {
  if (!exercises.length) {
    return { exerciseName: null, setNumber: null };
  }

  let active: ActiveExercisePreview | null = null;
  for (const exercise of exercises) {
    if (exercise.sets.length === 0) {
      continue;
    }
    const hasIncomplete = exercise.sets.some((set) => !set.completed);
    if (hasIncomplete) {
      active = exercise;
      break;
    }
  }
  if (!active) {
    active = exercises[exercises.length - 1];
  }

  const incompleteIndex = active.sets.findIndex((set) => !set.completed);
  const currentSetIndex =
    incompleteIndex >= 0 ? incompleteIndex : Math.max(active.sets.length - 1, 0);

  return {
    exerciseName: active.name,
    setNumber: active.sets.length > 0 ? currentSetIndex + 1 : null,
  };
}

function getTotalPausedSeconds(session: ActiveSessionPreview): number {
  let pausedMs = getWorkoutPausedAccumulatorMs(session);
  if (
    isWorkoutTimerPaused(session) &&
    session.workoutPausedAtWallMs != null
  ) {
    pausedMs += Date.now() - session.workoutPausedAtWallMs;
  }
  return Math.max(0, Math.floor(pausedMs / 1000));
}

export function buildActiveWorkoutPresencePayload(
  session: ActiveSessionPreview,
): ActiveWorkoutPresencePayload {
  const progress = countProgress(session.exercises ?? []);
  const current = deriveCurrentExerciseProgress(session.exercises ?? []);
  return {
    title: session.title.trim() || "Workout",
    started_at: new Date(session.startedAt).toISOString(),
    is_paused: session.workoutPausedAtWallMs != null,
    exercise_count: session.exercises?.length ?? 0,
    completed_set_count: progress.done,
    total_set_count: progress.total,
    current_exercise_name: current.exerciseName,
    current_set_number: current.setNumber,
    paused_seconds: getTotalPausedSeconds(session),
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

export function interpolateLiveElapsedSeconds(
  entry: {
    elapsed_seconds?: number;
    is_paused?: boolean;
    started_at?: string;
  },
  fetchedAtMs: number,
  nowMs: number = Date.now(),
): number {
  if (entry.is_paused) {
    return Math.max(0, entry.elapsed_seconds ?? 0);
  }
  const base = Math.max(0, entry.elapsed_seconds ?? 0);
  return base + Math.max(0, Math.floor((nowMs - fetchedAtMs) / 1000));
}

export function formatLiveExerciseDetail(entry: {
  current_exercise_name?: string | null;
  current_set_number?: number | null;
  completed_set_count?: number;
  total_set_count?: number;
}): string | null {
  const exercise = entry.current_exercise_name?.trim();
  const setNumber = entry.current_set_number;
  if (exercise && setNumber != null && setNumber > 0) {
    return `${exercise} · Set ${setNumber}`;
  }
  const total = entry.total_set_count ?? 0;
  if (total > 0) {
    return `${entry.completed_set_count ?? 0}/${total} sets`;
  }
  return null;
}

export function liveWorkoutCompletionRatio(entry: {
  completed_set_count?: number;
  total_set_count?: number;
}): number {
  const total = entry.total_set_count ?? 0;
  const done = entry.completed_set_count ?? 0;
  if (total <= 0) {
    return -1;
  }
  return done / total;
}

/** Closest to finishing first — used by the Live leaderboard tab. */
export function compareLiveLeaderboardByCompletion<
  T extends {
    user_id: string;
    completed_set_count?: number;
    total_set_count?: number;
    elapsed_seconds?: number;
  },
>(a: T, b: T): number {
  const ratioA = liveWorkoutCompletionRatio(a);
  const ratioB = liveWorkoutCompletionRatio(b);
  if (ratioA !== ratioB) {
    return ratioB - ratioA;
  }

  const doneA = a.completed_set_count ?? 0;
  const doneB = b.completed_set_count ?? 0;
  if (doneA !== doneB) {
    return doneB - doneA;
  }

  const remainA = Math.max(0, (a.total_set_count ?? 0) - doneA);
  const remainB = Math.max(0, (b.total_set_count ?? 0) - doneB);
  if (remainA !== remainB) {
    return remainA - remainB;
  }

  const elapsedA = a.elapsed_seconds ?? 0;
  const elapsedB = b.elapsed_seconds ?? 0;
  if (elapsedA !== elapsedB) {
    return elapsedA - elapsedB;
  }

  return String(a.user_id).localeCompare(String(b.user_id));
}

export function sortLiveLeaderboardEntries<
  T extends {
    rank: number;
    user_id: string;
    completed_set_count?: number;
    total_set_count?: number;
    elapsed_seconds?: number;
  },
>(entries: readonly T[]): T[] {
  return [...entries]
    .sort(compareLiveLeaderboardByCompletion)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}
