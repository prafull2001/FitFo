import type { CardioSessionResult } from "../../components/cardio/CardioSessionScreen";
import type { CardioLogRecord } from "../api";
import type { FitFoWorkoutScore } from "../fitfoWorkoutScore";
import {
  encodeFitFoScoreBreakdownTag,
  encodeFitFoScoreTag,
  FITFO_SCORE_AI_TAG,
} from "../workoutGrades";
import type {
  ActiveExercisePreview,
  CompletedWorkoutCreateRequest,
  CompletedWorkoutRecord,
} from "../../types";
import {
  formatDistance,
  normalizeModalityKey,
  profileForModality,
  METERS_PER_KM,
  METERS_PER_MILE,
} from "./cardioMetrics";

export const CARDIO_WORKOUT_TAG = "cardio";
export const CARDIO_LOG_TAG_PREFIX = "cardio_log:";

export function cardioLogTag(logId: string): string {
  return `${CARDIO_LOG_TAG_PREFIX}${logId}`;
}

export function isCardioCompletedWorkout(record: CompletedWorkoutRecord): boolean {
  return record.tags?.includes(CARDIO_WORKOUT_TAG) ?? false;
}

export function buildCardioExercises(result: CardioSessionResult): ActiveExercisePreview[] {
  const profile = profileForModality(result.modality);
  const activeSec = Math.max(1, result.activeSeconds);
  const distanceNote =
    result.distance != null && result.distance > 0 && result.distanceUnit
      ? `${result.distance} ${result.distanceUnit}`
      : null;
  const setNotes = [
    distanceNote,
    result.intensity ? `${result.intensity} intensity` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return [
    {
      id: "cardio-main",
      name: profile.label,
      subtitle: "",
      blockName: "Cardio",
      notes: result.notes?.trim() || null,
      restSeconds: null,
      sets: [
        {
          id: "cardio-set-1",
          label: "Session",
          targetReps: null,
          targetDurationSec: activeSec,
          loggedWeight: "",
          loggedReps: String(Math.max(1, Math.round(activeSec / 60))),
          completed: true,
          skipped: false,
          notes: setNotes || null,
        },
      ],
    },
  ];
}

function buildCardioSummary(result: CardioSessionResult): string | null {
  const parts: string[] = [];
  if (result.calories != null && result.calories > 0) {
    parts.push(`${Math.round(result.calories)} active cal`);
  }
  if (result.distance != null && result.distance > 0 && result.distanceUnit) {
    const meters =
      result.distance * (result.distanceUnit === "mi" ? METERS_PER_MILE : METERS_PER_KM);
    parts.push(`${formatDistance(meters, result.distanceUnit)} ${result.distanceUnit}`);
  }
  return parts.length ? parts.join(" · ") : null;
}

export function buildCardioCompletedWorkoutRequest(
  result: CardioSessionResult,
  log: CardioLogRecord,
  fitfoScore: FitFoWorkoutScore | null,
): CompletedWorkoutCreateRequest {
  const profile = profileForModality(result.modality);
  const exercises = buildCardioExercises(result);
  const tags = [
    CARDIO_WORKOUT_TAG,
    `cardio_modality:${normalizeModalityKey(result.modality)}`,
    cardioLogTag(log.id),
  ];

  if (fitfoScore) {
    tags.push(encodeFitFoScoreTag(fitfoScore.score));
    if (fitfoScore.breakdown.length) {
      tags.push(encodeFitFoScoreBreakdownTag(fitfoScore.breakdown));
      if (fitfoScore.aiPowered) {
        tags.push(FITFO_SCORE_AI_TAG);
      }
    }
  }

  return {
    title: profile.label,
    description: result.notes?.trim() || null,
    summary: buildCardioSummary(result),
    exercises,
    workout_plan: {
      title: profile.label,
      workout_type: "cardio",
      equipment: [],
      blocks: [],
      notes: null,
    },
    calories: result.calories ?? null,
    difficulty: result.intensity ?? null,
    notes: result.notes?.trim() || null,
    tags,
    average_rest_seconds: null,
    started_at: new Date(result.startedAtMs).toISOString(),
    completed_at: new Date(result.endedAtMs).toISOString(),
  };
}

export function createOptimisticCardioCompletedWorkout(
  userId: string,
  request: CompletedWorkoutCreateRequest,
  optimisticId: string,
): CompletedWorkoutRecord {
  return {
    id: optimisticId,
    user_id: userId,
    workout_id: request.workout_id ?? null,
    job_id: request.job_id ?? null,
    source_url: request.source_url ?? null,
    title: request.title,
    description: request.description ?? null,
    summary: request.summary ?? null,
    exercises: request.exercises,
    workout_plan: request.workout_plan ?? null,
    notes: request.notes ?? null,
    calories: request.calories ?? null,
    difficulty: request.difficulty ?? null,
    tags: request.tags ?? [],
    average_rest_seconds: request.average_rest_seconds ?? null,
    started_at: request.started_at ?? null,
    completed_at: request.completed_at ?? new Date().toISOString(),
    created_at: null,
    updated_at: null,
  };
}

/** Distance line for share cards when the session is tagged cardio. */
export function cardioShareDistanceLabel(
  workout: CompletedWorkoutRecord,
): string | null {
  if (!isCardioCompletedWorkout(workout)) {
    return null;
  }
  const summary = workout.summary?.trim();
  if (summary) {
    const match = summary.match(/\d[\d.]*\s*(mi|km)\b/i);
    if (match) {
      return match[0];
    }
  }
  for (const exercise of workout.exercises ?? []) {
    for (const set of exercise.sets ?? []) {
      const note = set.notes?.trim();
      if (note && /\d[\d.]*\s*(mi|km)\b/i.test(note)) {
        return note.split(" · ")[0]?.trim() ?? note;
      }
    }
  }
  return null;
}
