import AsyncStorage from "@react-native-async-storage/async-storage";

import { posthog } from "./posthog";
import {
  trackFirstWorkoutLogged,
  trackFirstWorkoutViewedOnce,
  trackUserReturnedNextDayIfNeeded,
} from "./launchAnalytics";
import type { SavedRoutinePreview, UserProfile } from "../types";

export const ACTIVATION_EVENTS = {
  APP_OPENED: "app_opened",
  WORKOUT_CARD_VIEWED: "workout_card_viewed",
  WORKOUT_PREVIEW_OPENED: "workout_preview_opened",
  START_WORKOUT_TAPPED: "start_workout_tapped",
  FIRST_EXERCISE_LOGGED: "first_exercise_logged",
  WORKOUT_COMPLETED: "workout_completed",
} as const;

export type WorkoutAnalyticsSource =
  | "hub_today"
  | "hub_scheduled"
  | "hub_calendar"
  | "hub_detail"
  | "hub_library"
  | "quick_start"
  | "import"
  | "voice"
  | "manual"
  | "creator"
  | "custom_program"
  | "coaching_program"
  | "replay"
  | "unknown";

export type ActivationContext = {
  userId?: string | null;
  profile?: UserProfile | null;
  isPaid?: boolean;
  completedWorkoutCount?: number;
};

export type WorkoutEventContext = {
  source?: WorkoutAnalyticsSource;
  title?: string | null;
  savedWorkoutId?: string | null;
  scheduledWorkoutId?: string | null;
  workoutId?: string | null;
  exerciseCount?: number | null;
  tab?: string | null;
  cardType?: string | null;
  exerciseName?: string | null;
  setIndex?: number | null;
  isFirstSetInSession?: boolean;
  isFirstSetEver?: boolean;
  durationSeconds?: number | null;
  difficulty?: string | null;
  fitfoScore?: number | null;
};

type AnalyticsProperties = Record<
  string,
  string | number | boolean | null | undefined
>;

function toPostHogProperties(
  properties: AnalyticsProperties,
): Record<string, string | number | boolean | null> {
  const cleaned: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

function firstSignInTimestamp(profile?: UserProfile | null): number | null {
  const raw =
    profile?.created_at ||
    profile?.onboarding?.created_at ||
    null;
  if (!raw) {
    return null;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export function getHoursSinceSignup(profile?: UserProfile | null): number | null {
  const signedUpAt = firstSignInTimestamp(profile);
  if (signedUpAt == null) {
    return null;
  }
  return Math.max(0, (Date.now() - signedUpAt) / (1000 * 60 * 60));
}

function buildActivationProperties(
  activation?: ActivationContext,
): AnalyticsProperties {
  if (!activation) {
    return {};
  }

  const hoursSinceSignup = getHoursSinceSignup(activation.profile);
  const completedCount = activation.completedWorkoutCount ?? 0;

  return {
    user_id: activation.userId ?? undefined,
    is_paid: activation.isPaid ?? undefined,
    hours_since_signup:
      hoursSinceSignup != null ? Number(hoursSinceSignup.toFixed(2)) : undefined,
    is_within_24h_of_signup:
      hoursSinceSignup != null ? hoursSinceSignup <= 24 : undefined,
    completed_workout_count: completedCount,
    is_first_workout_start: completedCount === 0,
  };
}

function buildWorkoutProperties(
  workout?: WorkoutEventContext,
  activation?: ActivationContext,
): AnalyticsProperties {
  const exerciseCount = workout?.exerciseCount ?? undefined;

  return {
    ...buildActivationProperties(activation),
    source: workout?.source ?? "unknown",
    workout_title: workout?.title ?? undefined,
    saved_workout_id: workout?.savedWorkoutId ?? undefined,
    scheduled_workout_id: workout?.scheduledWorkoutId ?? undefined,
    workout_id: workout?.workoutId ?? undefined,
    exercise_count: exerciseCount,
    tab: workout?.tab ?? undefined,
    card_type: workout?.cardType ?? undefined,
    exercise_name: workout?.exerciseName ?? undefined,
    set_index: workout?.setIndex ?? undefined,
    is_first_set_in_session: workout?.isFirstSetInSession ?? undefined,
    is_first_set_ever: workout?.isFirstSetEver ?? undefined,
    duration_seconds: workout?.durationSeconds ?? undefined,
    difficulty: workout?.difficulty ?? undefined,
    fitfo_score: workout?.fitfoScore ?? undefined,
  };
}

function capture(
  event: (typeof ACTIVATION_EVENTS)[keyof typeof ACTIVATION_EVENTS],
  properties: AnalyticsProperties,
) {
  posthog.capture(event, toPostHogProperties(properties));
}

export function inferWorkoutSource(
  routine?: SavedRoutinePreview | null,
  fallback: WorkoutAnalyticsSource = "unknown",
): WorkoutAnalyticsSource {
  if (!routine) {
    return fallback;
  }
  if (routine.id.startsWith("generated-today-")) {
    return "quick_start";
  }
  if (routine.scheduledWorkoutId) {
    return "hub_scheduled";
  }
  if (routine.jobId || routine.sourceUrl) {
    return "import";
  }
  if (routine.savedWorkoutId) {
    return "hub_library";
  }
  return fallback;
}

export function getWorkoutEventContextFromRoutine(
  routine?: SavedRoutinePreview | null,
  source?: WorkoutAnalyticsSource,
): WorkoutEventContext {
  const resolvedSource = source ?? inferWorkoutSource(routine);
  const exerciseCount = routine?.workoutPlan?.blocks?.reduce(
    (total, block) => total + (block.exercises?.length ?? 0),
    0,
  );

  return {
    source: resolvedSource,
    title: routine?.title ?? null,
    savedWorkoutId: routine?.savedWorkoutId ?? null,
    scheduledWorkoutId: routine?.scheduledWorkoutId ?? null,
    workoutId: routine?.workoutId ?? null,
    exerciseCount: exerciseCount ?? null,
  };
}

export function trackAppOpened(
  activation: ActivationContext,
  properties?: { tab?: string | null },
) {
  capture(ACTIVATION_EVENTS.APP_OPENED, {
    ...buildActivationProperties(activation),
    tab: properties?.tab ?? "saved",
  });

  const userId = activation.userId;
  if (userId) {
    void trackUserReturnedNextDayIfNeeded(userId, activation.profile);
  }
}

export function trackWorkoutCardViewed(
  workout: WorkoutEventContext,
  activation?: ActivationContext,
) {
  capture(
    ACTIVATION_EVENTS.WORKOUT_CARD_VIEWED,
    buildWorkoutProperties(workout, activation),
  );
}

export function trackWorkoutPreviewOpened(
  workout: WorkoutEventContext,
  activation?: ActivationContext,
) {
  capture(
    ACTIVATION_EVENTS.WORKOUT_PREVIEW_OPENED,
    buildWorkoutProperties(workout, activation),
  );

  const userId = activation?.userId;
  if (userId) {
    void trackFirstWorkoutViewedOnce(userId, buildWorkoutProperties(workout, activation));
  }
}

export function trackStartWorkoutTapped(
  workout: WorkoutEventContext,
  activation?: ActivationContext,
) {
  const properties = buildWorkoutProperties(workout, activation);
  capture(ACTIVATION_EVENTS.START_WORKOUT_TAPPED, properties);

  // Keep legacy dashboards working while the activation funnel rolls out.
  posthog.capture("workout_started", toPostHogProperties({
    title: workout.title ?? undefined,
    source: workout.source ?? "unknown",
    saved_workout_id: workout.savedWorkoutId ?? undefined,
    scheduled_workout_id: workout.scheduledWorkoutId ?? undefined,
    workout_id: workout.workoutId ?? undefined,
    is_paid: activation?.isPaid ?? undefined,
    hours_since_signup: properties.hours_since_signup,
    is_within_24h_of_signup: properties.is_within_24h_of_signup,
    is_first_workout_start: properties.is_first_workout_start,
  }));

  const userId = activation?.userId;
  const hoursSinceSignup = getHoursSinceSignup(activation?.profile);
  if (userId) {
    const personProperties: Record<string, string | boolean> = {
      is_paid: activation?.isPaid ?? false,
      last_workout_source: workout.source ?? "unknown",
    };
    if (hoursSinceSignup != null) {
      personProperties.activated_within_24h = hoursSinceSignup <= 24;
    }
    posthog.identify(userId, {
      $set_once: {
        first_workout_started_at: new Date().toISOString(),
      },
      $set: personProperties,
    });
  }
}

export function trackFirstExerciseLogged(
  workout: WorkoutEventContext,
  activation?: ActivationContext,
) {
  const properties = buildWorkoutProperties(workout, activation);
  capture(ACTIVATION_EVENTS.FIRST_EXERCISE_LOGGED, properties);

  if (workout.isFirstSetEver) {
    trackFirstWorkoutLogged(properties);
  }

  const userId = activation?.userId;
  if (userId && workout.isFirstSetEver) {
    posthog.identify(userId, {
      $set_once: {
        first_exercise_logged_at: new Date().toISOString(),
      },
    });
  }
}

export function trackWorkoutCompleted(
  workout: WorkoutEventContext,
  activation?: ActivationContext,
) {
  const properties = buildWorkoutProperties(workout, activation);
  capture(ACTIVATION_EVENTS.WORKOUT_COMPLETED, properties);

  posthog.capture("workout_completed", toPostHogProperties({
    workout_id: workout.workoutId ?? undefined,
    title: workout.title ?? undefined,
    duration_seconds: workout.durationSeconds ?? undefined,
    exercise_count: workout.exerciseCount ?? undefined,
    difficulty: workout.difficulty ?? undefined,
    fitfo_score: workout.fitfoScore ?? undefined,
    source: workout.source ?? "unknown",
    is_paid: activation?.isPaid ?? undefined,
    hours_since_signup: properties.hours_since_signup,
    is_within_24h_of_signup: properties.is_within_24h_of_signup,
  }));

  const userId = activation?.userId;
  if (userId) {
    posthog.identify(userId, {
      $set_once: {
        first_workout_completed_at: new Date().toISOString(),
      },
      $set: {
        last_workout_completed_at: new Date().toISOString(),
      },
    });
  }
}

function firstExerciseLoggedStorageKey(userId: string) {
  return `fitfo:activation:first_exercise_logged:${userId}`;
}

export async function markFirstExerciseLoggedIfNeeded(
  userId: string,
): Promise<boolean> {
  const key = firstExerciseLoggedStorageKey(userId);
  const existing = await AsyncStorage.getItem(key);
  if (existing === "1") {
    return false;
  }
  await AsyncStorage.setItem(key, "1");
  return true;
}

export function syncPaidUserPersonProperties(
  userId: string,
  isPaid: boolean,
) {
  posthog.identify(userId, {
    $set: {
      is_paid: isPaid,
    },
  });
}
