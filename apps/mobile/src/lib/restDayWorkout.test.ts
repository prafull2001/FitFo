import { describe, expect, it } from "vitest";
import {
  isRealCompletedWorkout,
  isRestDayWorkout,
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
