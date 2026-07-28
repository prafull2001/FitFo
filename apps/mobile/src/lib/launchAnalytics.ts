/**
 * Canonical launch funnel events for mobile (mirrors web analytics.ts names).
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

import { posthog } from "./posthog";
import type { UserProfile } from "../types";

export const LAUNCH_EVENTS = {
  APP_OPENED: "app_opened",
  ACCOUNT_CREATED: "account_created",
  PROGRAM_JOINED: "program_joined",
  COMMUNITY_JOINED: "community_joined",
  FIRST_WORKOUT_VIEWED: "first_workout_viewed",
  FIRST_WORKOUT_LOGGED: "first_workout_logged",
  USER_RETURNED_NEXT_DAY: "user_returned_next_day",
  CANCEL_REFUND_REQUEST: "cancel_refund_request",
} as const;

type Props = Record<string, string | number | boolean | null | undefined>;

function capture(event: string, properties: Props = {}) {
  const cleaned: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value !== undefined) cleaned[key] = value;
  }
  posthog.capture(event, cleaned);
}

function signupTimestamp(profile?: UserProfile | null): number | null {
  const raw = profile?.created_at || profile?.onboarding?.created_at || null;
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function storageKey(userId: string, suffix: string) {
  return `fitfo:launch:${suffix}:${userId}`;
}

export async function trackUserReturnedNextDayIfNeeded(
  userId: string,
  profile?: UserProfile | null,
): Promise<void> {
  const signedUpAt = signupTimestamp(profile);
  if (!signedUpAt) return;

  const dayKey = new Date().toISOString().slice(0, 10);
  const lastOpenKey = storageKey(userId, "last_open_day");
  const returnedKey = storageKey(userId, "returned_next_day");

  const [lastOpenDay, alreadyReturned] = await Promise.all([
    AsyncStorage.getItem(lastOpenKey),
    AsyncStorage.getItem(returnedKey),
  ]);

  const signedUpDay = new Date(signedUpAt).toISOString().slice(0, 10);
  const msPerDay = 24 * 60 * 60 * 1000;
  const daysSinceSignup = Math.floor(
    (Date.now() - signedUpAt) / msPerDay,
  );

  if (
    alreadyReturned !== "1" &&
    daysSinceSignup >= 1 &&
    lastOpenDay &&
    lastOpenDay !== dayKey &&
    lastOpenDay !== signedUpDay
  ) {
    capture(LAUNCH_EVENTS.USER_RETURNED_NEXT_DAY, {
      user_id: userId,
      days_since_signup: daysSinceSignup,
    });
    await AsyncStorage.setItem(returnedKey, "1");
  }

  await AsyncStorage.setItem(lastOpenKey, dayKey);
}

export async function trackFirstWorkoutViewedOnce(
  userId: string,
  properties: Props = {},
): Promise<void> {
  const key = storageKey(userId, "first_workout_viewed");
  const seen = await AsyncStorage.getItem(key);
  if (seen === "1") return;
  await AsyncStorage.setItem(key, "1");
  capture(LAUNCH_EVENTS.FIRST_WORKOUT_VIEWED, {
    user_id: userId,
    ...properties,
  });
}

export function trackAccountCreated(properties: Props = {}) {
  capture(LAUNCH_EVENTS.ACCOUNT_CREATED, properties);
  capture("sign_up_completed", properties);
  // Canonical end-of-funnel name used by the Jacob & Nuno admin funnel.
  capture("signed_up", properties);
}

export function trackProgramJoined(properties: Props = {}) {
  capture(LAUNCH_EVENTS.PROGRAM_JOINED, properties);
  capture("signed_up", properties);
}

export function trackCommunityJoined(properties: Props = {}) {
  capture(LAUNCH_EVENTS.COMMUNITY_JOINED, properties);
  capture("coaching_community_claimed", properties);
}

export function trackFirstWorkoutLogged(properties: Props = {}) {
  capture(LAUNCH_EVENTS.FIRST_WORKOUT_LOGGED, properties);
  capture("first_exercise_logged", properties);
}

export function trackCancelRefundRequest(properties: Props = {}) {
  capture(LAUNCH_EVENTS.CANCEL_REFUND_REQUEST, properties);
}
