/**
 * Device calendar sync for scheduled workouts.
 *
 * All expo-calendar access flows through this module so permission handling
 * and calendar selection live in one place. This is a one-way export: Fitfo
 * creates/updates/deletes an event when a scheduled workout changes, and
 * never reads the calendar back into the app.
 *
 * "Connected" is a local flag we set after the athlete grants permission and
 * opts in; disconnecting only clears the local opt-in — it does not revoke
 * the OS permission or remove previously-created events (same posture as
 * appleHealthService's disconnect).
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Calendar from "expo-calendar";
import { Linking, Platform } from "react-native";

import { normalizeScheduleTimeMinutes } from "./scheduleTime";
import type { ScheduledWorkoutRecord } from "../types";

export type CalendarSyncStatus = "unavailable" | "not_connected" | "connected";

export type CalendarAddMode = "auto" | "ask";

export type CalendarSyncConnectResult =
  | { connected: true }
  | {
      connected: false;
      reason: "permission_denied" | "no_calendar_found" | "request_failed";
    };

export type CalendarSyncEventResult =
  | { result: "synced"; eventId: string }
  | { result: "skipped" | "failed" };

export type WritableCalendarOption = {
  id: string;
  title: string;
  sourceName: string;
  color: string;
  isPrimary: boolean;
};

export type DayCalendarEventPreview = {
  id: string;
  title: string;
  startDate: Date;
  endDate: Date;
  allDay: boolean;
  calendarTitle: string;
};

const CONNECTED_STORAGE_KEY = "@fitfo/calendar-sync-connected";
const LIVE_CONNECTED_STORAGE_KEY = "@fitfo/live-calendar-sync-connected";
const ENABLED_STORAGE_KEY = "@fitfo/calendar-sync-enabled";
const CALENDAR_ID_STORAGE_KEY = "@fitfo/calendar-sync-calendar-id";
const SECONDARY_CALENDAR_ID_STORAGE_KEY = "@fitfo/calendar-sync-secondary-calendar-id";
const ADD_MODE_STORAGE_KEY = "@fitfo/calendar-sync-add-mode";
const SECONDARY_EVENTS_STORAGE_KEY = "@fitfo/calendar-sync-secondary-event-ids";

/** iOS only — private Settings URLs; tried in order until one opens. */
const IOS_CALENDAR_ACCOUNT_SETTINGS_URLS = [
  "App-Prefs:CALENDAR&path=ADD_ACCOUNT",
  "App-Prefs:ACCOUNTS_AND_PASSWORDS&path=ADD_ACCOUNT",
  "App-Prefs:CALENDAR",
  "prefs:root=CALENDAR&path=ADD_ACCOUNT",
  "prefs:root=ACCOUNTS_AND_PASSWORDS&path=ADD_ACCOUNT",
  "prefs:root=CALENDAR",
  "App-Prefs:",
] as const;

export type CalendarAccessState =
  | "granted"
  | "denied"
  | "undetermined"
  | "unavailable";

/** No estimated duration is tracked on scheduled workouts yet, so every event gets a fixed hour. */
const EVENT_DURATION_MINUTES = 60;

/** True when this device can write calendar events (expo-calendar ships in Expo Go on both platforms). */
export function isCalendarSyncSupported(): boolean {
  return Platform.OS === "ios" || Platform.OS === "android";
}

export type EnsureCalendarSyncResult =
  | { ready: true }
  | {
      ready: false;
      reason: "unsupported" | "disabled" | "permission_denied" | "no_calendar" | "failed";
    };

let ensureCalendarSyncInFlight: Promise<EnsureCalendarSyncResult> | null = null;

async function getStoredConnectedFlag(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(CONNECTED_STORAGE_KEY)) === "1";
  } catch {
    return false;
  }
}

/** Calendar sync is on by default; only an explicit opt-out turns it off. */
export async function getCalendarSyncEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(ENABLED_STORAGE_KEY)) !== "0";
  } catch {
    return true;
  }
}

export async function setCalendarSyncEnabled(enabled: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(ENABLED_STORAGE_KEY, enabled ? "1" : "0");
  } catch (error) {
    console.warn("[calendarSync] failed to persist enabled flag:", error);
  }
}

export async function getCalendarSyncStatus(): Promise<CalendarSyncStatus> {
  if (!isCalendarSyncSupported()) {
    return "unavailable";
  }
  if (!(await getCalendarSyncEnabled())) {
    return "not_connected";
  }
  return (await getStoredConnectedFlag()) ? "connected" : "not_connected";
}

export async function getCalendarAddMode(): Promise<CalendarAddMode> {
  try {
    const stored = await AsyncStorage.getItem(ADD_MODE_STORAGE_KEY);
    return stored === "ask" ? "ask" : "auto";
  } catch {
    return "auto";
  }
}

export async function setCalendarAddMode(mode: CalendarAddMode): Promise<void> {
  try {
    await AsyncStorage.setItem(ADD_MODE_STORAGE_KEY, mode);
  } catch (error) {
    console.warn("[calendarSync] failed to persist add mode:", error);
  }
}

async function getStoredCalendarId(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(CALENDAR_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function getSecondaryCalendarId(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(SECONDARY_CALENDAR_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function setSecondaryCalendarId(
  calendarId: string | null,
): Promise<void> {
  try {
    if (calendarId?.trim()) {
      await AsyncStorage.setItem(
        SECONDARY_CALENDAR_ID_STORAGE_KEY,
        calendarId.trim(),
      );
    } else {
      await AsyncStorage.removeItem(SECONDARY_CALENDAR_ID_STORAGE_KEY);
    }
  } catch (error) {
    console.warn("[calendarSync] failed to persist secondary calendar:", error);
  }
}

async function getSecondaryEventMap(): Promise<Record<string, string>> {
  try {
    const raw = await AsyncStorage.getItem(SECONDARY_EVENTS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return {};
    }
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

async function setSecondaryEventId(
  scheduledWorkoutId: string,
  eventId: string,
): Promise<void> {
  try {
    const map = await getSecondaryEventMap();
    map[scheduledWorkoutId] = eventId;
    await AsyncStorage.setItem(SECONDARY_EVENTS_STORAGE_KEY, JSON.stringify(map));
  } catch (error) {
    console.warn("[calendarSync] failed to persist secondary event id:", error);
  }
}

async function removeSecondaryEventId(scheduledWorkoutId: string): Promise<void> {
  try {
    const map = await getSecondaryEventMap();
    delete map[scheduledWorkoutId];
    await AsyncStorage.setItem(SECONDARY_EVENTS_STORAGE_KEY, JSON.stringify(map));
  } catch (error) {
    console.warn("[calendarSync] failed to remove secondary event id:", error);
  }
}

/**
 * Pick the calendar events get created in. iOS exposes the athlete's default
 * calendar directly; Android has no such API, so prefer the calendar flagged
 * primary and fall back to the first modifiable one (OEM calendar apps vary
 * in which flags they set).
 */
async function resolveDefaultCalendarId(): Promise<string | null> {
  if (Platform.OS === "ios") {
    const defaultCalendar = await Calendar.getDefaultCalendarAsync();
    return defaultCalendar?.id ?? null;
  }
  const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
  const writable = calendars.filter((calendar) => calendar.allowsModifications);
  const primary = writable.find((calendar) => calendar.isPrimary);
  return primary?.id ?? writable[0]?.id ?? null;
}

export async function getCalendarAccessState(): Promise<CalendarAccessState> {
  if (!isCalendarSyncSupported()) {
    return "unavailable";
  }
  try {
    const { status } = await Calendar.getCalendarPermissionsAsync();
    if (status === "granted") {
      return "granted";
    }
    if (status === "denied") {
      return "denied";
    }
    return "undetermined";
  } catch {
    return "unavailable";
  }
}

export async function ensureCalendarPermission(options?: {
  request?: boolean;
}): Promise<boolean> {
  if (!isCalendarSyncSupported()) {
    return false;
  }
  try {
    let permission = await Calendar.getCalendarPermissionsAsync();
    if (permission.status === "granted") {
      return true;
    }
    if (options?.request) {
      permission = await Calendar.requestCalendarPermissionsAsync();
    }
    return permission.status === "granted";
  } catch (error) {
    console.warn("[calendarSync] calendar permission check failed:", error);
    return false;
  }
}

export async function listWritableCalendars(options?: {
  requestPermission?: boolean;
}): Promise<WritableCalendarOption[]> {
  if (!isCalendarSyncSupported()) {
    return [];
  }
  try {
    const hasPermission = await ensureCalendarPermission({
      request: options?.requestPermission,
    });
    if (!hasPermission) {
      return [];
    }
    const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
    return calendars
      .filter((calendar) => calendar.allowsModifications)
      .map((calendar) => ({
        id: calendar.id,
        title: calendar.title,
        sourceName:
          calendar.source?.name?.trim() ||
          calendar.ownerAccount?.trim() ||
          "Calendar",
        color: calendar.color,
        isPrimary: Boolean(calendar.isPrimary),
      }))
      .sort(
        (left, right) =>
          left.sourceName.localeCompare(right.sourceName) ||
          left.title.localeCompare(right.title),
      );
  } catch (error) {
    console.warn("[calendarSync] failed to list calendars:", error);
    return [];
  }
}

function parseIsoDateToDayWindow(isoDate: string): { startDate: Date; endDate: Date } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    return null;
  }
  const [, year, month, day] = match;
  const startDate = new Date(
    Number.parseInt(year, 10),
    Number.parseInt(month, 10) - 1,
    Number.parseInt(day, 10),
    0,
    0,
    0,
    0,
  );
  const endDate = new Date(
    Number.parseInt(year, 10),
    Number.parseInt(month, 10) - 1,
    Number.parseInt(day, 10),
    23,
    59,
    59,
    999,
  );
  return { startDate, endDate };
}

/** Read events on a day when calendar sync is connected and read access is granted. */
export async function fetchDayCalendarEvents(
  isoDate: string,
): Promise<DayCalendarEventPreview[]> {
  if ((await getCalendarSyncStatus()) !== "connected") {
    return [];
  }
  const hasPermission = await ensureCalendarPermission({ request: false });
  if (!hasPermission) {
    return [];
  }
  const window = parseIsoDateToDayWindow(isoDate);
  if (!window) {
    return [];
  }

  try {
    const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
    const calendarIds = calendars.map((calendar) => calendar.id);
    if (calendarIds.length === 0) {
      return [];
    }

    const events = await Calendar.getEventsAsync(
      calendarIds,
      window.startDate,
      window.endDate,
    );
    const calendarTitleById = new Map(
      calendars.map((calendar) => [calendar.id, calendar.title]),
    );

    return events
      .map((event) => ({
        id: event.id,
        title: event.title?.trim() || "Busy",
        startDate: new Date(event.startDate),
        endDate: new Date(event.endDate),
        allDay: Boolean(event.allDay),
        calendarTitle: calendarTitleById.get(event.calendarId) ?? "Calendar",
      }))
      .sort((left, right) => left.startDate.getTime() - right.startDate.getTime());
  } catch (error) {
    console.warn("[calendarSync] failed to fetch day events:", error);
    return [];
  }
}

/** Opens the device calendar app focused on the given day. */
export async function openSystemCalendarForDay(isoDate: string): Promise<void> {
  const window = parseIsoDateToDayWindow(isoDate);
  if (!window) {
    return;
  }

  try {
    if (Platform.OS === "ios") {
      const seconds = Math.floor(window.startDate.getTime() / 1000);
      await Linking.openURL(`calshow:${seconds}`);
      return;
    }
    if (Platform.OS === "android") {
      await Linking.openURL(
        `content://com.android.calendar/time/${window.startDate.getTime()}`,
      );
    }
  } catch (error) {
    console.warn("[calendarSync] failed to open system calendar:", error);
  }
}

async function tryOpenSystemUrl(url: string): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

export async function openCalendarPermissionSettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch (error) {
    console.warn("[calendarSync] failed to open app permission settings:", error);
  }
}

export async function openCalendarAccountSettings(): Promise<void> {
  try {
    if (Platform.OS === "android") {
      try {
        await Linking.sendIntent("android.settings.ADD_ACCOUNT_SETTINGS");
        return;
      } catch (androidError) {
        console.warn(
          "[calendarSync] add-account intent failed, trying sync settings:",
          androidError,
        );
      }
      await Linking.sendIntent("android.settings.SYNC_SETTINGS");
      return;
    }

    if (Platform.OS === "ios") {
      for (const url of IOS_CALENDAR_ACCOUNT_SETTINGS_URLS) {
        if (await tryOpenSystemUrl(url)) {
          return;
        }
      }
      console.warn("[calendarSync] failed to open calendar account settings");
    }
  } catch (error) {
    console.warn("[calendarSync] failed to open calendar account settings:", error);
  }
}

/**
 * Finish calendar setup when sync is enabled: request permission once if needed,
 * then pick a destination calendar. Skips quietly when the athlete opted out or
 * already denied access — callers should show inline UI instead of re-prompting.
 */
export async function ensureCalendarSyncReady(options?: {
  requestPermission?: boolean;
}): Promise<EnsureCalendarSyncResult> {
  if (ensureCalendarSyncInFlight) {
    return ensureCalendarSyncInFlight;
  }

  ensureCalendarSyncInFlight = (async (): Promise<EnsureCalendarSyncResult> => {
    if (!isCalendarSyncSupported()) {
      return { ready: false, reason: "unsupported" };
    }
    if (!(await getCalendarSyncEnabled())) {
      return { ready: false, reason: "disabled" };
    }

    const access = await getCalendarAccessState();
    if (access === "granted" && (await getStoredConnectedFlag())) {
      return { ready: true };
    }
    if (access === "denied") {
      return { ready: false, reason: "permission_denied" };
    }
    if (access === "undetermined" && !options?.requestPermission) {
      return { ready: false, reason: "permission_denied" };
    }

    const connectResult = await connectCalendarSync();
    if (connectResult.connected) {
      return { ready: true };
    }
    if (connectResult.reason === "permission_denied") {
      return { ready: false, reason: "permission_denied" };
    }
    if (connectResult.reason === "no_calendar_found") {
      return { ready: false, reason: "no_calendar" };
    }
    return { ready: false, reason: "failed" };
  })();

  try {
    return await ensureCalendarSyncInFlight;
  } finally {
    ensureCalendarSyncInFlight = null;
  }
}

/**
 * Show the calendar permission prompt and pick the target calendar. Only call
 * this from a user action (Settings) — never on app launch.
 */
export async function connectCalendarSync(options?: {
  calendarId?: string | null;
}): Promise<CalendarSyncConnectResult> {
  if (!isCalendarSyncSupported()) {
    return { connected: false, reason: "request_failed" };
  }
  try {
    const { status } = await Calendar.requestCalendarPermissionsAsync();
    if (status !== "granted") {
      return { connected: false, reason: "permission_denied" };
    }

    const writable = await listWritableCalendars();
    const preferredId = options?.calendarId?.trim() || null;
    const calendarId =
      (preferredId && writable.some((calendar) => calendar.id === preferredId)
        ? preferredId
        : null) ??
      (await getStoredCalendarId()) ??
      (await resolveDefaultCalendarId());

    if (!calendarId || !writable.some((calendar) => calendar.id === calendarId)) {
      return { connected: false, reason: "no_calendar_found" };
    }

    await AsyncStorage.setItem(CALENDAR_ID_STORAGE_KEY, calendarId);
    await AsyncStorage.setItem(CONNECTED_STORAGE_KEY, "1");
    await AsyncStorage.setItem(ENABLED_STORAGE_KEY, "1");
    await setLiveSessionCalendarConnectedFlag(true);
    return { connected: true };
  } catch (error) {
    console.warn("[calendarSync] connect failed:", error);
    return { connected: false, reason: "request_failed" };
  }
}

export async function setSelectedCalendarId(calendarId: string): Promise<boolean> {
  const trimmed = calendarId.trim();
  if (!trimmed) {
    return false;
  }
  const writable = await listWritableCalendars();
  if (!writable.some((calendar) => calendar.id === trimmed)) {
    return false;
  }
  try {
    await AsyncStorage.setItem(CALENDAR_ID_STORAGE_KEY, trimmed);
    if (await getStoredConnectedFlag()) {
      await AsyncStorage.setItem(CONNECTED_STORAGE_KEY, "1");
    }
    return true;
  } catch (error) {
    console.warn("[calendarSync] failed to set calendar:", error);
    return false;
  }
}

/**
 * Stop syncing from Fitfo's side. The OS-level calendar permission stays
 * granted and events already on the calendar are left alone; we just clear
 * the local opt-in.
 */
export async function disconnectCalendarSync(): Promise<void> {
  try {
    await AsyncStorage.multiRemove([
      CONNECTED_STORAGE_KEY,
      SECONDARY_CALENDAR_ID_STORAGE_KEY,
      SECONDARY_EVENTS_STORAGE_KEY,
    ]);
  } catch (error) {
    console.warn("[calendarSync] failed to clear connection flags:", error);
  }
}

async function getLiveSessionCalendarConnectedFlag(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(LIVE_CONNECTED_STORAGE_KEY)) === "1";
  } catch {
    return false;
  }
}

async function setLiveSessionCalendarConnectedFlag(connected: boolean): Promise<void> {
  try {
    if (connected) {
      await AsyncStorage.setItem(LIVE_CONNECTED_STORAGE_KEY, "1");
    } else {
      await AsyncStorage.removeItem(LIVE_CONNECTED_STORAGE_KEY);
    }
  } catch (error) {
    console.warn("[calendarSync] failed to persist live calendar flag:", error);
  }
}

/** Pro workout sync or free live-call / webinar calendar opt-in. */
export async function isLiveSessionCalendarSyncActive(): Promise<boolean> {
  if ((await getCalendarSyncStatus()) === "connected") {
    return true;
  }
  return getLiveSessionCalendarConnectedFlag();
}

export type EnsureLiveSessionCalendarResult =
  | { ready: true }
  | {
      ready: false;
      reason: "unsupported" | "permission_denied" | "no_calendar" | "failed";
    };

/**
 * Opt in to mirroring live calls on the device calendar without Fitfo Pro.
 * Does not set workout sync "connected" — safe for free members.
 */
export async function connectLiveSessionCalendarSync(options?: {
  calendarId?: string | null;
}): Promise<CalendarSyncConnectResult> {
  if (!isCalendarSyncSupported()) {
    return { connected: false, reason: "request_failed" };
  }
  try {
    const { status } = await Calendar.requestCalendarPermissionsAsync();
    if (status !== "granted") {
      return { connected: false, reason: "permission_denied" };
    }

    const writable = await listWritableCalendars();
    const preferredId = options?.calendarId?.trim() || null;
    const calendarId =
      (preferredId && writable.some((calendar) => calendar.id === preferredId)
        ? preferredId
        : null) ??
      (await getStoredCalendarId()) ??
      (await resolveDefaultCalendarId());

    if (!calendarId || !writable.some((calendar) => calendar.id === calendarId)) {
      return { connected: false, reason: "no_calendar_found" };
    }

    await AsyncStorage.setItem(CALENDAR_ID_STORAGE_KEY, calendarId);
    await setLiveSessionCalendarConnectedFlag(true);
    return { connected: true };
  } catch (error) {
    console.warn("[calendarSync] live connect failed:", error);
    return { connected: false, reason: "request_failed" };
  }
}

/** Writable calendar used for live sessions (workout sync or live-only opt-in). */
export async function resolveLiveSessionCalendarId(): Promise<string | null> {
  if (!(await isLiveSessionCalendarSyncActive())) {
    return null;
  }
  const stored = await getStoredCalendarId();
  if (stored) {
    return stored;
  }
  return resolveDefaultCalendarId();
}

/**
 * Prepare live-session calendar mirroring. Reuses Pro workout calendar when
 * connected; otherwise uses live-only opt-in (including prior Pro calendar id
 * after downgrade when OS permission is still granted).
 */
export async function ensureLiveSessionCalendarReady(options?: {
  requestPermission?: boolean;
}): Promise<EnsureLiveSessionCalendarResult> {
  if (!isCalendarSyncSupported()) {
    return { ready: false, reason: "unsupported" };
  }

  const existingId = await resolveLiveSessionCalendarId();
  if (existingId) {
    const writable = await listWritableCalendars();
    if (writable.some((calendar) => calendar.id === existingId)) {
      return { ready: true };
    }
  }

  if ((await getCalendarAccessState()) === "granted") {
    const storedId = await getStoredCalendarId();
    if (storedId) {
      const writable = await listWritableCalendars();
      if (writable.some((calendar) => calendar.id === storedId)) {
        await setLiveSessionCalendarConnectedFlag(true);
        return { ready: true };
      }
    }
  }

  if (!options?.requestPermission) {
    return { ready: false, reason: "permission_denied" };
  }

  const result = await connectLiveSessionCalendarSync();
  if (result.connected) {
    return { ready: true };
  }
  if (result.reason === "permission_denied") {
    return { ready: false, reason: "permission_denied" };
  }
  if (result.reason === "no_calendar_found") {
    return { ready: false, reason: "no_calendar" };
  }
  return { ready: false, reason: "failed" };
}

export async function getSelectedCalendarId(): Promise<string | null> {
  return getStoredCalendarId();
}

/** Display name of the calendar events go into, for the Settings row. */
export async function getSelectedCalendarName(): Promise<string | null> {
  try {
    const calendarId = await getStoredCalendarId();
    if (!calendarId) {
      return null;
    }
    const calendars = await listWritableCalendars();
    return calendars.find((calendar) => calendar.id === calendarId)?.title ?? null;
  } catch (error) {
    console.warn("[calendarSync] failed to read calendar name:", error);
    return null;
  }
}

export async function getSelectedCalendarSummary(): Promise<string | null> {
  try {
    const calendarId = await getStoredCalendarId();
    if (!calendarId) {
      return null;
    }
    const calendars = await listWritableCalendars();
    const match = calendars.find((calendar) => calendar.id === calendarId);
    if (!match) {
      return null;
    }
    return `${match.title} · ${match.sourceName}`;
  } catch {
    return null;
  }
}

function buildEventWindow(scheduled: ScheduledWorkoutRecord): {
  startDate: Date;
  endDate: Date;
} | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(scheduled.scheduled_for.trim());
  if (!match) {
    return null;
  }
  const [, year, month, day] = match;
  const minutes = normalizeScheduleTimeMinutes(scheduled.scheduled_time_minutes);
  const startDate = new Date(
    Number.parseInt(year, 10),
    Number.parseInt(month, 10) - 1,
    Number.parseInt(day, 10),
    Math.floor(minutes / 60),
    minutes % 60,
    0,
    0,
  );
  const endDate = new Date(
    startDate.getTime() + EVENT_DURATION_MINUTES * 60 * 1000,
  );
  return { startDate, endDate };
}

function buildEventDetails(scheduled: ScheduledWorkoutRecord) {
  const window = buildEventWindow(scheduled);
  if (!window) {
    return null;
  }
  return {
    title: scheduled.title,
    notes: scheduled.description ?? undefined,
    startDate: window.startDate,
    endDate: window.endDate,
  };
}

async function syncSecondaryCalendarEvent(
  scheduled: ScheduledWorkoutRecord,
  details: NonNullable<ReturnType<typeof buildEventDetails>>,
): Promise<void> {
  const secondaryCalendarId = await getSecondaryCalendarId();
  if (!secondaryCalendarId) {
    return;
  }
  const primaryCalendarId = await getStoredCalendarId();
  if (secondaryCalendarId === primaryCalendarId) {
    return;
  }
  try {
    const eventId = await Calendar.createEventAsync(secondaryCalendarId, details);
    await setSecondaryEventId(scheduled.id, eventId);
  } catch (error) {
    console.warn("[calendarSync] secondary event create failed:", error);
  }
}

/**
 * Fire-and-forget sync used when a workout is scheduled. Never throws and
 * never prompts: skips quietly unless the athlete already connected.
 */
export async function syncScheduledWorkoutToCalendar(
  scheduled: ScheduledWorkoutRecord,
): Promise<CalendarSyncEventResult> {
  try {
    if ((await getCalendarSyncStatus()) !== "connected") {
      return { result: "skipped" };
    }
    const calendarId = await getStoredCalendarId();
    if (!calendarId) {
      return { result: "skipped" };
    }
    const details = buildEventDetails(scheduled);
    if (!details) {
      return { result: "skipped" };
    }
    const eventId = await Calendar.createEventAsync(calendarId, details);
    await syncSecondaryCalendarEvent(scheduled, details);
    return { result: "synced", eventId };
  } catch (error) {
    console.warn("[calendarSync] event create failed:", error);
    return { result: "failed" };
  }
}

/**
 * Move an existing event after a reschedule. Returns false when the update
 * fails — most commonly because the athlete deleted the event from their
 * calendar app; that's their call, so we don't recreate it.
 */
export async function updateCalendarEventForScheduledWorkout(
  eventId: string,
  scheduled: ScheduledWorkoutRecord,
): Promise<boolean> {
  try {
    if ((await getCalendarSyncStatus()) !== "connected") {
      return false;
    }
    const details = buildEventDetails(scheduled);
    if (!details) {
      return false;
    }
    await Calendar.updateEventAsync(eventId, details);

    const secondaryMap = await getSecondaryEventMap();
    const secondaryEventId = secondaryMap[scheduled.id];
    if (secondaryEventId) {
      try {
        await Calendar.updateEventAsync(secondaryEventId, details);
      } catch (error) {
        console.warn("[calendarSync] secondary event update failed:", error);
      }
    }

    return true;
  } catch (error) {
    console.warn("[calendarSync] event update failed:", error);
    return false;
  }
}

/**
 * Remove the event for a cancelled schedule. "Event not found" (already
 * deleted from the calendar app) is swallowed — the end state is the same.
 */
export async function deleteCalendarEventForScheduledWorkout(
  eventId: string,
  scheduledWorkoutId?: string,
): Promise<void> {
  try {
    await Calendar.deleteEventAsync(eventId);
  } catch (error) {
    console.warn("[calendarSync] event delete failed:", error);
  }

  if (!scheduledWorkoutId) {
    return;
  }

  const secondaryMap = await getSecondaryEventMap();
  const secondaryEventId = secondaryMap[scheduledWorkoutId];
  if (!secondaryEventId) {
    return;
  }

  try {
    await Calendar.deleteEventAsync(secondaryEventId);
  } catch (error) {
    console.warn("[calendarSync] secondary event delete failed:", error);
  } finally {
    await removeSecondaryEventId(scheduledWorkoutId);
  }
}
