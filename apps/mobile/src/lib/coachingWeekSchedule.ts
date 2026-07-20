import type { ScheduledWorkoutRecord } from "../types";
import type { CoachingWeekAssignment } from "../components/ScheduleCoachingWeekModal";

const WEEK_DAY_META_RE = /Week\s+(\d+)(?:\s*·\s*Day\s+(\d+))?/i;

/**
 * Build Mon=0…Sun=6 prefill assignments from Coaching calendar rows for a week.
 */
export function coachingAssignmentsFromScheduled(
  rows: readonly ScheduledWorkoutRecord[] | undefined,
  weekNumber: number,
): CoachingWeekAssignment[] {
  if (!rows?.length || weekNumber < 1) return [];
  const out: CoachingWeekAssignment[] = [];
  for (const row of rows) {
    if (row.status !== "scheduled") continue;
    if ((row.badge_label || "").trim() !== "Coaching") continue;
    const match = WEEK_DAY_META_RE.exec(row.meta_right || "");
    if (!match) continue;
    const week = Number(match[1]);
    if (week !== weekNumber) continue;
    const day = match[2] != null ? Number(match[2]) : NaN;
    if (!Number.isFinite(day) || day < 1) continue;
    const parts = String(row.scheduled_for || "").slice(0, 10).split("-");
    if (parts.length !== 3) continue;
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const d = Number(parts[2]);
    if (![y, m, d].every((n) => Number.isFinite(n))) continue;
    // Local noon avoids DST edge cases shifting the weekday.
    const date = new Date(y, m - 1, d, 12, 0, 0);
    const jsDay = date.getDay(); // Sun=0
    const weekday = (jsDay + 6) % 7; // Mon=0
    out.push({ day, weekday });
  }
  // Prefer first row if duplicates for same day.
  const byDay = new Map<number, number>();
  for (const row of out) {
    if (!byDay.has(row.day)) byDay.set(row.day, row.weekday);
  }
  return [...byDay.entries()]
    .map(([day, weekday]) => ({ day, weekday }))
    .sort((a, b) => a.day - b.day);
}
