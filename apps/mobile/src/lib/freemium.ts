import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * Freemium model (client-side enforcement for now).
 *
 * The free tier is intentionally a *trust-building teaser*, not the full app:
 * browse creators, preview communities, try ONE sample workout, get ONE AI
 * demo, do ONE import, and see the full program locked. Everything beyond that
 * is Fitfo Pro (or granted free to coached community members via the server
 * `fitfo_pro_bypass` flag).
 *
 * NOTE: These limits are enforced on the client only — they gate the UI and
 * trigger the contextual upgrade prompt. They are bypassable and meant to be
 * backed by real server entitlements later.
 */

export type FreeFeature = "import" | "ai_demo" | "sample_workout";

/** How many times a free (non-Pro) user can use each metered feature. */
export const FREE_LIMITS: Record<FreeFeature, number> = {
  import: 1,
  ai_demo: 1,
  sample_workout: 1,
};

/** How many recent completed sessions a free user can see before history locks. */
export const FREE_HISTORY_SESSIONS = 3;

/** How many weeks of a full program a free user can preview before it locks. */
export const FREE_PROGRAM_PREVIEW_WEEKS = 1;

/** How many exercises a free user can add to a single workout. Pro is unlimited. */
export const FREE_WORKOUT_EXERCISES = 15;

/**
 * How many workouts a free user can keep in the saved library. Saving is a
 * Fitfo Pro feature — free users get `0`, so any save attempt triggers the
 * upgrade prompt. Pro is unlimited.
 */
export const FREE_SAVED_WORKOUTS = 0;

/** How many friends a free user can have. Pro is unlimited. */
export const FREE_FRIENDS = 20;

/** How many custom exercises a free user can save. Pro is unlimited. */
export const FREE_CUSTOM_EXERCISES = 4;

/** `null` means no cap (Pro). */
export function getWorkoutExerciseLimit(isPro: boolean): number | null {
  return isPro ? null : FREE_WORKOUT_EXERCISES;
}

export function canAddWorkoutExercise(
  currentCount: number,
  isPro: boolean,
): boolean {
  const limit = getWorkoutExerciseLimit(isPro);
  return limit == null || currentCount < limit;
}

/** `null` means no cap (Pro). */
export function getSavedWorkoutLimit(isPro: boolean): number | null {
  return isPro ? null : FREE_SAVED_WORKOUTS;
}

export function canSaveMoreWorkouts(
  currentCount: number,
  isPro: boolean,
): boolean {
  const limit = getSavedWorkoutLimit(isPro);
  return limit == null || currentCount < limit;
}

export function getFriendLimit(isPro: boolean): number | null {
  return isPro ? null : FREE_FRIENDS;
}

export function canAddFriend(options: {
  friendCount: number;
  isPro: boolean;
}): boolean {
  const limit = getFriendLimit(options.isPro);
  return limit == null || options.friendCount < limit;
}

export function remainingFriendSlots(options: {
  friendCount: number;
  isPro: boolean;
}): number | null {
  if (options.isPro) {
    return null;
  }
  return Math.max(0, FREE_FRIENDS - options.friendCount);
}

export type FreeUsage = Record<FreeFeature, number>;

const EMPTY_USAGE: FreeUsage = {
  import: 0,
  ai_demo: 0,
  sample_workout: 0,
};

function storageKey(userId: string): string {
  return `@fitfo:free-usage:v1:${userId}`;
}

function normalize(raw: unknown): FreeUsage {
  if (!raw || typeof raw !== "object") {
    return { ...EMPTY_USAGE };
  }
  const obj = raw as Partial<Record<FreeFeature, unknown>>;
  return {
    import: toCount(obj.import),
    ai_demo: toCount(obj.ai_demo),
    sample_workout: toCount(obj.sample_workout),
  };
}

function toCount(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export async function getFreeUsage(userId: string | null): Promise<FreeUsage> {
  if (!userId) {
    return { ...EMPTY_USAGE };
  }
  try {
    const raw = await AsyncStorage.getItem(storageKey(userId));
    return raw ? normalize(JSON.parse(raw)) : { ...EMPTY_USAGE };
  } catch {
    return { ...EMPTY_USAGE };
  }
}

/** Increment one feature's counter and return the updated usage map. */
export async function bumpFreeUsage(
  userId: string | null,
  feature: FreeFeature,
): Promise<FreeUsage> {
  if (!userId) {
    return { ...EMPTY_USAGE };
  }
  const current = await getFreeUsage(userId);
  const next: FreeUsage = { ...current, [feature]: current[feature] + 1 };
  try {
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify(next));
  } catch {
    // Non-fatal: limits are best-effort on the client.
  }
  return next;
}

export async function resetFreeUsage(userId: string | null): Promise<void> {
  if (!userId) {
    return;
  }
  try {
    await AsyncStorage.removeItem(storageKey(userId));
  } catch {
    // Non-fatal.
  }
}

/** How many friend challenges a free user can send (receive is unlimited). */
export const FREE_FRIEND_CHALLENGES_SENT = 3;

export function canSendFriendChallenge(options: {
  sentCount: number;
  isPro: boolean;
}): boolean {
  return options.isPro || options.sentCount < FREE_FRIEND_CHALLENGES_SENT;
}

export function remainingFriendChallengeSends(options: {
  sentCount: number;
  isPro: boolean;
}): number | null {
  if (options.isPro) {
    return null;
  }
  return Math.max(0, FREE_FRIEND_CHALLENGES_SENT - options.sentCount);
}

/** `null` means no cap (Pro). */
export function getCustomExerciseLimit(isPro: boolean): number | null {
  return isPro ? null : FREE_CUSTOM_EXERCISES;
}

export function canCreateCustomExercise(
  currentCount: number,
  isPro: boolean,
): boolean {
  const limit = getCustomExerciseLimit(isPro);
  return limit == null || currentCount < limit;
}

export function remainingCustomExerciseSlots(options: {
  count: number;
  isPro: boolean;
}): number | null {
  if (options.isPro) {
    return null;
  }
  return Math.max(0, FREE_CUSTOM_EXERCISES - options.count);
}
