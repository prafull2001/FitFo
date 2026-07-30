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

  const displayTitle = result.title?.trim() || profile.label;
  return {
    title: displayTitle,
    description: result.notes?.trim() || null,
    summary: buildCardioSummary(result),
    exercises,
    workout_plan: {
      title: displayTitle,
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

/** One-tap "repeat" prefill for the quick-log setup screen. */
export interface RecentCardioSession {
  /** Modality text as the setup screen expects it (profile label). */
  modality: string;
  minutes: number;
  /** Display label, e.g. "Incline Walk · 30 min". */
  label: string;
}

/**
 * The athlete's most recent distinct cardio sessions (modality + minutes),
 * newest first — powers the gym quick-logger's two-tap repeat flow.
 */
export function buildRecentCardioSessions(
  records: readonly CompletedWorkoutRecord[],
  limit = 3,
): RecentCardioSession[] {
  const out: RecentCardioSession[] = [];
  const seen = new Set<string>();
  const sorted = [...records]
    .filter(isCardioCompletedWorkout)
    .sort(
      (a, b) =>
        Date.parse(b.completed_at ?? "") - Date.parse(a.completed_at ?? ""),
    );
  for (const record of sorted) {
    const title = record.title?.trim();
    if (!title) {
      continue;
    }
    const durationSec =
      record.exercises?.[0]?.sets?.[0]?.targetDurationSec ?? null;
    const minutes =
      durationSec != null && durationSec > 0
        ? Math.max(1, Math.round(durationSec / 60))
        : null;
    if (minutes == null) {
      continue;
    }
    const key = `${title.toLowerCase()}:${minutes}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push({
      modality: title,
      minutes,
      label: `${title} · ${minutes} min`,
    });
    if (out.length >= limit) {
      break;
    }
  }
  return out;
}

/** Normalized modality key from a cardio record's tags, or null. */
export function cardioModalityFromRecord(
  record: CompletedWorkoutRecord,
): string | null {
  for (const tag of record.tags ?? []) {
    if (tag.startsWith("cardio_modality:")) {
      const key = tag.slice("cardio_modality:".length).trim();
      if (key) {
        return key;
      }
    }
  }
  return null;
}

/** Distance in miles parsed from a cardio record's summary / set notes. */
export function cardioDistanceMiFromRecord(
  record: CompletedWorkoutRecord,
): number | null {
  if (!isCardioCompletedWorkout(record)) {
    return null;
  }
  const texts: string[] = [];
  if (record.summary?.trim()) {
    texts.push(record.summary);
  }
  for (const exercise of record.exercises ?? []) {
    for (const set of exercise.sets ?? []) {
      if (set.notes?.trim()) {
        texts.push(set.notes);
      }
    }
  }
  for (const text of texts) {
    const match = text.match(/(\d[\d.]*)\s*(mi|km)\b/i);
    if (!match) {
      continue;
    }
    const value = Number.parseFloat(match[1] ?? "");
    if (!Number.isFinite(value) || value <= 0) {
      continue;
    }
    return match[2]!.toLowerCase() === "km" ? value / 1.609344 : value;
  }
  return null;
}

/**
 * Longest distance (miles) the athlete has covered before, for one modality.
 * Used to stamp "longest yet" achievements on new sessions.
 */
export function cardioPriorLongestMi(
  records: readonly CompletedWorkoutRecord[],
  modalityKey: string,
  excludeId?: string | null,
): number {
  let longest = 0;
  for (const record of records) {
    if (excludeId && record.id === excludeId) {
      continue;
    }
    if (cardioModalityFromRecord(record) !== modalityKey) {
      continue;
    }
    const miles = cardioDistanceMiFromRecord(record);
    if (miles != null && miles > longest) {
      longest = miles;
    }
  }
  return longest;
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
