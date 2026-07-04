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

export type ClientWorkoutSetRow = {
  exerciseName: string;
  setLabel: string;
  reps: string;
  weight: string;
  rpe: string;
  notes?: string;
  skipped?: boolean;
  edited?: boolean;
  editedDetail?: string;
};

export type ClientWorkoutDetail = {
  id: string;
  source: "coaching" | "app";
  title: string;
  completedAt: string;
  durationMin?: number | null;
  difficulty?: string | null;
  notes?: string | null;
  rating?: number | null;
  week?: number | null;
  day?: number | null;
  sets: ClientWorkoutSetRow[];
};

export type ClientWorkoutExerciseGroup = {
  name: string;
  sets: ClientWorkoutSetRow[];
  volumeLbs?: number;
};

export function parseLoggedWeightLbs(weight: string): number | null {
  const raw = weight.trim();
  if (!raw || raw === "—") return null;
  const match = raw.match(/^([\d.]+)\s*(lb|kg)?$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  const unit = (match[2] || "lb").toLowerCase();
  return unit === "kg" ? amount * 2.20462 : amount;
}

export function parseLoggedReps(reps: string): number | null {
  const raw = reps.trim();
  if (!raw || raw === "—" || raw === "Skipped") return null;
  const match = raw.match(/^([\d.]+)/);
  if (!match) return null;
  const amount = Number(match[1]);
  return Number.isFinite(amount) ? amount : null;
}

export function groupWorkoutSetsByExercise(
  sets: ClientWorkoutSetRow[],
): ClientWorkoutExerciseGroup[] {
  const order: string[] = [];
  const map = new Map<string, ClientWorkoutSetRow[]>();
  for (const set of sets) {
    if (!map.has(set.exerciseName)) {
      map.set(set.exerciseName, []);
      order.push(set.exerciseName);
    }
    map.get(set.exerciseName)!.push(set);
  }

  return order.map((name) => {
    const exerciseSets = map.get(name)!;
    let volume = 0;
    for (const set of exerciseSets) {
      const weight = parseLoggedWeightLbs(set.weight);
      const reps = parseLoggedReps(set.reps);
      if (weight != null && reps != null) volume += weight * reps;
    }
    return {
      name,
      sets: exerciseSets,
      volumeLbs: volume > 0 ? Math.round(volume) : undefined,
    };
  });
}

export type ClientWorkoutDetailInput = {
  workouts?: Row[];
  workout_logs?: Row[];
  mobile?: { completed_workouts?: Row[] } | null;
};

function appWorkoutDurationMin(row: Row): number | null {
  const started = rowStr(row, "started_at");
  const completed = rowStr(row, "completed_at");
  if (!started || !completed) return null;
  const ms = new Date(completed).getTime() - new Date(started).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return Math.max(1, Math.round(ms / 60000));
}

function coachingSessionNotesForDisplay(row: Row): string | null {
  const notes = rowStr(row, "notes").trim();
  if (!notes || notes.startsWith("{")) return null;
  return notes;
}

function formatAppWeight(set: Row): string {
  const raw = (rowStr(set, "loggedWeight") || rowStr(set, "logged_weight")).trim();
  if (!raw) return "—";
  const unit = (rowStr(set, "weightUnit") || rowStr(set, "weight_unit") || "lb").toLowerCase();
  return unit === "kg" ? `${raw} kg` : `${raw} lb`;
}

function formatAppReps(set: Row): string {
  const logged = (rowStr(set, "loggedReps") || rowStr(set, "logged_reps")).trim();
  if (logged) return logged;
  const target = rowNum(set, "targetReps") ?? rowNum(set, "target_reps");
  if (target != null && set.completed) return String(target);
  const duration = rowNum(set, "targetDurationSec") ?? rowNum(set, "target_duration_sec");
  if (duration != null && set.completed) return `${duration}s`;
  return set.skipped ? "Skipped" : "—";
}

function formatAppRpe(set: Row): string {
  const rir = (rowStr(set, "rir") || rowStr(set, "RIR")).trim();
  if (rir) return `${rir} RIR`;
  const rpe = (rowStr(set, "rpe") || rowStr(set, "RPE")).trim();
  return rpe || "—";
}

function buildCoachingSetRows(logs: Row[]): ClientWorkoutSetRow[] {
  return [...logs]
    .sort((a, b) => {
      const exerciseDiff = rowStr(a, "exercise_name").localeCompare(rowStr(b, "exercise_name"));
      if (exerciseDiff !== 0) return exerciseDiff;
      return (rowNum(a, "set_number") ?? 0) - (rowNum(b, "set_number") ?? 0);
    })
    .map((log) => {
      const editedAt = rowStr(log, "edited_at");
      const originalReps = rowNum(log, "original_reps");
      const originalWeight = rowNum(log, "original_weight_lbs");
      const editedDetail = editedAt
        ? [
            originalWeight != null ? `was ${originalWeight} lb` : null,
            originalReps != null ? `was ${originalReps} reps` : null,
          ]
            .filter(Boolean)
            .join(", ") || "edited by client"
        : undefined;
      return {
        exerciseName: rowStr(log, "exercise_name") || "Exercise",
        setLabel: rowStr(log, "set_number") || "—",
        reps: rowStr(log, "reps") || "—",
        weight: rowNum(log, "weight_lbs") != null ? `${rowStr(log, "weight_lbs")} lb` : "—",
        rpe: rowStr(log, "rpe") || "—",
        notes: rowStr(log, "notes") || undefined,
        edited: Boolean(editedAt),
        editedDetail,
      };
    });
}

function buildAppSetRows(workout: Row): ClientWorkoutSetRow[] {
  const rows: ClientWorkoutSetRow[] = [];
  const exercises = rowVal(workout, "exercises");
  if (!Array.isArray(exercises)) return rows;

  for (const exercise of exercises) {
    if (!exercise || typeof exercise !== "object") continue;
    const ex = exercise as Row;
    const exerciseName = rowStr(ex, "name") || "Exercise";
    const sets = rowVal(ex, "sets");
    if (!Array.isArray(sets)) continue;

    sets.forEach((set, index) => {
      if (!set || typeof set !== "object") return;
      const s = set as Row;
      const skipped = Boolean(s.skipped);
      const completed = Boolean(s.completed);
      const hasLog =
        Boolean((rowStr(s, "loggedWeight") || rowStr(s, "logged_weight")).trim()) ||
        Boolean((rowStr(s, "loggedReps") || rowStr(s, "logged_reps")).trim());
      if (!completed && !skipped && !hasLog) return;

      rows.push({
        exerciseName,
        setLabel: rowStr(s, "label") || String(index + 1),
        reps: formatAppReps(s),
        weight: formatAppWeight(s),
        rpe: formatAppRpe(s),
        notes: rowStr(s, "notes") || undefined,
        skipped,
      });
    });
  }

  return rows;
}

export function resolveClientWorkoutDetail(
  input: ClientWorkoutDetailInput,
  workoutId: string,
): ClientWorkoutDetail | null {
  const session = (input.workouts ?? []).find((row) => rowStr(row, "id") === workoutId);
  if (session && rowStr(session, "completed_at")) {
    const logs = (input.workout_logs ?? []).filter(
      (log) => rowStr(log, "session_id") === workoutId,
    );
    const meta = parseCoachingSessionMeta(session);
    return {
      id: workoutId,
      source: "coaching",
      title: coachingSessionTitle(session),
      completedAt: rowStr(session, "completed_at"),
      durationMin: rowNum(session, "duration_min"),
      notes: coachingSessionNotesForDisplay(session),
      rating: rowNum(session, "rating"),
      week: meta.week ?? null,
      day: meta.day ?? null,
      sets: buildCoachingSetRows(logs),
    };
  }

  const appWorkout = (input.mobile?.completed_workouts ?? []).find(
    (row) => rowStr(row, "id") === workoutId,
  );
  if (appWorkout) {
    return {
      id: workoutId,
      source: "app",
      title: rowStr(appWorkout, "title") || "Workout",
      completedAt: rowStr(appWorkout, "completed_at") || rowStr(appWorkout, "created_at"),
      durationMin: appWorkoutDurationMin(appWorkout),
      difficulty: rowStr(appWorkout, "difficulty") || null,
      notes: rowStr(appWorkout, "notes") || null,
      sets: buildAppSetRows(appWorkout),
    };
  }

  return null;
}
