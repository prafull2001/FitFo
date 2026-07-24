/**
 * Mirror upcoming coaching live calls / webinars onto the device calendar when
 * the athlete has already connected calendar sync (includes Google Calendar
 * accounts synced to the phone).
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Calendar from "expo-calendar";

import {
  getCalendarSyncStatus,
  getSelectedCalendarId,
  isCalendarSyncSupported,
  listWritableCalendars,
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

function buildWindow(start: Date): { startDate: Date; endDate: Date } {
  return {
    startDate: start,
    endDate: new Date(start.getTime() + LIVE_EVENT_DURATION_MS),
  };
}

async function getWritableCalendarId(): Promise<string | null> {
  const stored = await getSelectedCalendarId();
  if (stored) return stored;
  const writable = await listWritableCalendars();
  return writable[0]?.id ?? null;
}

export async function syncLiveSessionToCalendar(
  session: LiveSessionCalendarInput,
): Promise<CalendarSyncEventResult> {
  if (!isCalendarSyncSupported()) {
    return { result: "skipped" };
  }
  if ((await getCalendarSyncStatus()) !== "connected") {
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
): Promise<void> {
  if ((await getCalendarSyncStatus()) !== "connected") {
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
