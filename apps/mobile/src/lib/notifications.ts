import AsyncStorage from "@react-native-async-storage/async-storage";
import { Alert, AppState } from "react-native";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";

import {
  buildWorkoutReadyNotificationCopy,
} from "./workoutReadyNotificationCopy";
import { registerExpoPushToken as registerExpoPushTokenApi } from "./api";
import { getCreatorDisplayLabel } from "./fitfo";
import {
  pickRecoveryNotificationTip,
  recoveryTipNotificationTitle,
} from "./workoutRecoveryTips";
import {
  buildRestCompleteNotificationCopy,
  resolveRestNotificationFireAtMs,
} from "./restNotificationCopy";
import type { CompletedWorkoutRecord, ScheduledWorkoutRecord } from "../types";

// One storage key maps scheduled_workout_id -> expo notification ids so we can
// cancel local notifications when the user unschedules without keeping a DB column.
const NOTIFICATION_MAP_STORAGE_KEY = "@fitfo:scheduled-workout-notification-map";

// Persists the user's "always notify me when an import is taking long" choice
// so we can auto-promote slow imports to background mode without re-asking.
const AUTO_NOTIFY_IMPORTS_STORAGE_KEY = "@fitfo:auto-notify-imports";
const RECOVERY_TIPS_NOTIFICATIONS_STORAGE_KEY =
  "@fitfo:recovery-tips-notifications-enabled";

// Fallback reminder times when a scheduled workout has no time-of-day set.
const DAY_BEFORE_REMINDER_HOUR_24H = 19;
const DAY_OF_REMINDER_HOUR_24H = 12;

// The low-signal local re-engagement nudges — the 24h "schedule a workout"
// ping and the post-workout recovery-tip reminders — were the noisiest local
// notifications and overlapped with the server-side engagement drip. They're
// disabled so only high-signal local alerts remain (scheduled-workout
// day-before/day-of reminders, the rest-timer cue, the paused-workout nudge,
// the coaching log reminder, launch-calendar reminders, and import-ready).
// Flip to `true` to bring them back. Typed as `boolean` so the guards below
// don't read as unreachable code.
const LOCAL_REENGAGEMENT_NUDGES_ENABLED: boolean = false;

// Expo local notifications on Android require a channel. Without one, scheduled
// notifications can be created but never visibly delivered.
// We intentionally use the built-in `default` channelId so we don't need to
// thread channel IDs through the notification content types (our current
// `expo-notifications` typings don't expose an `android` field).
const REMINDER_NOTIFICATION_CHANNEL_ID = "default";
const REMINDER_NOTIFICATION_CHANNEL_NAME = "Fitfo workout reminders";

let permissionState: "unknown" | "granted" | "denied" = "unknown";

function getDeviceTimezone(): string | undefined {
  try {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim();
    return timezone || undefined;
  } catch {
    return undefined;
  }
}

type NotificationMap = Record<string, string[]>;

async function ensureReminderNotificationChannel(): Promise<void> {
  try {
    // Only meaningful on Android; harmless on iOS.
    await Notifications.setNotificationChannelAsync(REMINDER_NOTIFICATION_CHANNEL_ID, {
      name: REMINDER_NOTIFICATION_CHANNEL_NAME,
      importance: Notifications.AndroidImportance.MAX,
      sound: "default",
      // A simple vibration pattern for attention without being too aggressive.
      vibrationPattern: [0, 250, 250, 250],
    });
  } catch {
    // Best-effort: if channel setup fails, scheduled reminders may still work
    // depending on platform/Expo defaults.
  }
}

async function readNotificationMap(): Promise<NotificationMap> {
  try {
    const raw = await AsyncStorage.getItem(NOTIFICATION_MAP_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return {};
    }

    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).flatMap(([id, value]) => {
        if (Array.isArray(value)) {
          const notificationIds = value.filter(
            (notificationId): notificationId is string =>
              typeof notificationId === "string",
          );
          return notificationIds.length > 0 ? [[id, notificationIds]] : [];
        }
        // Backward compatibility for installs that still have the old single-id map.
        return typeof value === "string" ? [[id, [value]]] : [];
      }),
    );
  } catch {
    return {};
  }
}

async function writeNotificationMap(map: NotificationMap): Promise<void> {
  await AsyncStorage.setItem(NOTIFICATION_MAP_STORAGE_KEY, JSON.stringify(map));
}

// Track whether we've shown the pre-permission explainer in this session so
// we don't nag the user every time they schedule a workout.
let explainerShownThisSession = false;

function askUserBeforeSystemPrompt(): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      "Turn on Fitfo alerts?",
        "Fitfo sends local alerts: reminders the evening before and around midday on each workout you schedule, plus a quick ping when an imported workout finishes building. No marketing, no ads. You can turn them off anytime in iOS Settings.",
      [
        {
          text: "Not now",
          style: "cancel",
          onPress: () => resolve(false),
        },
        {
          text: "Turn on",
          onPress: () => resolve(true),
        },
      ],
      { cancelable: false },
    );
  });
}

/**
 * Ask iOS/Android for notification permission.
 *
 * Apple best practice (and common App Review feedback): show an in-app
 * explainer BEFORE the system-level permission dialog so users understand
 * what they're opting into. Once the system dialog has been dismissed the
 * first time, we can't ask again — so the pre-prompt matters.
 *
 * Safe to call repeatedly — the explainer only fires once per session when
 * the OS still has room to present the native dialog.
 */
export async function requestNotificationPermission(): Promise<boolean> {
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.granted) {
      permissionState = "granted";
      void ensureReminderNotificationChannel();
      return true;
    }
    if (!existing.canAskAgain) {
      permissionState = "denied";
      return false;
    }

    // Only surface the in-app explainer the first time this session — after
    // that, repeated schedule actions shouldn't re-prompt.
    if (!explainerShownThisSession) {
      explainerShownThisSession = true;
      const userAgreed = await askUserBeforeSystemPrompt();
      if (!userAgreed) {
        permissionState = "denied";
        return false;
      }
    }

    const requested = await Notifications.requestPermissionsAsync();
    permissionState = requested.granted ? "granted" : "denied";
    if (requested.granted) {
      await ensureReminderNotificationChannel();
    }
    return requested.granted;
  } catch {
    permissionState = "denied";
    return false;
  }
}

/**
 * First-time onboarding: explain workout reminders before the system dialog.
 * Prefer calling when the user completes the **calendar** step (scheduled-workout
 * context) so prompts land before they hit slow imports. Sessions that skip that
 * UI (e.g. auth-landing deferred onboarding) should call this after save instead.
 * Once the system dialog has been dismissed the first time, we can't ask again — so
 * the pre-prompt matters.
 */
export async function requestNotificationPermissionForOnboarding(): Promise<boolean> {
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.granted) {
      permissionState = "granted";
      return true;
    }
    if (!existing.canAskAgain) {
      permissionState = "denied";
      return false;
    }

    explainerShownThisSession = true;

    const userAgreed = await new Promise<boolean>((resolve) => {
      Alert.alert(
        "Get workout reminders?",
        "We'll remind you the evening before and around midday on each workout you schedule, and, if an import takes a bit, let you know when your workout is ready to save. You can turn this off anytime in Settings.",
        [
          { text: "Not now", style: "cancel", onPress: () => resolve(false) },
          { text: "Allow", onPress: () => resolve(true) },
        ],
        { cancelable: false },
      );
    });

    if (!userAgreed) {
      return false;
    }

    const requested = await Notifications.requestPermissionsAsync();
    permissionState = requested.granted ? "granted" : "denied";
    return requested.granted;
  } catch {
    permissionState = "denied";
    return false;
  }
}

// War Mode copy bank. Harsh, no-excuses push energy, but no profanity or
// user-directed insults so App Review / Play Store can't flag or throttle us.
const DAY_BEFORE_TEMPLATES_WITH_CREATOR = [
  "{creator}'s {title} is tomorrow. Pack your gear.",
  "Tomorrow is {title}. {creator} set the plan. You show up.",
  "Heads up: {creator}'s {title} is on deck tomorrow.",
  "No surprise excuses tomorrow. {creator}'s {title} is scheduled.",
  "Tomorrow's work: {creator}'s {title}. Hydrate tonight.",
];

const DAY_BEFORE_TEMPLATES_NO_CREATOR = [
  "{title} is tomorrow. Pack your gear.",
  "Tomorrow is {title}. Set the alarm.",
  "Heads up: {title} is on deck tomorrow.",
  "No surprise excuses tomorrow. {title} is scheduled.",
  "Tomorrow's work: {title}. Hydrate tonight.",
  "You scheduled {title} for tomorrow. Honor it.",
];

const DAY_OF_TEMPLATES_WITH_CREATOR = [
  "Today is {creator}'s {title}. Lock in.",
  "{creator}'s {title} is today. Show up.",
  "No snooze. {creator}'s {title} is on the calendar today.",
  "War mode: on. {creator}'s {title} goes down today.",
  "Phone down. {creator}'s {title} is today's work.",
];

const DAY_OF_TEMPLATES_NO_CREATOR = [
  "Today is {title}. Lock in.",
  "{title} is today. Show up.",
  "No snooze. {title} is on the calendar today.",
  "War mode: on. {title} goes down today.",
  "Phone down. {title} is today's work.",
  "Discipline check. {title} is today.",
];

// Creator-specific banks. Match is case-insensitive and substring-based so
// @nunosfitness, @nuno.builds, etc. all route into the right bank.
const NUNO_LINES = [
  "Nuno's {title} is today. Go build it.",
  "Nuno didn't build that back skipping days. {title} is today.",
  "Nuno's on the calendar today. {title}. Go.",
  "Back builder time. Nuno's {title} is today.",
  "Nuno dropped the reel. You signed up. {title} is today.",
];

const NUNO_TITLES = ["Nuno's calling.", "Back day's up.", "Nuno time."];

const REMINDER_TITLES = [
  "Lock in.",
  "No excuses.",
  "War mode.",
  "Move.",
  "Fitfo says show up.",
];

const DAY_BEFORE_TITLES = [
  "Tomorrow's workout.",
  "Get ready.",
  "You're on tomorrow.",
  "Prep tonight.",
];

function pickCreatorBank(creatorHandle: string | null): {
  body: readonly string[];
  title: readonly string[];
} | null {
  if (!creatorHandle) {
    return null;
  }
  const normalized = creatorHandle.replace(/^@/, "").toLowerCase();
  if (normalized.includes("nuno")) {
    return { body: NUNO_LINES, title: NUNO_TITLES };
  }
  return null;
}

function pickRandom<T>(pool: readonly T[]): T {
  return pool[Math.floor(Math.random() * pool.length)];
}

function applyTemplate(
  template: string,
  values: { creator: string | null; title: string },
): string {
  return template
    .replaceAll("{creator}", values.creator ?? "")
    .replaceAll("{title}", values.title);
}

type ReminderKind = "dayBefore" | "dayOf";

function buildReminderCopy(
  routine: ScheduledWorkoutRecord,
  kind: ReminderKind,
): {
  title: string;
  body: string;
} {
  const creator = getCreatorDisplayLabel(routine.source_url, routine.title);
  const cleanTitle = routine.title.trim() || "workout";
  // Prefer persona-specific copy for Nuno / Jacob so the reminder feels like
  // the actual creator is poking you on workout day.
  const personaBank = pickCreatorBank(creator);
  if (kind === "dayOf" && personaBank) {
    const body = applyTemplate(pickRandom(personaBank.body), {
      creator,
      title: cleanTitle,
    });
    const title = pickRandom(personaBank.title);
    return { title, body };
  }

  const pool =
    kind === "dayBefore"
      ? creator
        ? DAY_BEFORE_TEMPLATES_WITH_CREATOR
        : DAY_BEFORE_TEMPLATES_NO_CREATOR
      : creator
        ? DAY_OF_TEMPLATES_WITH_CREATOR
        : DAY_OF_TEMPLATES_NO_CREATOR;
  const body = applyTemplate(pickRandom(pool), { creator, title: cleanTitle });
  const title = pickRandom(
    kind === "dayBefore" ? DAY_BEFORE_TITLES : REMINDER_TITLES,
  );
  return { title, body };
}

/**
 * Parse a YYYY-MM-DD date string into the local reminder timestamps around
 * that workout date. Any timestamp already in the past is skipped.
 */
function resolveReminderClock(
  scheduledTimeMinutes: number | null | undefined,
): { hour: number; minute: number } {
  if (
    typeof scheduledTimeMinutes === "number" &&
    Number.isInteger(scheduledTimeMinutes) &&
    scheduledTimeMinutes >= 0 &&
    scheduledTimeMinutes <= 1439
  ) {
    return {
      hour: Math.floor(scheduledTimeMinutes / 60),
      minute: scheduledTimeMinutes % 60,
    };
  }
  return { hour: DAY_OF_REMINDER_HOUR_24H, minute: 0 };
}

function buildReminderDates(
  scheduledFor: string,
  scheduledTimeMinutes?: number | null,
): Array<{ kind: ReminderKind; fireAt: Date }> {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(scheduledFor.trim());
  if (!match) {
    return [];
  }
  const [, year, month, day] = match;
  const scheduledDate = new Date(
    Number.parseInt(year, 10),
    Number.parseInt(month, 10) - 1,
    Number.parseInt(day, 10),
    0,
    0,
    0,
    0,
  );

  const { hour, minute } = resolveReminderClock(scheduledTimeMinutes);

  const dayBefore = new Date(scheduledDate);
  dayBefore.setDate(dayBefore.getDate() - 1);
  if (typeof scheduledTimeMinutes === "number") {
    dayBefore.setHours(hour, minute, 0, 0);
  } else {
    dayBefore.setHours(DAY_BEFORE_REMINDER_HOUR_24H, 0, 0, 0);
  }

  const dayOf = new Date(scheduledDate);
  dayOf.setHours(hour, minute, 0, 0);

  const now = Date.now();
  return [
    { kind: "dayBefore" as const, fireAt: dayBefore },
    { kind: "dayOf" as const, fireAt: dayOf },
  ].filter(({ fireAt }) => fireAt.getTime() > now);
}

/**
 * Schedule local notifications for a newly created scheduled workout. Safe
 * to call even if permission is denied; we return null and skip silently.
 */
export async function scheduleWorkoutReminder(
  routine: ScheduledWorkoutRecord,
): Promise<string[] | null> {
  const reminders = buildReminderDates(
    routine.scheduled_for,
    routine.scheduled_time_minutes,
  );
  if (reminders.length === 0) {
    return null;
  }

  const granted = await requestNotificationPermission();
  if (!granted) {
    return null;
  }

  const notificationIds: string[] = [];

  try {
    await cancelWorkoutReminder(routine.id);

    for (const reminder of reminders) {
      const copy = buildReminderCopy(routine, reminder.kind);
      const notificationId = await Notifications.scheduleNotificationAsync({
        content: {
          title: copy.title,
          body: copy.body,
          sound: "default",
          data: { scheduledWorkoutId: routine.id, reminderKind: reminder.kind },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: reminder.fireAt,
        },
      });
      notificationIds.push(notificationId);
    }

    const map = await readNotificationMap();
    map[routine.id] = notificationIds;
    await writeNotificationMap(map);

    return notificationIds;
  } catch {
    for (const notificationId of notificationIds) {
      try {
        await Notifications.cancelScheduledNotificationAsync(notificationId);
      } catch {
        // ignore cleanup failure
      }
    }
    return null;
  }
}

export async function cancelWorkoutReminder(
  scheduledWorkoutId: string,
): Promise<void> {
  const map = await readNotificationMap();
  const notificationIds = map[scheduledWorkoutId];
  if (!notificationIds) {
    return;
  }
  for (const notificationId of notificationIds) {
    try {
      await Notifications.cancelScheduledNotificationAsync(notificationId);
    } catch {
      // best-effort — the notification may have already fired or been cancelled
    }
  }
  delete map[scheduledWorkoutId];
  await writeNotificationMap(map);
}

/**
 * Drop any notification IDs from local storage whose scheduled_workout no
 * longer exists on the backend. Called once after the schedule list loads
 * so we don't leak cancelled schedule → orphaned notification pairs.
 */
export async function reconcileScheduledNotifications(
  currentScheduledWorkoutIds: readonly string[],
): Promise<void> {
  const map = await readNotificationMap();
  const alive = new Set(currentScheduledWorkoutIds);
  const stale = Object.keys(map).filter((id) => !alive.has(id));
  if (stale.length === 0) {
    return;
  }
  for (const id of stale) {
    const notificationIds = map[id];
    for (const notificationId of notificationIds ?? []) {
      try {
        await Notifications.cancelScheduledNotificationAsync(notificationId);
      } catch {
        // ignore
      }
    }
    delete map[id];
  }
  await writeNotificationMap(map);
}

const GYM_NUDGE_NOTIFICATION_ID_KEY = "@fitfo:gym-schedule-nudge-notification-id";

/** 24-hour ping when nothing is on the training calendar after a meaningful action. */
const NEXT_WORKOUT_NUDGE_DELAY_MS = 24 * 60 * 60 * 1000;

export const GYM_SCHEDULE_NUDGE_NOTIFICATION_KIND = "gym-schedule-nudge";

export type NextWorkoutNudgeReason =
  | "saved_workout"
  | "completed_workout"
  | "calendar_empty";

function localTodayYmd(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function normalizeScheduleYmd(scheduled_for: string): string {
  const trimmed = scheduled_for.trim();
  const match = /^(\d{4}-\d{2}-\d{2})/u.exec(trimmed);
  return match ? match[1] : trimmed.slice(0, 10);
}

function hasUpcomingScheduledWorkoutOnCalendar(
  rows: readonly ScheduledWorkoutRecord[],
): boolean {
  const today = localTodayYmd();
  return rows.some(
    (r) =>
      r.status === "scheduled" &&
      typeof r.scheduled_for === "string" &&
      normalizeScheduleYmd(r.scheduled_for) >= today,
  );
}

function computeNextGymNudgeFireDate(nowMs = Date.now()): Date {
  return new Date(nowMs + NEXT_WORKOUT_NUDGE_DELAY_MS);
}

function cleanNudgeWorkoutTitle(title: string | null | undefined): string {
  const trimmed = (title ?? "").trim();
  return trimmed.length > 0 ? trimmed : "that workout";
}

const CALENDAR_EMPTY_NUDGES: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: "Day 1 energy. Plan your lift.",
    body: "Nothing on the calendar yet. Pick a workout and schedule your next session.",
  },
  {
    title: "Time to go to the gym",
    body: "You don't have a workout scheduled. Plan your next session when you're ready.",
  },
  {
    title: "Your next session is unplanned.",
    body: "Pick a workout and put it on the calendar. Even one scheduled lift helps.",
  },
  {
    title: "Ready when you are 💪",
    body: "No workouts scheduled. Import from TikTok or Instagram, or build one from scratch.",
  },
  {
    title: "Let's get a workout on the books.",
    body: "Choose a saved workout and schedule it for this week.",
  },
];

function pickCalendarEmptyNudge(): { title: string; body: string } {
  const idx = new Date().getDate() % CALENDAR_EMPTY_NUDGES.length;
  return CALENDAR_EMPTY_NUDGES[idx] ?? CALENDAR_EMPTY_NUDGES[0];
}

function buildNextWorkoutNudgeCopy(args: {
  reason: NextWorkoutNudgeReason;
  streakDays?: number;
  workoutTitle?: string | null;
}): { title: string; body: string } {
  if (args.reason === "saved_workout") {
    const title = cleanNudgeWorkoutTitle(args.workoutTitle);
    return {
      title: "Schedule your next lift.",
      body: `You saved ${title}. Put it on the calendar for your next session.`,
    };
  }

  if (args.reason === "completed_workout") {
    const title = cleanNudgeWorkoutTitle(args.workoutTitle);
    const streak = args.streakDays ?? 0;
    if (streak >= 2) {
      return {
        title: `${streak}-day streak. Lock in the next one.`,
        body: `You finished ${title}. Schedule your next session while the momentum's hot.`,
      };
    }
    return {
      title: "Schedule your next session.",
      body: `Nice work on ${title}. Pick a day for your next lift.`,
    };
  }

  return pickCalendarEmptyNudge();
}

async function readGymNudgeNotificationId(): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(GYM_NUDGE_NOTIFICATION_ID_KEY);
    return raw && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

async function writeGymNudgeNotificationId(id: string | null): Promise<void> {
  try {
    if (id) {
      await AsyncStorage.setItem(GYM_NUDGE_NOTIFICATION_ID_KEY, id);
    } else {
      await AsyncStorage.removeItem(GYM_NUDGE_NOTIFICATION_ID_KEY);
    }
  } catch {
    // ignore
  }
}

/** Drops the repeating “schedule a workout” ping (e.g. on logout). */
export async function cancelGymScheduleNudge(): Promise<void> {
  const id = await readGymNudgeNotificationId();
  if (id) {
    try {
      await Notifications.cancelScheduledNotificationAsync(id);
    } catch {
      // already fired or cancelled
    }
  }
  await writeGymNudgeNotificationId(null);
}

/**
 * Keeps a single local notification 24 hours out when the user has no upcoming
 * scheduled workout (today or later). Contextual actions replace the generic
 * nudge so "saved workout" / "finished workout" copy is what the user sees.
 */
export async function scheduleNextWorkoutNudgeIfNeeded(args: {
  rows: readonly ScheduledWorkoutRecord[];
  reason: NextWorkoutNudgeReason;
  streakDays?: number;
  workoutTitle?: string | null;
  requestPermission?: boolean;
}): Promise<void> {
  try {
    // Disabled: sweep any previously-scheduled nudge and bail.
    if (!LOCAL_REENGAGEMENT_NUDGES_ENABLED) {
      await cancelGymScheduleNudge();
      return;
    }

    if (hasUpcomingScheduledWorkoutOnCalendar(args.rows)) {
      await cancelGymScheduleNudge();
      return;
    }

    const granted = args.requestPermission
      ? await requestNotificationPermission()
      : (await Notifications.getPermissionsAsync()).granted;
    if (!granted) {
      await cancelGymScheduleNudge();
      return;
    }

    await ensureReminderNotificationChannel();

    const existingId = await readGymNudgeNotificationId();
    if (existingId && args.reason === "calendar_empty") {
      const pending = await Notifications.getAllScheduledNotificationsAsync();
      if (pending.some((n) => n.identifier === existingId)) {
        return;
      }
    }

    await cancelGymScheduleNudge();

    const fireAt = computeNextGymNudgeFireDate();
    const copy = buildNextWorkoutNudgeCopy(args);
    const newId = await Notifications.scheduleNotificationAsync({
      content: {
        title: copy.title,
        body: copy.body,
        sound: "default",
        data: {
          kind: GYM_SCHEDULE_NUDGE_NOTIFICATION_KIND,
          reason: args.reason,
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: fireAt,
      },
    });
    await writeGymNudgeNotificationId(newId);
  } catch {
    // Non-fatal: scheduling APIs can fail on simulators / permission edge cases.
  }
}

/**
 * Backward-compatible generic sync used on app resume / schedule list load.
 * It only fills in a missing nudge; contextual save/complete nudges replace it.
 */
export async function syncGymScheduleNudgeIfNeeded(
  rows: readonly ScheduledWorkoutRecord[],
): Promise<void> {
  await scheduleNextWorkoutNudgeIfNeeded({
    rows,
    reason: "calendar_empty",
  });
}

// ─── Coaching daily "log your workout" reminder ────────────────────────────
// Client-side automation for coaching clients: a single daily local
// notification reminding them to log today's workout / check-in for their
// coach. Keeps the coach's accountability loop running without any server
// cron. Cancelled automatically when the client isn't linked to a coach.
//
// Uses a stable identifier so concurrent syncs replace rather than stack.
// Older builds stored a random id in AsyncStorage and raced when
// loadCoachingMe fired more than once — cancel still sweeps those orphans.

const COACHING_LOG_REMINDER_ID_KEY = "@fitfo:coaching-log-reminder-notification-id";
const COACHING_LOG_REMINDER_IDENTIFIER = "fitfo-coaching-log-reminder";
const COACHING_LOG_REMINDER_HOUR_24H = 18;

export const COACHING_LOG_REMINDER_NOTIFICATION_KIND = "coaching-log-reminder";

const COACHING_LOG_REMINDER_TITLES = [
  "Log today's workout.",
  "Don't break the chain.",
  "Coach is watching 👀",
  "Check in for today.",
];

function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** True when any completed_at falls on the device's local calendar day. */
export function hasCompletedWorkoutOnLocalDay(
  records: readonly { completed_at?: string | null }[],
  now: Date = new Date(),
): boolean {
  const today = localDayKey(now);
  for (const row of records) {
    const raw = row.completed_at;
    if (!raw) continue;
    const at = new Date(raw);
    if (Number.isNaN(at.getTime())) continue;
    if (localDayKey(at) === today) return true;
  }
  return false;
}

/**
 * Next local 6pm fire for the coaching log reminder.
 * Skips today when the athlete already trained, or when today's slot has passed.
 */
export function nextCoachingLogReminderFireAt(
  trainedToday: boolean,
  now: Date = new Date(),
): Date {
  const fire = new Date(now);
  fire.setHours(COACHING_LOG_REMINDER_HOUR_24H, 0, 0, 0);
  if (trainedToday || now.getTime() >= fire.getTime()) {
    fire.setDate(fire.getDate() + 1);
  }
  return fire;
}

function buildCoachingLogReminderCopy(coachName: string | null): {
  title: string;
  body: string;
} {
  const coach = (coachName ?? "").trim();
  const title = pickRandom(COACHING_LOG_REMINDER_TITLES);
  const body = coach
    ? `Did you train today? Log it so ${coach} can see your progress.`
    : "Did you train today? Log your workout so your coach can see your progress.";
  return { title, body };
}

function isCoachingLogReminderNotification(
  notification: Notifications.NotificationRequest,
): boolean {
  if (notification.identifier === COACHING_LOG_REMINDER_IDENTIFIER) {
    return true;
  }
  return notification.content.data?.kind === COACHING_LOG_REMINDER_NOTIFICATION_KIND;
}

/** Drops every pending coaching log reminder, including orphans from older builds. */
export async function cancelCoachingLogReminder(): Promise<void> {
  try {
    const pending = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      pending
        .filter(isCoachingLogReminderNotification)
        .map((n) =>
          Notifications.cancelScheduledNotificationAsync(n.identifier).catch(
            () => undefined,
          ),
        ),
    );
  } catch {
    // already fired or cancelled
  }

  // Legacy: older builds only tracked one random id in storage.
  try {
    const legacyId = await AsyncStorage.getItem(COACHING_LOG_REMINDER_ID_KEY);
    if (legacyId && legacyId.trim().length > 0) {
      try {
        await Notifications.cancelScheduledNotificationAsync(legacyId.trim());
      } catch {
        // already fired or cancelled
      }
      await AsyncStorage.removeItem(COACHING_LOG_REMINDER_ID_KEY);
    }
  } catch {
    // ignore
  }
}

// loadCoachingMe is fired from many App.tsx sites; serialize so two syncs
// can't both pass the "nothing pending" check and schedule duplicates.
let coachingLogReminderSyncChain: Promise<void> = Promise.resolve();

function coachingLogReminderTriggerDayKey(
  trigger: Notifications.NotificationRequest["trigger"],
): string | null {
  if (!trigger || typeof trigger !== "object") return null;
  const t = trigger as {
    type?: string;
    value?: number | Date;
    date?: number | Date;
  };
  const raw =
    "value" in t && t.value != null
      ? t.value
      : "date" in t && t.date != null
        ? t.date
        : null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : localDayKey(raw);
  }
  if (typeof raw === "number") {
    // Expo may return seconds or ms depending on platform/version.
    const ms = raw < 1e12 ? raw * 1000 : raw;
    const at = new Date(ms);
    return Number.isNaN(at.getTime()) ? null : localDayKey(at);
  }
  return null;
}

function isDailyCoachingLogReminderTrigger(
  trigger: Notifications.NotificationRequest["trigger"],
): boolean {
  if (!trigger || typeof trigger !== "object") return false;
  const t = trigger as { type?: string; hour?: number; repeats?: boolean };
  const type = String(t.type ?? "").toLowerCase();
  return type === "daily" || type === String(Notifications.SchedulableTriggerInputTypes.DAILY).toLowerCase();
}

/**
 * Keeps one coaching log reminder scheduled for linked clients.
 * - Not trained today → repeating daily at local 6pm.
 * - Already trained today → cancel today's daily and queue a one-shot for tomorrow 6pm
 *   so the evening nudge never fires after a logged workout.
 * No-op (and cancels) when not linked. Never prompts mid-session.
 */
export async function syncCoachingLogReminder(args: {
  linked: boolean;
  coachName?: string | null;
  /** When true, today's 6pm slot is skipped (athlete already trained). */
  trainedToday?: boolean;
}): Promise<void> {
  const run = async () => {
    try {
      if (!args.linked) {
        await cancelCoachingLogReminder();
        return;
      }

      const granted = (await Notifications.getPermissionsAsync()).granted;
      if (!granted) {
        await cancelCoachingLogReminder();
        return;
      }

      await ensureReminderNotificationChannel();

      const trainedToday = Boolean(args.trainedToday);
      const pending = await Notifications.getAllScheduledNotificationsAsync();
      const existing = pending.filter(isCoachingLogReminderNotification);

      if (!trainedToday) {
        // Daily repeat is correct while they still need to log today.
        if (existing.length === 1 && isDailyCoachingLogReminderTrigger(existing[0]?.trigger)) {
          return;
        }
      } else {
        const tomorrowKey = localDayKey(nextCoachingLogReminderFireAt(true));
        if (
          existing.length === 1 &&
          coachingLogReminderTriggerDayKey(existing[0]?.trigger) === tomorrowKey
        ) {
          return;
        }
      }

      await cancelCoachingLogReminder();

      const copy = buildCoachingLogReminderCopy(args.coachName ?? null);
      if (trainedToday) {
        await Notifications.scheduleNotificationAsync({
          identifier: COACHING_LOG_REMINDER_IDENTIFIER,
          content: {
            title: copy.title,
            body: copy.body,
            sound: "default",
            data: { kind: COACHING_LOG_REMINDER_NOTIFICATION_KIND },
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: nextCoachingLogReminderFireAt(true),
          },
        });
        return;
      }

      await Notifications.scheduleNotificationAsync({
        identifier: COACHING_LOG_REMINDER_IDENTIFIER,
        content: {
          title: copy.title,
          body: copy.body,
          sound: "default",
          data: { kind: COACHING_LOG_REMINDER_NOTIFICATION_KIND },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          hour: COACHING_LOG_REMINDER_HOUR_24H,
          minute: 0,
        },
      });
    } catch {
      // Non-fatal: scheduling APIs can fail on simulators / permission edge cases.
    }
  };

  const next = coachingLogReminderSyncChain.then(run, run);
  coachingLogReminderSyncChain = next.then(
    () => undefined,
    () => undefined,
  );
  await next;
}

// ─── Coach launch calendar local reminders ───────────────────────────────
// Daily nudge on the coach device until every required launch post is done.
// Complements server push (which needs a linked FitFo profile_id).

const LAUNCH_CALENDAR_REMINDER_IDENTIFIER = "fitfo-coach-launch-calendar";
const LAUNCH_CALENDAR_REMINDER_HOUR_24H = 10;

export const LAUNCH_CALENDAR_REMINDER_NOTIFICATION_KIND = "coach-launch-calendar";

function isLaunchCalendarReminderNotification(
  notification: Notifications.NotificationRequest,
): boolean {
  if (notification.identifier === LAUNCH_CALENDAR_REMINDER_IDENTIFIER) {
    return true;
  }
  return notification.content.data?.kind === LAUNCH_CALENDAR_REMINDER_NOTIFICATION_KIND;
}

export async function cancelLaunchCalendarReminders(): Promise<void> {
  try {
    const pending = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      pending
        .filter(isLaunchCalendarReminderNotification)
        .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
    );
  } catch {
    // Non-fatal
  }
}

/**
 * Schedule (or clear) a daily local reminder while the coach still has
 * incomplete launch-calendar posts. Call whenever the dashboard loads the
 * calendar payload.
 */
export async function syncLaunchCalendarReminders(args: {
  active: boolean;
  nextTitle?: string | null;
  remaining?: number;
}): Promise<void> {
  try {
    if (!args.active) {
      await cancelLaunchCalendarReminders();
      return;
    }

    const granted = (await Notifications.getPermissionsAsync()).granted;
    if (!granted) {
      await cancelLaunchCalendarReminders();
      return;
    }

    await ensureReminderNotificationChannel();

    const remaining = Math.max(1, args.remaining ?? 1);
    const nextTitle = (args.nextTitle || "").trim();
    const title = nextTitle ? `Launch post: ${nextTitle}` : "Launch calendar reminder";
    const body =
      remaining === 1
        ? "One launch post left, open your coach dashboard and check it off."
        : `${remaining} launch posts left before doors open. Open your dashboard.`;

    await cancelLaunchCalendarReminders();
    await Notifications.scheduleNotificationAsync({
      identifier: LAUNCH_CALENDAR_REMINDER_IDENTIFIER,
      content: {
        title,
        body,
        sound: "default",
        data: { kind: LAUNCH_CALENDAR_REMINDER_NOTIFICATION_KIND, type: "coaching_launch_calendar" },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: LAUNCH_CALENDAR_REMINDER_HOUR_24H,
        minute: 0,
      },
    });
  } catch {
    // Non-fatal: scheduling APIs can fail on simulators / permission edge cases.
  }
}

/**
 * Identifies the rest-timer "your rest is over" ping so the foreground handler
 * can suppress it (the in-workout overlay already cues the user with a buzz)
 * while still letting it fire on a backgrounded / locked phone.
 */
export const REST_TIMER_NOTIFICATION_KIND = "rest-timer-complete";

/**
 * Wire up how the app handles an incoming notification while in the
 * foreground. Called once at module load so reminders show a banner/sound
 * instead of getting silently swallowed.
 */
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const kind = notification?.request?.content?.data?.kind;
    // While the app is open, the rest overlay already vibrates when rest ends,
    // so a redundant banner/sound over the active workout would just be noise.
    // The OS still delivers this normally when the app is backgrounded/locked.
    if (
      kind === REST_TIMER_NOTIFICATION_KIND &&
      AppState.currentState === "active"
    ) {
      return {
        shouldPlaySound: false,
        shouldSetBadge: false,
        shouldShowBanner: false,
        shouldShowList: false,
      };
    }
    // Suppress channel chat banners while the app is open (in-app UI covers it).
    // Direct coach DMs still pop — post-call outreach needs to interrupt.
    if (kind === "coaching-chat" && AppState.currentState === "active") {
      const chatKind =
        typeof notification.request.content.data?.chatKind === "string"
          ? notification.request.content.data.chatKind
          : "";
      if (chatKind !== "direct") {
        return {
          shouldPlaySound: false,
          shouldSetBadge: false,
          shouldShowBanner: false,
          shouldShowList: false,
        };
      }
    }
    return {
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    };
  },
});

// ─── Rest-timer completion cue ─────────────────────────────────────────────
// A local notification scheduled to fire exactly when the active workout's
// rest period ends, so a user who locks their phone (or swaps apps) between
// sets still gets pinged to start the next one. Only one is ever pending at a
// time; starting/adjusting a rest re-schedules and skipping/finishing cancels.

export const REST_TIMER_NOTIFICATION_IDENTIFIER = "fitfo-rest-timer-complete";

let restTimerScheduleChain: Promise<void> = Promise.resolve();
/** Bumped on cancel so in-flight schedule ops become no-ops after skip/finish. */
let restTimerScheduleGeneration = 0;

async function cancelAllRestTimerNotifications(): Promise<void> {
  try {
    const pending = await Notifications.getAllScheduledNotificationsAsync();
    for (const notification of pending) {
      const kind = notification.content?.data?.kind;
      if (
        kind === REST_TIMER_NOTIFICATION_KIND ||
        notification.identifier === REST_TIMER_NOTIFICATION_IDENTIFIER
      ) {
        await Notifications.cancelScheduledNotificationAsync(notification.identifier);
      }
    }
  } catch {
    // Non-fatal — sweep best-effort before re-scheduling.
  }

  try {
    await Notifications.cancelScheduledNotificationAsync(
      REST_TIMER_NOTIFICATION_IDENTIFIER,
    );
  } catch {
    // already fired or cancelled
  }
}

/**
 * Schedule (or re-schedule) the "rest is over" ping for an absolute wall time.
 * Never prompts for permission mid-workout — if the user hasn't already granted
 * alerts we silently skip (the overlay still buzzes in-app).
 */
export async function scheduleRestCompleteCue(args: {
  /** Wall-clock ms when rest ends. Preferred over `secondsRemaining`. */
  fireAtMs?: number;
  /** Legacy relative scheduling — ignored when `fireAtMs` is set. */
  secondsRemaining?: number;
  nextExerciseName?: string | null;
  nextSetLabel?: string | null;
}): Promise<void> {
  const run = async () => {
    await cancelAllRestTimerNotifications();
    const generationAtRun = restTimerScheduleGeneration;

    const nowMs = Date.now();
    const fireAtMs =
      args.fireAtMs != null && Number.isFinite(args.fireAtMs)
        ? resolveRestNotificationFireAtMs(args.fireAtMs, nowMs)
        : resolveRestNotificationFireAtMs(
            nowMs + Math.round(args.secondsRemaining ?? 0) * 1000,
            nowMs,
          );
    if (fireAtMs == null) {
      return;
    }
    if (generationAtRun !== restTimerScheduleGeneration) {
      return;
    }

    const copy = buildRestCompleteNotificationCopy(args);
    if (!copy) {
      return;
    }

    try {
      const existing = await Notifications.getPermissionsAsync();
      if (!existing.granted) {
        return;
      }
    } catch {
      return;
    }

    if (generationAtRun !== restTimerScheduleGeneration) {
      return;
    }

    await ensureReminderNotificationChannel();

    try {
      await Notifications.scheduleNotificationAsync({
        identifier: REST_TIMER_NOTIFICATION_IDENTIFIER,
        content: {
          title: copy.title,
          body: copy.body,
          sound: "default",
          data: { kind: REST_TIMER_NOTIFICATION_KIND },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(fireAtMs),
        },
      });
    } catch {
      // Non-fatal: scheduling APIs can fail on simulators / permission edge cases.
    }
  };

  const next = restTimerScheduleChain.then(run, run);
  restTimerScheduleChain = next.then(
    () => undefined,
    () => undefined,
  );
  await next;
}

/** Drop any pending rest-timer ping (rest skipped, adjusted, or finished). */
export async function cancelRestCompleteCue(): Promise<void> {
  restTimerScheduleGeneration += 1;
  const generationAtRun = restTimerScheduleGeneration;
  const run = async () => {
    await cancelAllRestTimerNotifications();
    if (generationAtRun !== restTimerScheduleGeneration) {
      return;
    }
  };
  const next = restTimerScheduleChain.then(run, run);
  restTimerScheduleChain = next.then(
    () => undefined,
    () => undefined,
  );
  await next;
}

// ─── Workout paused nudge ──────────────────────────────────────────────────
// When a lifter leaves the clock paused (phone locked, scrolling TikTok, …)
// for a few minutes, ping them to get back under the bar. One pending cue at
// a time; resume / finish / discard cancels it.

export const WORKOUT_PAUSED_NOTIFICATION_KIND = "workout-paused-nudge";
export const WORKOUT_PAUSED_NOTIFICATION_IDENTIFIER = "fitfo-workout-paused-nudge";
/** How long a pause can sit before we bug them. */
export const WORKOUT_PAUSED_NUDGE_DELAY_MS = 3 * 60 * 1000;

let workoutPausedScheduleChain: Promise<void> = Promise.resolve();
let workoutPausedScheduleGeneration = 0;

async function cancelAllWorkoutPausedNotifications(): Promise<void> {
  try {
    const pending = await Notifications.getAllScheduledNotificationsAsync();
    for (const notification of pending) {
      const kind = notification.content?.data?.kind;
      if (
        kind === WORKOUT_PAUSED_NOTIFICATION_KIND ||
        notification.identifier === WORKOUT_PAUSED_NOTIFICATION_IDENTIFIER
      ) {
        await Notifications.cancelScheduledNotificationAsync(
          notification.identifier,
        );
      }
    }
  } catch {
    // Non-fatal — sweep best-effort before re-scheduling.
  }

  try {
    await Notifications.cancelScheduledNotificationAsync(
      WORKOUT_PAUSED_NOTIFICATION_IDENTIFIER,
    );
  } catch {
    // already fired or cancelled
  }
}

/**
 * Schedule (or re-schedule) a "still paused?" nudge for an absolute wall time.
 * Skips silently if notification permission isn't already granted.
 */
export async function scheduleWorkoutPausedNudge(args: {
  /** Wall-clock ms when the nudge should fire. */
  fireAtMs: number;
  workoutTitle?: string | null;
}): Promise<void> {
  const run = async () => {
    await cancelAllWorkoutPausedNotifications();
    const generationAtRun = workoutPausedScheduleGeneration;

    const fireAtMs = Math.round(args.fireAtMs);
    if (!Number.isFinite(fireAtMs) || fireAtMs <= Date.now() + 1_500) {
      return;
    }
    if (generationAtRun !== workoutPausedScheduleGeneration) {
      return;
    }

    try {
      const existing = await Notifications.getPermissionsAsync();
      if (!existing.granted) {
        return;
      }
    } catch {
      return;
    }

    if (generationAtRun !== workoutPausedScheduleGeneration) {
      return;
    }

    await ensureReminderNotificationChannel();

    const title = "Still paused?";
    const workout = args.workoutTitle?.trim();
    const body = workout
      ? `${workout} is waiting — tap to jump back in.`
      : "Your workout is waiting — tap to jump back in.";

    try {
      await Notifications.scheduleNotificationAsync({
        identifier: WORKOUT_PAUSED_NOTIFICATION_IDENTIFIER,
        content: {
          title,
          body,
          sound: "default",
          data: { kind: WORKOUT_PAUSED_NOTIFICATION_KIND },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(fireAtMs),
        },
      });
    } catch {
      // Non-fatal: scheduling APIs can fail on simulators / permission edge cases.
    }
  };

  const next = workoutPausedScheduleChain.then(run, run);
  workoutPausedScheduleChain = next.then(
    () => undefined,
    () => undefined,
  );
  await next;
}

/** Drop any pending paused-workout nudge (resumed, finished, or discarded). */
export async function cancelWorkoutPausedNudge(): Promise<void> {
  workoutPausedScheduleGeneration += 1;
  const generationAtRun = workoutPausedScheduleGeneration;
  const run = async () => {
    await cancelAllWorkoutPausedNotifications();
    if (generationAtRun !== workoutPausedScheduleGeneration) {
      return;
    }
  };
  const next = workoutPausedScheduleChain.then(run, run);
  workoutPausedScheduleChain = next.then(
    () => undefined,
    () => undefined,
  );
  await next;
}

// ─── Import-ready notifications ────────────────────────────────────────────
// Fired when a long-running ingestion job finishes while the user is no
// longer staring at the AddWorkoutModal. Reuses the same permission flow as
// scheduled-workout reminders.

export const INGESTION_READY_NOTIFICATION_KIND = "ingestion-ready";
// Lifecycle pushes from the server. App.tsx routes the pre-charge tap into
// the RC Customer Center; the converted push is informational only.
export const TRIAL_PRE_CHARGE_NOTIFICATION_KIND = "trial-pre-charge-48h";
export const TRIAL_CONVERTED_NOTIFICATION_KIND = "trial-converted";
/** V2 launch win-back for churned trial users — tap re-opens trial explainer. */
export const V2_LAUNCH_WINBACK_NOTIFICATION_KIND = "v2-launch-winback";
/** V2 launch broadcast to all users with push tokens — tap re-opens trial explainer. */
export const V2_LAUNCH_BROADCAST_NOTIFICATION_KIND = "v2-launch-broadcast";
/** First coaching livestream view — 20% off with COACHING20. */
export const COACHING_FIRST_STREAM_NOTIFICATION_KIND = "coaching-first-stream-coaching20";
/** Follow-up ~2 days after COACHING20 tap with no purchase — $1 week with COACHING1W. */
export const COACHING_ONE_WEEK_NOTIFICATION_KIND = "coaching-stream-1week-offer";
/** Daily server push nudging an active coaching client toward their next task. */
export const COACHING_NEXT_TASK_NOTIFICATION_KIND = "coaching-next-task";
/** Server-driven onboarding drip + idle re-engagement pushes. */
export const ENGAGEMENT_NOTIFICATION_KIND = "engagement";
/** One-time local nudge after first app unlock — coaching plans from creators. */
export const COACHING_PLANS_WELCOME_NOTIFICATION_KIND = "coaching-plans-welcome";
const COACHING_PLANS_WELCOME_SENT_KEY_PREFIX =
  "@fitfo:coaching-plans-welcome-sent:";
const COACHING_PLANS_WELCOME_PENDING_KEY_PREFIX =
  "@fitfo:coaching-plans-welcome-pending:";
/** A friend you added just started a workout — tap opens the leaderboard. */
export const FRIEND_LIVE_NOTIFICATION_KIND = "friend-live";
/** A friend you added just passed you on the streak board — tap opens the leaderboard. */
export const FRIEND_PASSED_NOTIFICATION_KIND = "friend-passed";

export const FRIEND_CHALLENGE_NOTIFICATION_KIND = "friend-challenge";

export const FRIEND_WORKOUT_TOGETHER_NOTIFICATION_KIND = "friend-workout-together";

/** Local reminder with stretch / nutrition / hydration tips after a logged workout. */
export const POST_WORKOUT_RECOVERY_NOTIFICATION_KIND = "post-workout-recovery";

const POST_WORKOUT_RECOVERY_IDS_KEY = "@fitfo:post-workout-recovery-notification-ids";
const POST_WORKOUT_RECOVERY_SOON_MINUTES = 45;
const POST_WORKOUT_RECOVERY_MORNING_HOUR = 8;
const POST_WORKOUT_RECOVERY_MORNING_MINUTE = 30;

export type EngagementNotificationScreen = "import" | "workouts" | "library" | "coach";

export interface NotifyWorkoutReadyArgs {
  title: string;
  creatorHandle: string | null;
  jobId: string;
}

export function buildCoachingPlansWelcomeCopy(creatorHandle?: string | null): {
  title: string;
  body: string;
} {
  const handle = creatorHandle?.trim().replace(/^@/, "");
  if (handle) {
    return {
      title: "Coaching plans are here 🔥",
      body: `@${handle} brought you here. Check out their coaching plan.`,
    };
  }
  return {
    title: "Coaching plans are here 🔥",
    body: "Check out coaching plans from the creators who brought you here.",
  };
}

async function wasCoachingPlansWelcomeSent(userId: string): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(
      `${COACHING_PLANS_WELCOME_SENT_KEY_PREFIX}${userId.trim()}`,
    );
    return raw === "1";
  } catch {
    return false;
  }
}

async function markCoachingPlansWelcomeSent(userId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(
      `${COACHING_PLANS_WELCOME_SENT_KEY_PREFIX}${userId.trim()}`,
      "1",
    );
    await AsyncStorage.removeItem(
      `${COACHING_PLANS_WELCOME_PENDING_KEY_PREFIX}${userId.trim()}`,
    );
  } catch {
    // best-effort
  }
}

export async function markCoachingPlansWelcomePending(userId: string): Promise<void> {
  const trimmed = userId.trim();
  if (!trimmed || (await wasCoachingPlansWelcomeSent(trimmed))) {
    return;
  }
  try {
    await AsyncStorage.setItem(
      `${COACHING_PLANS_WELCOME_PENDING_KEY_PREFIX}${trimmed}`,
      "1",
    );
  } catch {
    // best-effort
  }
}

export async function isCoachingPlansWelcomePending(userId: string): Promise<boolean> {
  const trimmed = userId.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const raw = await AsyncStorage.getItem(
      `${COACHING_PLANS_WELCOME_PENDING_KEY_PREFIX}${trimmed}`,
    );
    return raw === "1";
  } catch {
    return false;
  }
}

export async function notifyCoachingPlansWelcome(args: {
  userId: string;
  creatorHandle?: string | null;
}): Promise<boolean> {
  const userId = args.userId.trim();
  if (
    !userId ||
    (await wasCoachingPlansWelcomeSent(userId)) ||
    !(await isCoachingPlansWelcomePending(userId))
  ) {
    return false;
  }

  try {
    const permissions = await Notifications.getPermissionsAsync();
    if (!permissions.granted) {
      return false;
    }
  } catch {
    return false;
  }

  const copy = buildCoachingPlansWelcomeCopy(args.creatorHandle);
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: copy.title,
        body: copy.body,
        sound: "default",
        data: { kind: COACHING_PLANS_WELCOME_NOTIFICATION_KIND },
      },
      trigger: null,
    });
    await markCoachingPlansWelcomeSent(userId);
    return true;
  } catch {
    return false;
  }
}

export async function notifyWorkoutReady(
  args: NotifyWorkoutReadyArgs,
): Promise<string | null> {
  const granted = await requestNotificationPermission();
  if (!granted) {
    return null;
  }

  const copy = buildWorkoutReadyNotificationCopy({
    title: args.title,
    creatorHandle: args.creatorHandle,
  });

  try {
    return await Notifications.scheduleNotificationAsync({
      identifier: `fitfo-ingestion-ready-${args.jobId}`,
      content: {
        title: copy.title,
        body: copy.body,
        sound: "default",
        data: { kind: INGESTION_READY_NOTIFICATION_KIND, jobId: args.jobId },
      },
      // Fire immediately — `null` trigger on expo-notifications schedules now.
      trigger: null,
    });
  } catch {
    return null;
  }
}

/**
 * Reads the user's "always notify me when an import is slow" preference.
 * Returns false on miss / parse error so the first long import still shows
 * the opt-in card.
 */
export async function getAutoNotifyImportsPreference(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(AUTO_NOTIFY_IMPORTS_STORAGE_KEY);
    return raw === "true";
  } catch {
    return false;
  }
}

export async function setAutoNotifyImportsPreference(
  value: boolean,
): Promise<void> {
  try {
    if (value) {
      await AsyncStorage.setItem(AUTO_NOTIFY_IMPORTS_STORAGE_KEY, "true");
    } else {
      await AsyncStorage.removeItem(AUTO_NOTIFY_IMPORTS_STORAGE_KEY);
    }
  } catch {
    // Best-effort — failing to persist just means we'll re-ask next time.
  }
}

/**
 * Recovery tip reminders (hydrate / nutrition / stretch) after logged workouts.
 * Defaults to enabled when unset.
 */
export async function getRecoveryTipsNotificationsEnabled(): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(RECOVERY_TIPS_NOTIFICATIONS_STORAGE_KEY);
    if (raw == null) {
      return true;
    }
    return raw !== "false";
  } catch {
    return true;
  }
}

export async function setRecoveryTipsNotificationsEnabled(
  value: boolean,
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      RECOVERY_TIPS_NOTIFICATIONS_STORAGE_KEY,
      value ? "true" : "false",
    );
    if (!value) {
      await cancelPostWorkoutRecoveryReminders();
    }
  } catch {
    // Best-effort.
  }
}

async function readPostWorkoutRecoveryNotificationIds(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(POST_WORKOUT_RECOVERY_IDS_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((value): value is string => typeof value === "string");
  } catch {
    return [];
  }
}

async function writePostWorkoutRecoveryNotificationIds(ids: string[]): Promise<void> {
  try {
    await AsyncStorage.setItem(POST_WORKOUT_RECOVERY_IDS_KEY, JSON.stringify(ids));
  } catch {
    // Non-fatal.
  }
}

export async function cancelPostWorkoutRecoveryReminders(): Promise<void> {
  try {
    const ids = await readPostWorkoutRecoveryNotificationIds();
    await Promise.all(
      ids.map((id) => Notifications.cancelScheduledNotificationAsync(id)),
    );
    await writePostWorkoutRecoveryNotificationIds([]);
  } catch {
    // Non-fatal.
  }
}

function computeNextMorningRecoveryReminder(): Date | null {
  const now = new Date();
  const fireAt = new Date(now);
  fireAt.setDate(fireAt.getDate() + 1);
  fireAt.setHours(POST_WORKOUT_RECOVERY_MORNING_HOUR, POST_WORKOUT_RECOVERY_MORNING_MINUTE, 0, 0);
  if (fireAt.getTime() <= now.getTime()) {
    return null;
  }
  return fireAt;
}

/**
 * Schedules gentle recovery reminders after a completed workout:
 * ~45 minutes later (hydrate / nutrition) and next morning (stretch / mobility).
 */
export async function schedulePostWorkoutRecoveryReminders(args: {
  workout: CompletedWorkoutRecord;
  durationSec: number;
  requestPermission?: boolean;
}): Promise<void> {
  try {
    // Disabled: sweep any previously-scheduled recovery reminders and bail.
    if (!LOCAL_REENGAGEMENT_NUDGES_ENABLED) {
      await cancelPostWorkoutRecoveryReminders();
      return;
    }

    if (!(await getRecoveryTipsNotificationsEnabled())) {
      await cancelPostWorkoutRecoveryReminders();
      return;
    }

    const granted = args.requestPermission
      ? await requestNotificationPermission()
      : (await Notifications.getPermissionsAsync()).granted;
    if (!granted) {
      await cancelPostWorkoutRecoveryReminders();
      return;
    }

    await ensureReminderNotificationChannel();
    await cancelPostWorkoutRecoveryReminders();

    const soonTip = pickRecoveryNotificationTip(args.workout, args.durationSec, "soon");
    const morningTip = pickRecoveryNotificationTip(args.workout, args.durationSec, "morning");
    const workoutTitle = args.workout.title?.trim() || null;

    const soonAt = new Date(Date.now() + POST_WORKOUT_RECOVERY_SOON_MINUTES * 60 * 1000);
    const morningAt = computeNextMorningRecoveryReminder();
    const scheduledIds: string[] = [];

    const soonId = await Notifications.scheduleNotificationAsync({
      content: {
        title: recoveryTipNotificationTitle(soonTip, workoutTitle),
        body: soonTip.body,
        sound: "default",
        data: {
          kind: POST_WORKOUT_RECOVERY_NOTIFICATION_KIND,
          slot: "soon",
          workoutId: args.workout.id,
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: soonAt,
      },
    });
    scheduledIds.push(soonId);

    if (morningAt) {
      const morningId = await Notifications.scheduleNotificationAsync({
        content: {
          title: "Morning recovery check-in",
          body: morningTip.body,
          sound: "default",
          data: {
            kind: POST_WORKOUT_RECOVERY_NOTIFICATION_KIND,
            slot: "morning",
            workoutId: args.workout.id,
          },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: morningAt,
        },
      });
      scheduledIds.push(morningId);
    }

    await writePostWorkoutRecoveryNotificationIds(scheduledIds);
  } catch {
    // Non-fatal: scheduling APIs can fail on simulators / permission edge cases.
  }
}

/**
 * Registers the Expo push token with the API (after notification permission).
 * Safe no-op on failure (simulator, missing EAS project id, etc.).
 */
export async function syncExpoPushTokenWithBackend(
  accessToken: string | null | undefined,
): Promise<void> {
  if (!accessToken?.trim()) {
    return;
  }
  try {
    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== "granted") {
      const req = await Notifications.requestPermissionsAsync();
      status = req.status;
    }
    if (status !== "granted") {
      return;
    }
    const extra = Constants.expoConfig?.extra as
      | { eas?: { projectId?: string } }
      | undefined;
    const projectId =
      extra?.eas?.projectId ??
      (
        Constants as {
          easConfig?: { projectId?: string };
        }
      ).easConfig?.projectId;
    const tokenResult = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    const token = tokenResult.data?.trim();
    if (!token) {
      return;
    }
    await registerExpoPushTokenApi(accessToken, token, getDeviceTimezone());
  } catch {
    // Missing projectId, Expo Go limitations, etc.
  }
}
