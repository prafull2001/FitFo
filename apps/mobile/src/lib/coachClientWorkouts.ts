/** Unified workout activity for the coach client profile. */

export type ClientWorkoutActivity = {
  id: string;
  source: "coaching" | "app";
  title: string;
  completedAt: string;
  durationMin?: number | null;
  setCount?: number;
  week?: number | null;
  day?: number | null;
};

type Row = Record<string, unknown>;

function rowVal(row: unknown, key: string): unknown {
  return row && typeof row === "object" ? (row as Row)[key] : undefined;
}

function rowStr(row: unknown, key: string): string {
  const v = rowVal(row, key);
  return v == null ? "" : String(v);
}

function rowNum(row: unknown, key: string): number | null {
  const v = rowVal(row, key);
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function parseCoachingSessionMeta(row: Row): {
  name?: string;
  week?: number;
  day?: number;
} {
  const day = rowNum(row, "day");
  const notes = rowStr(row, "notes").trim();
  if (notes.startsWith("{")) {
    try {
      const parsed = JSON.parse(notes) as Row;
      return {
        name: rowStr(parsed, "name") || undefined,
        week: rowNum(parsed, "week") ?? undefined,
        day: rowNum(parsed, "day") ?? day ?? undefined,
      };
    } catch {
      // Plain-text notes fallback below.
    }
  }
  if (notes) return { name: notes, day: day ?? undefined };
  return { day: day ?? undefined };
}

export function coachingSessionTitle(row: Row): string {
  const meta = parseCoachingSessionMeta(row);
  if (meta.name) return meta.name;
  if (meta.week != null && meta.day != null) return `Week ${meta.week} · Day ${meta.day}`;
  if (meta.day != null) return `Day ${meta.day}`;
  return "Program workout";
}

export function buildClientWorkoutActivity(input: {
  workouts?: Row[];
  workout_logs?: Row[];
  mobile?: { completed_workouts?: Row[] } | null;
  limit?: number;
}): ClientWorkoutActivity[] {
  const limit = input.limit ?? 12;
  const logsBySession = new Map<string, number>();
  for (const log of input.workout_logs ?? []) {
    const sid = rowStr(log, "session_id");
    if (!sid) continue;
    logsBySession.set(sid, (logsBySession.get(sid) ?? 0) + 1);
  }

  const items: ClientWorkoutActivity[] = [];

  for (const row of input.workouts ?? []) {
    const completedAt = rowStr(row, "completed_at");
    if (!completedAt) continue;
    const id = rowStr(row, "id") || `coaching-${completedAt}`;
    const meta = parseCoachingSessionMeta(row);
    items.push({
      id,
      source: "coaching",
      title: coachingSessionTitle(row),
      completedAt,
      durationMin: rowNum(row, "duration_min"),
      setCount: logsBySession.get(id) || undefined,
      week: meta.week ?? null,
      day: meta.day ?? null,
    });
  }

  for (const row of input.mobile?.completed_workouts ?? []) {
    const completedAt = rowStr(row, "completed_at") || rowStr(row, "created_at");
    if (!completedAt) continue;
    const exercises = rowVal(row, "exercises");
    let setCount = 0;
    if (Array.isArray(exercises)) {
      for (const ex of exercises) {
        const sets = rowVal(ex, "sets");
        if (Array.isArray(sets)) setCount += sets.length;
      }
    }
    items.push({
      id: rowStr(row, "id") || `app-${completedAt}`,
      source: "app",
      title: rowStr(row, "title") || "Workout",
      completedAt,
      setCount: setCount || undefined,
    });
  }

  items.sort(
    (a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime(),
  );
  return items.slice(0, limit);
}

export function workoutsThisWeekCount(items: ClientWorkoutActivity[]): number {
  const weekAgo = Date.now() - 7 * 86400000;
  return items.filter((item) => new Date(item.completedAt).getTime() >= weekAgo).length;
}
