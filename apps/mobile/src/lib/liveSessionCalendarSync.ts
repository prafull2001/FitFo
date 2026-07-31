/**
 * Mirror upcoming coaching live calls / webinars onto the device calendar when
 * the athlete has already connected calendar sync (includes Google Calendar
 * accounts synced to the phone).
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Calendar from "expo-calendar";

import {
  ensureLiveSessionCalendarReady,
  isCalendarSyncSupported,
  resolveLiveSessionCalendarId,
  syncScheduledWorkoutToCalendar,
  type CalendarSyncEventResult,
} from "./calendarSyncService";

const LIVE_EVENT_MAP_KEY = "@fitfo/live-session-calendar-event-map";
const LIVE_EVENT_DURATION_MS = 60 * 60 * 1000;

export type LiveSessionCalendarInput = {
  id: string;
  title: string;
  scheduledStartAt: string;
  description?: string | null;
  location?: string;
};

type StoredLiveEvent = {
  eventId: string;
  scheduledStartAt: string;
};

async function readEventMap(): Promise<Record<string, StoredLiveEvent>> {
  try {
    const raw = await AsyncStorage.getItem(LIVE_EVENT_MAP_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, StoredLiveEvent>) : {};
  } catch {
    return {};
  }
}

async function writeEventMap(map: Record<string, StoredLiveEvent>): Promise<void> {
  try {
    await AsyncStorage.setItem(LIVE_EVENT_MAP_KEY, JSON.stringify(map));
  } catch (error) {
    console.warn("[liveSessionCalendarSync] failed to persist event map:", error);
  }
}

function parseStart(iso: string): Date | null {
  const start = new Date(iso);
  if (Number.isNaN(start.getTime())) return null;
  if (start.getTime() < Date.now() - 5 * 60 * 1000) return null;
  return start;
}

function buildWindow(
  start: Date,
  durationMs: number = LIVE_EVENT_DURATION_MS,
): { startDate: Date; endDate: Date } {
  return {
    startDate: start,
    endDate: new Date(start.getTime() + durationMs),
  };
}

async function getWritableCalendarId(): Promise<string | null> {
  return resolveLiveSessionCalendarId();
}

export async function syncLiveSessionToCalendar(
  session: LiveSessionCalendarInput,
): Promise<CalendarSyncEventResult> {
  if (!isCalendarSyncSupported()) {
    return { result: "skipped" };
  }

  const start = parseStart(session.scheduledStartAt);
  if (!start) {
    return { result: "skipped" };
  }

  const calendarId = await getWritableCalendarId();
  if (!calendarId) {
    return { result: "skipped" };
  }

  const window = buildWindow(start);
  const details = {
    title: session.title.trim() || "FitFo live call",
    notes: session.description?.trim() || "Join in the FitFo app when it's time.",
    startDate: window.startDate,
    endDate: window.endDate,
    location: session.location,
  };

  const map = await readEventMap();
  const existing = map[session.id];
  if (existing?.eventId && existing.scheduledStartAt === session.scheduledStartAt) {
    return { result: "synced", eventId: existing.eventId };
  }

  try {
    if (existing?.eventId) {
      await Calendar.updateEventAsync(existing.eventId, details);
      map[session.id] = {
        eventId: existing.eventId,
        scheduledStartAt: session.scheduledStartAt,
      };
      await writeEventMap(map);
      return { result: "synced", eventId: existing.eventId };
    }

    const eventId = await Calendar.createEventAsync(calendarId, details);
    map[session.id] = { eventId, scheduledStartAt: session.scheduledStartAt };
    await writeEventMap(map);
    return { result: "synced", eventId };
  } catch (error) {
    console.warn("[liveSessionCalendarSync] event sync failed:", error);
    return { result: "failed" };
  }
}

/** Auto-add all upcoming scheduled calls when calendar sync is connected. */
export async function syncUpcomingLiveSessionsToCalendar(
  sessions: LiveSessionCalendarInput[],
  options?: { requestPermission?: boolean },
): Promise<void> {
  const ready = await ensureLiveSessionCalendarReady({
    requestPermission: options?.requestPermission ?? false,
  });
  if (!ready.ready) {
    return;
  }
  for (const session of sessions) {
    await syncLiveSessionToCalendar(session);
  }
}

/** Map a coaching live session row into calendar sync input. */
export function liveSessionCalendarInputFromCoachingSession(session: {
  id: string;
  title?: string | null;
  description?: string | null;
  scheduled_start_at?: string | null;
  scheduledStartAt?: string | null;
}): LiveSessionCalendarInput | null {
  const scheduledStartAt =
    session.scheduled_start_at ?? session.scheduledStartAt ?? null;
  if (!scheduledStartAt) return null;
  return {
    id: session.id,
    title: session.title?.trim() || "FitFo live call",
    scheduledStartAt,
    description: session.description,
    location: "FitFo app",
  };
}

/** Re-export for tests — workout sync shares the same connected check. */
export { syncScheduledWorkoutToCalendar };


/**
 * Mirror a confirmed 1:1 coaching call onto the device calendar.
 *
 * Same connected-calendar rules as live sessions, but the window follows the
 * booked duration instead of a flat hour. Keyed by the scheduled-call id, so a
 * reschedule updates the existing event rather than stacking a duplicate.
 */
export async function syncScheduledCallToCalendar(call: {
  id: string;
  title?: string | null;
  note?: string | null;
  scheduledStartAt: string;
  durationMinutes?: number | null;
  coachName?: string | null;
}): Promise<CalendarSyncEventResult> {
  if (!isCalendarSyncSupported()) {
    return { result: "skipped" };
  }

  const start = parseStart(call.scheduledStartAt);
  if (!start) {
    return { result: "skipped" };
  }

  const calendarId = await getWritableCalendarId();
  if (!calendarId) {
    return { result: "skipped" };
  }

  const minutes = Math.max(5, Number(call.durationMinutes) || 30);
  const window = buildWindow(start, minutes * 60 * 1000);
  const coach = call.coachName?.trim();
  const details = {
    title: call.title?.trim() || (coach ? `Call with ${coach}` : "Coaching call"),
    notes: call.note?.trim() || "Your coach will call you in the FitFo app.",
    startDate: window.startDate,
    endDate: window.endDate,
    location: "FitFo app",
  };

  const mapKey = `call:${call.id}`;
  const map = await readEventMap();
  const existing = map[mapKey];
  if (existing?.eventId && existing.scheduledStartAt === call.scheduledStartAt) {
    return { result: "synced", eventId: existing.eventId };
  }

  try {
    if (existing?.eventId) {
      await Calendar.updateEventAsync(existing.eventId, details);
      map[mapKey] = {
        eventId: existing.eventId,
        scheduledStartAt: call.scheduledStartAt,
      };
      await writeEventMap(map);
      return { result: "synced", eventId: existing.eventId };
    }

    const eventId = await Calendar.createEventAsync(calendarId, details);
    map[mapKey] = { eventId, scheduledStartAt: call.scheduledStartAt };
    await writeEventMap(map);
    return { result: "synced", eventId };
  } catch (error) {
    console.warn("[liveSessionCalendarSync] scheduled call sync failed:", error);
    return { result: "failed" };
  }
}

/** Auto-add confirmed upcoming calls when calendar sync is already connected. */
export async function syncScheduledCallsToCalendar(
  calls: {
    id: string;
    title?: string | null;
    note?: string | null;
    scheduledStartAt: string;
    durationMinutes?: number | null;
    coachName?: string | null;
  }[],
): Promise<void> {
  if (calls.length === 0) return;
  const ready = await ensureLiveSessionCalendarReady({ requestPermission: false });
  if (!ready.ready) return;
  for (const call of calls) {
    await syncScheduledCallToCalendar(call);
  }
}
