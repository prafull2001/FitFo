import type { CompletedWorkoutRecord } from "../types";

const WORKOUT_TITLES = [
  "Push · Chest & Triceps",
  "Pull · Back & Biceps",
  "Legs · Squat Focus",
  "Upper · Hypertrophy",
  "Full Body · Athlete",
  "Core + Conditioning",
  "Shoulders & Arms",
  "Glutes & Hamstrings",
] as const;

function mockWorkout(
  id: string,
  completedAt: Date,
  title: string,
): CompletedWorkoutRecord {
  const iso = completedAt.toISOString();
  return {
    id,
    user_id: "mock-profile-user",
    workout_id: null,
    job_id: null,
    source_url: null,
    title,
    description: null,
    summary: null,
    exercises: [],
    workout_plan: null,
    notes: null,
    calories: null,
    difficulty: null,
    tags: [],
    average_rest_seconds: null,
    started_at: null,
    completed_at: iso,
    created_at: iso,
    updated_at: iso,
  };
}

function workoutAtDaysAgo(daysAgo: number, hour = 18, minute = 30): Date {
  const date = new Date();
  date.setHours(hour, minute, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return date;
}

function buildMockCompletedWorkouts(): CompletedWorkoutRecord[] {
  const workouts: CompletedWorkoutRecord[] = [];
  let id = 1;

  const push = (daysAgo: number, titleIndex = id) => {
    workouts.push(
      mockWorkout(
        `mock-profile-w-${id++}`,
        workoutAtDaysAgo(daysAgo, 17 + (id % 3), 15 + (id % 4) * 10),
        WORKOUT_TITLES[titleIndex % WORKOUT_TITLES.length],
      ),
    );
  };

  // Current streak: 12 consecutive days including today.
  for (let daysAgo = 0; daysAgo < 12; daysAgo += 1) {
    push(daysAgo);
  }

  // Historical best streak: 16 consecutive days ~7–8 weeks ago.
  for (let daysAgo = 52; daysAgo < 68; daysAgo += 1) {
    push(daysAgo);
  }

  // Extra activity for a fuller heatmap (double sessions on a few days).
  const scatteredDays = [13, 14, 21, 22, 28, 29, 35, 36, 42, 43, 72, 84, 91, 98];
  for (const daysAgo of scatteredDays) {
    push(daysAgo);
    if (daysAgo % 7 === 0) {
      push(daysAgo, 2);
    }
  }

  return workouts.sort(
    (a, b) =>
      new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime(),
  );
}

let cachedWorkouts: CompletedWorkoutRecord[] | null = null;

export function getMockCompletedWorkouts(): CompletedWorkoutRecord[] {
  if (!cachedWorkouts) {
    cachedWorkouts = buildMockCompletedWorkouts();
  }
  return cachedWorkouts;
}
