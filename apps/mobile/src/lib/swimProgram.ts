/**
 * Swim vertical type guards and formatting — the mobile mirror of
 * `app/services/swim_program.py`. See docs/swim-vertical.md.
 *
 * Everything here defaults to LIFT when the discriminator is missing or
 * unrecognised, so a lift client can never fall into a swim code path. Pure
 * (no react-native imports) so vitest can run it in node.
 */
import type {
  CoachingProgram,
  CoachingProgramWeek,
  CoachingProgramWorkout,
  SwimBlock,
  SwimSession,
} from "../types";

export const SPORT_SWIM = "swim";
export const SPORT_LIFT = "lift";

export type Sport = "lift" | "swim";

/** Normalise any `sport` value. Anything that isn't exactly swim is lift. */
export function normalizeSport(value: unknown): Sport {
  return String(value ?? "").trim().toLowerCase() === SPORT_SWIM
    ? SPORT_SWIM
    : SPORT_LIFT;
}

/** True only for coaches explicitly selling the swim vertical. */
export function isSwimCoach(
  coach: { sport?: string | null } | null | undefined,
): boolean {
  return normalizeSport(coach?.sport) === SPORT_SWIM;
}

/** True only for programs explicitly marked swim. Missing `sport` is lift. */
export function isSwimProgram(
  program:
    | (Pick<CoachingProgram, "sport"> & { metadata?: Record<string, unknown> | null })
    | null
    | undefined,
): boolean {
  if (!program) return false;
  if (normalizeSport(program.sport) === SPORT_SWIM) return true;
  const meta = program.metadata;
  if (meta && typeof meta === "object") {
    return normalizeSport((meta as { sport?: unknown }).sport) === SPORT_SWIM;
  }
  return false;
}

export function isSwimWorkout(
  workout: CoachingProgramWorkout | null | undefined,
): boolean {
  if (!workout) return false;
  if (String(workout.kind ?? "").toLowerCase() === SPORT_SWIM) return true;
  return Boolean(workout.swim && typeof workout.swim === "object");
}

export function swimPayload(
  workout: CoachingProgramWorkout | null | undefined,
): SwimSession | null {
  if (!isSwimWorkout(workout)) return null;
  const payload = workout?.swim;
  return payload && Array.isArray(payload.blocks) ? payload : null;
}

/** Swim sessions in a week, in day order. Empty for lift weeks. */
export function swimSessionsForWeek(
  week: CoachingProgramWeek | null | undefined,
): CoachingProgramWorkout[] {
  return (week?.workouts ?? []).filter(isSwimWorkout);
}

/**
 * Which swim session to open when the member taps into the plan. Prefers the
 * session whose `day` matches the target, else the first session in the week.
 * Returns null when the week has no swim sessions.
 */
export function resolveSwimSessionToStart({
  program,
  weekNumber,
  day,
}: {
  program: CoachingProgram | null | undefined;
  weekNumber: number;
  day?: number | null;
}): { workout: CoachingProgramWorkout; weekNumber: number } | null {
  const weeks = program?.weeks ?? [];
  if (!weeks.length || !isSwimProgram(program)) return null;
  const index = Math.max(0, Math.min(weeks.length, weekNumber) - 1);
  const sessions = swimSessionsForWeek(weeks[index]);
  if (!sessions.length) return null;
  const byDay =
    day != null ? sessions.find((s, i) => (s.day ?? i + 1) === day) : null;
  return { workout: byDay ?? sessions[0], weekNumber: index + 1 };
}

function startOfLocalDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function addDays(value: Date, days: number): Date {
  const next = new Date(value);
  next.setDate(next.getDate() + days);
  return next;
}

/** Mon–Fri packing used when swim sessions have no weekday metadata. */
function nextWeekdayTrainingDates(anchor: Date, count: number): Date[] {
  const dates: Date[] = [];
  let cursor = startOfLocalDay(anchor);
  while (dates.length < count) {
    const day = cursor.getDay(); // 0=Sun … 6=Sat
    if (day >= 1 && day <= 5) {
      dates.push(new Date(cursor));
    }
    cursor = addDays(cursor, 1);
    if ((cursor.getTime() - anchor.getTime()) / 86400000 > count * 4) {
      break;
    }
  }
  while (dates.length < count) {
    dates.push(addDays(startOfLocalDay(anchor), dates.length));
  }
  return dates.slice(0, count);
}

function programWeekAnchor(
  program: CoachingProgram,
  weekNumber: number,
  today: Date,
): Date {
  const startRaw = program.start_date;
  if (startRaw) {
    const parsed = new Date(`${String(startRaw).slice(0, 10)}T12:00:00`);
    if (!Number.isNaN(parsed.getTime())) {
      return addDays(startOfLocalDay(parsed), 7 * Math.max(0, weekNumber - 1));
    }
  }
  if (weekNumber > 1) {
    return addDays(startOfLocalDay(today), 7 * (weekNumber - 1));
  }
  return startOfLocalDay(today);
}

/**
 * Swim session scheduled for a calendar day. Prefers explicit weekday, else the
 * same Mon–Fri packing the backend calendar sync uses.
 */
export function resolveSwimSessionForDate({
  program,
  weekNumber,
  onDate = new Date(),
}: {
  program: CoachingProgram | null | undefined;
  weekNumber: number;
  onDate?: Date;
}): { workout: CoachingProgramWorkout; weekNumber: number } | null {
  const weeks = program?.weeks ?? [];
  if (!weeks.length || !isSwimProgram(program)) return null;
  const index = Math.max(0, Math.min(weeks.length, weekNumber) - 1);
  const sessions = swimSessionsForWeek(weeks[index]);
  if (!sessions.length) return null;

  const today = startOfLocalDay(onDate);
  const todayWeekday = (today.getDay() + 6) % 7; // Mon=0
  const byWeekday = sessions.find((session) => {
    const wd = session.weekday;
    return typeof wd === "number" && wd === todayWeekday;
  });
  if (byWeekday) {
    return { workout: byWeekday, weekNumber: index + 1 };
  }

  const hasWeekdayMeta = sessions.some((session) => typeof session.weekday === "number");
  if (hasWeekdayMeta) {
    return null;
  }

  const anchor = programWeekAnchor(program, index + 1, today);
  const dates = nextWeekdayTrainingDates(anchor, sessions.length);
  const matchIndex = dates.findIndex(
    (date) => startOfLocalDay(date).getTime() === today.getTime(),
  );
  if (matchIndex < 0) return null;
  return { workout: sessions[matchIndex], weekNumber: index + 1 };
}

// ── Display helpers ───────────────────────────────────────────────────────

export function swimDistanceLabel(
  distance: number | null | undefined,
  unit: string | null | undefined,
): string {
  if (distance == null || !Number.isFinite(distance) || distance <= 0) return "";
  return `${Math.round(distance).toLocaleString()} ${unit === "m" ? "m" : "yd"}`;
}

/** "2,200 yd · 60 min · RPE 6" for a session card. */
export function swimSessionSubtitle(
  workout: CoachingProgramWorkout | null | undefined,
): string {
  const swim = swimPayload(workout);
  if (!swim) return "";
  const parts: string[] = [];
  const distance = swimDistanceLabel(swim.total_distance, swim.unit);
  if (distance) parts.push(distance);
  if (swim.estimated_minutes) parts.push(`${swim.estimated_minutes} min`);
  if (swim.target_rpe != null) parts.push(`RPE ${swim.target_rpe}`);
  return parts.join(" · ");
}

export function swimBlockHeading(block: SwimBlock): string {
  const label = block.label?.trim();
  if (label) return label.toUpperCase();
  return String(block.kind ?? "set").replace(/_/g, " ").toUpperCase();
}

/** TrainingPeaks-style plain text for one session — used by copy/share. */
export function swimSessionPlainText(
  workout: CoachingProgramWorkout | null | undefined,
): string {
  const swim = swimPayload(workout);
  if (!swim) return "";
  const lines: string[] = [];
  for (const block of swim.blocks) {
    lines.push(swimBlockHeading(block));
    lines.push(`  ${block.text}`);
    if (block.rationale) lines.push(`  — ${block.rationale}`);
    lines.push("");
  }
  const total = swimDistanceLabel(swim.total_distance, swim.unit);
  if (total) lines.push(`TOTAL: ${total}`);
  return lines.join("\n").trim();
}

/** Total prescribed distance across a week's swim sessions. */
export function swimWeekVolume(
  week: CoachingProgramWeek | null | undefined,
): number {
  return swimSessionsForWeek(week).reduce((sum, workout) => {
    const swim = swimPayload(workout);
    return sum + (swim?.total_distance ?? 0);
  }, 0);
}

/** Unit for a program's swim sessions, defaulting to yards. */
export function swimProgramUnit(
  program: CoachingProgram | null | undefined,
): "yd" | "m" {
  for (const week of program?.weeks ?? []) {
    for (const workout of swimSessionsForWeek(week)) {
      const swim = swimPayload(workout);
      if (swim?.unit) return swim.unit === "m" ? "m" : "yd";
    }
  }
  return "yd";
}
