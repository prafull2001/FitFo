import "server-only";

import { getAdminSupabase } from "./adminSupabase";

const ADMIN_STREAK_TAG = "admin_streak_restore";
const ADMIN_STREAK_TITLE = "Streak restore (admin)";
const ADMIN_STREAK_WORKOUT_PLAN = {
  title: ADMIN_STREAK_TITLE,
  workout_type: "admin_streak_restore",
  muscle_groups: [] as string[],
  equipment: [] as string[],
  blocks: [] as unknown[],
  notes: null as string | null,
};

export class AdminStreakError extends Error {
  code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.code = code;
  }
}

function resolveZone(tzName: string | null | undefined): string {
  const cleaned = (tzName ?? "").trim();
  return cleaned || "UTC";
}

function formatDateInTimeZone(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function localTodayIso(timeZone: string): string {
  return formatDateInTimeZone(new Date(), timeZone);
}

function parseIsoDate(iso: string): { y: number; m: number; d: number } {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m, d };
}

function addDaysIso(iso: string, delta: number): string {
  const { y, m, d } = parseIsoDate(iso);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function getTimeZoneOffsetMinutes(timeZone: string, date: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "shortOffset",
  }).formatToParts(date);
  const tzName = parts.find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const match = tzName.match(/GMT([+-]\d{1,2})(?::(\d{2}))?/);
  if (!match) {
    return 0;
  }
  const hours = Number(match[1]);
  const mins = Number(match[2] ?? 0);
  return hours * 60 + (hours < 0 ? -mins : mins);
}

function completedAtForLocalDay(dayIso: string, timeZone: string): string {
  const { y, m, d } = parseIsoDate(dayIso);
  const anchor = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const offsetMin = getTimeZoneOffsetMinutes(timeZone, anchor);
  const utcForLocalNoon = new Date(anchor.getTime() - offsetMin * 60_000);
  return utcForLocalNoon.toISOString();
}

function parseCompletedAt(value: unknown): Date | null {
  const raw = String(value ?? "").trim();
  if (!raw) {
    return null;
  }
  const normalized = raw.endsWith("Z") ? raw : raw;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function localDayFromCompletedAt(value: unknown, timeZone: string): string | null {
  const moment = parseCompletedAt(value);
  if (!moment) {
    return null;
  }
  return formatDateInTimeZone(moment, timeZone);
}

function workoutDaysFromRows(
  rows: { completed_at?: unknown }[],
  timeZone: string,
): Set<string> {
  const days = new Set<string>();
  for (const row of rows) {
    const localDay = localDayFromCompletedAt(row.completed_at, timeZone);
    if (localDay) {
      days.add(localDay);
    }
  }
  return days;
}

export function streakStats(
  workoutDays: Set<string>,
  today: string,
): { current_days: number; longest_days: number } {
  if (workoutDays.size === 0) {
    return { current_days: 0, longest_days: 0 };
  }

  const sortedDays = [...workoutDays].sort();
  let longest = 1;
  let run = 1;
  for (let index = 1; index < sortedDays.length; index += 1) {
    const prev = parseIsoDate(sortedDays[index - 1]!);
    const curr = parseIsoDate(sortedDays[index]!);
    const prevDate = new Date(Date.UTC(prev.y, prev.m - 1, prev.d));
    const currDate = new Date(Date.UTC(curr.y, curr.m - 1, curr.d));
    const diffDays = (currDate.getTime() - prevDate.getTime()) / 86_400_000;
    if (diffDays === 1) {
      run += 1;
    } else {
      longest = Math.max(longest, run);
      run = 1;
    }
  }
  longest = Math.max(longest, run);

  const yesterday = addDaysIso(today, -1);
  const lastDay = sortedDays[sortedDays.length - 1]!;
  let current = 0;
  if (lastDay >= yesterday) {
    let cursor = lastDay;
    while (workoutDays.has(cursor)) {
      current += 1;
      cursor = addDaysIso(cursor, -1);
    }
  }

  return { current_days: current, longest_days: longest };
}

export function daysToBackfillForTargetStreak(
  workoutDays: Set<string>,
  today: string,
  targetDays: number,
): string[] {
  if (targetDays <= 0) {
    return [];
  }

  const windowStart = addDaysIso(today, -(targetDays - 1));
  const missing: string[] = [];
  let day = windowStart;
  while (day <= today) {
    if (!workoutDays.has(day)) {
      missing.push(day);
    }
    day = addDaysIso(day, 1);
  }
  return missing;
}

async function loadProfileRow(userId: string) {
  const supa = getAdminSupabase();
  if (!supa) {
    throw new AdminStreakError("supabase_not_configured", "Supabase is not configured.");
  }
  const { data, error } = await supa
    .from("profiles")
    .select("id, username, full_name, timezone")
    .eq("id", userId)
    .limit(1)
    .maybeSingle();
  if (error) {
    throw new AdminStreakError("profile_load_failed", error.message);
  }
  if (!data) {
    throw new AdminStreakError("user_not_found", "User not found.");
  }
  return data;
}

const WORKOUT_PAGE_SIZE = 1000;
const WORKOUT_MAX_ROWS = 5000;

async function loadCompletedWorkoutRows(userId: string) {
  const supa = getAdminSupabase();
  if (!supa) {
    throw new AdminStreakError("supabase_not_configured", "Supabase is not configured.");
  }
  // Newest-first pages so restore/preview see recent days (oldest-first +
  // limit previously skipped current streaks for users with long history).
  const rows: { id?: string; completed_at?: unknown; title?: string; notes?: string; tags?: unknown }[] =
    [];
  let offset = 0;
  while (offset < WORKOUT_MAX_ROWS) {
    const end = Math.min(offset + WORKOUT_PAGE_SIZE, WORKOUT_MAX_ROWS) - 1;
    const { data, error } = await supa
      .from("completed_workouts")
      .select("id, completed_at, title, notes, tags")
      .eq("user_id", userId)
      .order("completed_at", { ascending: false })
      .range(offset, end);
    if (error) {
      throw new AdminStreakError("workout_load_failed", error.message);
    }
    const batch = data ?? [];
    if (batch.length === 0) {
      break;
    }
    rows.push(...batch);
    if (batch.length < WORKOUT_PAGE_SIZE) {
      break;
    }
    offset += WORKOUT_PAGE_SIZE;
  }
  return rows;
}

async function createAdminBackfillWorkout(
  userId: string,
  dayIso: string,
  timeZone: string,
  notes: string,
): Promise<string | null> {
  const supa = getAdminSupabase();
  if (!supa) {
    throw new AdminStreakError("supabase_not_configured", "Supabase is not configured.");
  }

  const completedAt = completedAtForLocalDay(dayIso, timeZone);
  const { data: existing } = await supa
    .from("completed_workouts")
    .select("id, completed_at")
    .eq("user_id", userId)
    .eq("started_at", completedAt)
    .limit(1)
    .maybeSingle();
  if (existing?.id) {
    if (!existing.completed_at) {
      await supa
        .from("completed_workouts")
        .update({ completed_at: completedAt })
        .eq("id", existing.id)
        .eq("user_id", userId);
    }
    return String(existing.id);
  }

  const { data, error } = await supa
    .from("completed_workouts")
    .insert({
      user_id: userId,
      title: ADMIN_STREAK_TITLE,
      description: "Backfilled by FitFo admin to restore a workout streak.",
      summary: "Admin streak restore",
      exercises: [],
      workout_plan: ADMIN_STREAK_WORKOUT_PLAN,
      notes,
      tags: [ADMIN_STREAK_TAG],
      started_at: completedAt,
      completed_at: completedAt,
    })
    .select("id")
    .single();

  if (error) {
    throw new AdminStreakError("workout_insert_failed", error.message);
  }
  return data?.id ? String(data.id) : null;
}

export async function getStreakOverview(userId: string) {
  const profile = await loadProfileRow(userId);
  const timeZone = resolveZone(profile.timezone);
  const rows = await loadCompletedWorkoutRows(userId);
  const workoutDays = workoutDaysFromRows(rows, timeZone);
  const today = localTodayIso(timeZone);
  const streak = streakStats(workoutDays, today);
  const suggestedTarget = Math.max(streak.longest_days, streak.current_days, 1);

  return {
    user_id: userId,
    timezone: timeZone,
    today_local: today,
    streak,
    workout_day_count: workoutDays.size,
    suggested_target_days: suggestedTarget,
    recent_workout_days: [...workoutDays].sort().slice(-14),
  };
}

export async function previewStreakRestore(userId: string, targetDays: number) {
  if (targetDays < 1 || targetDays > 365) {
    throw new AdminStreakError(
      "invalid_target_days",
      "target_days must be between 1 and 365.",
    );
  }

  const profile = await loadProfileRow(userId);
  const timeZone = resolveZone(profile.timezone);
  const rows = await loadCompletedWorkoutRows(userId);
  const workoutDays = workoutDaysFromRows(rows, timeZone);
  const today = localTodayIso(timeZone);
  const before = streakStats(workoutDays, today);
  const missingDays = daysToBackfillForTargetStreak(workoutDays, today, targetDays);
  const afterDays = new Set(workoutDays);
  for (const day of missingDays) {
    afterDays.add(day);
  }
  const computedAfter = streakStats(afterDays, today);

  return {
    user_id: userId,
    timezone: timeZone,
    target_days: targetDays,
    before,
    after: computedAfter,
    days_to_backfill: missingDays,
    backfill_count: missingDays.length,
  };
}

export async function restoreStreak(
  userId: string,
  targetDays: number,
  note?: string | null,
) {
  const preview = await previewStreakRestore(userId, targetDays);
  const missingIso = preview.days_to_backfill ?? [];
  if (missingIso.length === 0) {
    return {
      ...preview,
      restored: false,
      message: "No backfill needed — streak already meets that target.",
      created_workout_ids: [] as string[],
    };
  }

  const profile = await loadProfileRow(userId);
  const timeZone = resolveZone(profile.timezone);
  const adminNote = (note ?? "").trim();
  let notes = ADMIN_STREAK_TAG;
  if (adminNote) {
    notes = `${ADMIN_STREAK_TAG}: ${adminNote}`;
  }

  const createdIds: string[] = [];
  for (const dayIso of missingIso) {
    const workoutId = await createAdminBackfillWorkout(userId, dayIso, timeZone, notes);
    if (workoutId) {
      createdIds.push(workoutId);
    }
  }

  // Second pass covers gaps missed when the first preview used incomplete history.
  const followUp = await previewStreakRestore(userId, targetDays);
  for (const dayIso of followUp.days_to_backfill ?? []) {
    const workoutId = await createAdminBackfillWorkout(userId, dayIso, timeZone, notes);
    if (workoutId && !createdIds.includes(workoutId)) {
      createdIds.push(workoutId);
    }
  }

  const overview = await getStreakOverview(userId);
  const actualDays = overview.streak.current_days;
  return {
    user_id: userId,
    timezone: overview.timezone,
    target_days: targetDays,
    before: preview.before,
    after: overview.streak,
    days_to_backfill: preview.days_to_backfill ?? [],
    backfill_count: createdIds.length,
    restored: true,
    message: `Restored streak to ${actualDays} days (target ${targetDays}) by backfilling ${createdIds.length} day${createdIds.length === 1 ? "" : "s"}.`,
    created_workout_ids: createdIds,
  };
}

export function adminStreakErrorStatus(code: string): number {
  switch (code) {
    case "invalid_target_days":
      return 422;
    case "user_not_found":
      return 404;
    case "supabase_not_configured":
      return 503;
    default:
      return 400;
  }
}
