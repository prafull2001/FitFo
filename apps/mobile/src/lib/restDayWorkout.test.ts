import { describe, expect, it } from "vitest";
import {
  isRealCompletedWorkout,
  isRestDayWorkout,
  shouldShowLogRestDayButton,
} from "./restDayWorkout";
import { getStreakDays, getTotalWorkouts } from "./stats";

const base = {
  id: "1",
  user_id: "u",
  workout_id: null,
  job_id: null,
  source_url: null,
  description: null,
  summary: null,
  exercises: [],
  notes: null,
  calories: null,
  difficulty: null,
  average_rest_seconds: null,
  started_at: null,
  created_at: null,
  updated_at: null,
} as const;

describe("restDayWorkout", () => {
  it("detects rest day by type or tag", () => {
    expect(
      isRestDayWorkout({
        ...base,
        title: "Rest day",
        tags: ["rest_day"],
        workout_plan: {
          title: "Rest day",
          workout_type: "rest_day",
          equipment: [],
          blocks: [],
          notes: null,
        },
        completed_at: new Date().toISOString(),
      }),
    ).toBe(true);
  });

  it("counts rest day for streak but not totals", () => {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const workouts = [
      {
        ...base,
        id: "r",
        title: "Rest day",
        tags: ["rest_day"],
        workout_plan: {
          title: "Rest day",
          workout_type: "rest_day",
          equipment: [],
          blocks: [],
          notes: null,
        },
        completed_at: today.toISOString(),
      },
      {
        ...base,
        id: "w",
        title: "Push",
        tags: [],
        workout_plan: {
          title: "Push",
          workout_type: "strength",
          equipment: [],
          blocks: [],
          notes: null,
        },
        completed_at: yesterday.toISOString(),
      },
    ];
    expect(getStreakDays(workouts as never)).toBe(2);
    expect(getTotalWorkouts(workouts as never)).toBe(1);
    expect(isRealCompletedWorkout(workouts[0] as never)).toBe(false);
  });
});

describe("shouldShowLogRestDayButton", () => {
  const visibleArgs = {
    isViewingToday: true,
    streakDays: 3,
    hasCompletedToday: false,
    hasActiveWorkout: false,
  };

  it("shows when viewing today with an active streak and empty day", () => {
    expect(shouldShowLogRestDayButton(visibleArgs)).toBe(true);
  });

  it("hides when not viewing today", () => {
    expect(
      shouldShowLogRestDayButton({ ...visibleArgs, isViewingToday: false }),
    ).toBe(false);
  });

  it("hides when streak is zero", () => {
    expect(
      shouldShowLogRestDayButton({ ...visibleArgs, streakDays: 0 }),
    ).toBe(false);
  });

  it("hides when something is already completed today", () => {
    expect(
      shouldShowLogRestDayButton({ ...visibleArgs, hasCompletedToday: true }),
    ).toBe(false);
  });

  it("hides when a workout is in progress", () => {
    expect(
      shouldShowLogRestDayButton({ ...visibleArgs, hasActiveWorkout: true }),
    ).toBe(false);
  });
});
