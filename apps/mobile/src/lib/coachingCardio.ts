import type { CoachingCardioLog, CoachingProgramCardioSession } from "../types";

export const CARDIO_DURATION_MIN = 5;
export const CARDIO_DURATION_MAX = 180;

export function clampCardioDurationMin(minutes: number): number {
  if (!Number.isFinite(minutes)) return 20;
  return Math.max(CARDIO_DURATION_MIN, Math.min(CARDIO_DURATION_MAX, Math.round(minutes)));
}

export function adjustCardioGoalMinutes(current: number, delta: number): number {
  return clampCardioDurationMin(current + delta);
}

export function weekdayLabel(weekday: number): string {
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][weekday] ?? `Day ${weekday}`;
}

/** Apply weekday picks with swap-on-conflict (same as lifting schedule modal). */
export function applyCardioWeekdayPick(
  picks: Record<string, number | null>,
  sessionId: string,
  weekday: number,
): Record<string, number | null> {
  const next = { ...picks };
  for (const key of Object.keys(next)) {
    if (next[key] === weekday && key !== sessionId) {
      next[key] = null;
    }
  }
  next[sessionId] = weekday;
  return next;
}

export function isCardioSessionLogged(
  session: CoachingProgramCardioSession,
  logs: CoachingCardioLog[] | null | undefined,
  weekNumber: number,
): boolean {
  if (!logs?.length) return false;
  return logs.some(
    (log) =>
      log.source_cardio_id === session.id &&
      (log.program_week == null || log.program_week === weekNumber),
  );
}

export function isCardioSessionLoggedOnDate(
  sessionId: string,
  logs: CoachingCardioLog[] | null | undefined,
  weekNumber: number,
  date: string,
): boolean {
  return (logs ?? []).some(
    (log) =>
      log.source_cardio_id === sessionId &&
      (log.program_week == null || log.program_week === weekNumber) &&
      String(log.date).slice(0, 10) === date,
  );
}

/** Sum every cardio log in a program week for flexible weekly targets. */
export function completedCardioMinutesForWeek(
  logs: CoachingCardioLog[] | null | undefined,
  weekNumber: number,
): number {
  return (logs ?? [])
    .filter((log) => Number(log.program_week) === weekNumber)
    .reduce((total, log) => total + Math.max(0, Number(log.duration_min) || 0), 0);
}

export function formatTimerClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
