/**
 * Types + seed fixture for the public /demo client app.
 *
 * The types mirror `GET /coaching/client/daily-dashboard`
 * (apps/api/app/services/coaching_daily_dashboard.py) so the demo renders the
 * real payload shape. Everything is optional/nullable because the demo must
 * degrade gracefully rather than throw on a partially-populated demo account.
 */

/** One prescribed exercise (mirrors `ProgramExercise` in coachingApi.ts). */
export type DemoExercise = {
  name: string;
  /** Free-text on purpose — coaches write "4", "3-4", "AMRAP". */
  sets?: string | null;
  reps?: string | null;
  notes?: string | null;
  poster_url?: string | null;
};

export type DemoWorkout = {
  day?: number | null;
  name: string;
  note?: string | null;
  exercises: DemoExercise[];
};

export type DemoTodayWorkout = {
  /** "ready" | "completed" | "rest" | "unavailable" — treated as an open set. */
  state: string;
  reason?: string | null;
  workout: DemoWorkout | null;
  week_number: number | null;
  day: number | null;
  session_id: string | null;
  phase?: string | null;
};

/** A macro/steps/water ring row from `build_daily_targets`. */
export type DemoTargetItem = {
  key: string;
  current: number;
  target: number;
  unit: string;
  /** 0..1, already clamped by the backend. */
  progress: number;
  on_track: boolean;
};

export type DemoDailyTargets = {
  available: boolean;
  items: DemoTargetItem[];
  reason?: string | null;
};

export type DemoNextAction = {
  key: string;
  label: string;
  subtitle?: string | null;
} | null;

export type DemoWeeklyProgress = {
  workouts?: {
    available: boolean;
    planned: number;
    completed: number;
    adherence_pct: number | null;
    week_number?: number | null;
  } | null;
  nutrition_adherence_pct?: number | null;
  avg_steps?: number | null;
  latest_weight_lbs?: number | null;
  weight_trend?: { direction: string; delta_lbs: number } | null;
  checkin?: {
    due: boolean;
    submitted: boolean;
    days_left?: number | null;
    label?: string | null;
  } | null;
} | null;

export type DemoHeader = {
  coach?: { display_name?: string | null; handle?: string | null; profile_photo_url?: string | null } | null;
  program_name?: string | null;
  current_week?: number | null;
  total_weeks?: number | null;
  phase?: string | null;
  primary_goal?: string | null;
  plan_delivery_status?: string | null;
} | null;

export type DemoDashboard = {
  linked: boolean;
  available: boolean;
  date?: string | null;
  header: DemoHeader;
  today_workout: DemoTodayWorkout | null;
  daily_targets: DemoDailyTargets;
  next_action: DemoNextAction;
  weekly_progress: DemoWeeklyProgress;
  /** Set by our route when the payload is the local fixture, not the backend. */
  source?: "live" | "fixture";
};

/**
 * Fallback payload used when no demo account is configured (or the API is
 * unreachable). Keeping /demo always-renderable matters more than showing an
 * error: this URL gets sent to prospects, so it must never be a broken page.
 */
export const DEMO_FIXTURE: DemoDashboard = {
  linked: true,
  available: true,
  date: null,
  header: {
    coach: { display_name: "Jacob & Nuno", handle: "jacob-and-nuno", profile_photo_url: null },
    program_name: "Hypertrophy block",
    current_week: 1,
    total_weeks: 8,
    phase: "Hypertrophy block",
    primary_goal: "Build lean muscle",
    plan_delivery_status: "delivered",
  },
  today_workout: {
    state: "ready",
    reason: null,
    week_number: 1,
    day: 1,
    session_id: null,
    phase: "Hypertrophy block",
    workout: {
      day: 1,
      name: "Legs & Posterior Chain",
      note: "Leave one rep in the tank on every working set.",
      exercises: [
        { name: "Barbell Back Squat", sets: "4", reps: "6", notes: "RPE 8 · rest 2:30" },
        { name: "Romanian Deadlift", sets: "3", reps: "8", notes: "RPE 7 · rest 2:00" },
        { name: "Walking Lunge", sets: "3", reps: "12 / leg", notes: "rest 1:30" },
        { name: "Leg Curl", sets: "3", reps: "12", notes: "RPE 8 · rest 1:15" },
        { name: "Standing Calf Raise", sets: "4", reps: "15", notes: "rest 1:00" },
      ],
    },
  },
  daily_targets: {
    available: true,
    reason: null,
    items: [
      { key: "calories", current: 1180, target: 2600, unit: "kcal", progress: 0.454, on_track: false },
      { key: "protein", current: 96, target: 190, unit: "g", progress: 0.505, on_track: false },
      { key: "steps", current: 5400, target: 8000, unit: "steps", progress: 0.675, on_track: true },
      { key: "water", current: 48, target: 100, unit: "oz", progress: 0.48, on_track: false },
    ],
  },
  next_action: {
    key: "daily_checkin",
    label: "Morning check-in is waiting",
    subtitle: "Weigh-in, sleep, recovery, mood — 20 seconds",
  },
  weekly_progress: {
    workouts: { available: true, planned: 5, completed: 0, adherence_pct: 0, week_number: 1 },
    nutrition_adherence_pct: 82,
    avg_steps: 7300,
    latest_weight_lbs: 178.4,
    weight_trend: { direction: "down", delta_lbs: -1.2 },
    checkin: { due: true, submitted: false, days_left: 2, label: "Weekly" },
  },
  source: "fixture",
};

/** Week strip labels: real program day names when present, else placeholders. */
export function weekDayLabels(dashboard: DemoDashboard): string[] {
  const planned = dashboard.weekly_progress?.workouts?.planned ?? 0;
  if (planned <= 0) return [];
  const todayName = dashboard.today_workout?.workout?.name;
  return Array.from({ length: planned }, (_, i) =>
    i === 0 && todayName ? todayName : `Day ${i + 1}`,
  );
}

/** "4 × 6" / "4 sets" / "6 reps" — omits the separator when a side is missing. */
export function formatSetsReps(exercise: DemoExercise): string | null {
  const sets = (exercise.sets ?? "").toString().trim();
  const reps = (exercise.reps ?? "").toString().trim();
  if (sets && reps) return `${sets} × ${reps}`;
  if (sets) return `${sets} sets`;
  if (reps) return `${reps} reps`;
  return null;
}

export function formatTargetLabel(item: DemoTargetItem): string {
  const labels: Record<string, string> = {
    calories: "Calories",
    protein: "Protein",
    steps: "Steps",
    water: "Water",
    cardio: "Cardio",
  };
  return labels[item.key] ?? item.key;
}
