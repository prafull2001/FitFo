import { describe, expect, it } from "vitest";

import {
  buildCoachQuickPromptPool,
  buildCoachQuickPrompts,
  pickCoachQuickPrompts,
} from "./coachQuickPrompts";
import { hasPendingSetOnFocusExercise } from "./coachSetRecommendationIntent";
import type { WorkoutContext } from "./chat";

describe("buildCoachQuickPromptPool", () => {
  it("prioritizes progression prompts when another set remains", () => {
    const workout = {
      current_exercise_index: 1,
      current_exercise_name: "Bench Press",
      current_set_number: 3,
      last_2_completed_sets_summary: "Bench set 1: 135 lb · 10 reps; Bench set 2: 185 lb · 8 reps",
      completed_set_count: 2,
      exercises: [{ name: "Bench Press", sets: 3, sets_completed: 2 }],
      has_pending_set_on_focus_exercise: true,
      workout_complete: false,
    } satisfies WorkoutContext;

    expect(hasPendingSetOnFocusExercise(workout)).toBe(true);
    const pool = buildCoachQuickPromptPool(workout);

    expect(pool.length).toBeGreaterThanOrEqual(6);
    expect(pool[0]?.label).toBe("Next weight");
    expect(pool.some((prompt) => prompt.label === "Rest time")).toBe(true);
  });

  it("switches to next-lift prompts after the final set on an exercise", () => {
    const pool = buildCoachQuickPromptPool({
      current_exercise_index: 2,
      current_exercise_name: "Incline Press",
      current_set_number: 1,
      last_completed_set_summary: "Bench Press set 3: 205 lb · 6 reps",
      completed_set_count: 3,
      exercises: [
        { name: "Bench Press", sets: 3, sets_completed: 3 },
        { name: "Incline Press", sets: 3, sets_completed: 0 },
      ],
      has_pending_set_on_focus_exercise: true,
      workout_complete: false,
    } satisfies WorkoutContext);

    expect(pool[0]?.label).toBe("Start next lift");
    expect(pool[0]?.message).toContain("Incline Press set 1");
    expect(pool.some((prompt) => prompt.label === "Next weight")).toBe(false);
    expect(pool.some((prompt) => prompt.label === "Effort level")).toBe(true);
  });

  it("uses warm-up prompts before any sets are logged", () => {
    const pool = buildCoachQuickPromptPool({
      current_exercise_index: 1,
      current_exercise_name: "RDL",
      current_set_number: 1,
      completed_set_count: 0,
      exercises: [{ name: "RDL", sets: 3, sets_completed: 0 }],
      has_pending_set_on_focus_exercise: true,
      workout_complete: false,
    } satisfies WorkoutContext);

    expect(pool[0]?.label).toBe("Start weight");
    expect(pool.some((prompt) => prompt.label === "Warm up")).toBe(true);
    expect(pool.some((prompt) => prompt.label === "Substitute")).toBe(true);
    expect(pool.some((prompt) => prompt.message.includes("RDL set 1"))).toBe(true);
  });

  it("falls back when workout context is missing", () => {
    const pool = buildCoachQuickPromptPool(null);
    expect(pool.length).toBeGreaterThanOrEqual(6);
    expect(pool.some((prompt) => prompt.label === "Next weight")).toBe(false);
    expect(pool.some((prompt) => prompt.label === "Session pacing")).toBe(true);
  });
});

describe("pickCoachQuickPrompts", () => {
  const workout = {
    current_exercise_index: 1,
    current_exercise_name: "RDL",
    current_set_number: 1,
    completed_set_count: 0,
    exercises: [{ name: "RDL", sets: 3, sets_completed: 0 }],
    has_pending_set_on_focus_exercise: true,
    workout_complete: false,
  } satisfies WorkoutContext;

  it("returns the first batch by default", () => {
    const prompts = pickCoachQuickPrompts(workout);
    expect(prompts).toHaveLength(3);
    expect(prompts[0]?.label).toBe("Start weight");
  });

  it("rotates to fresh suggestions after each tap", () => {
    const first = pickCoachQuickPrompts(workout, { rotation: 0 });
    const second = pickCoachQuickPrompts(workout, {
      rotation: 1,
      excludeLabels: [first[0]?.label ?? ""],
    });

    expect(second).toHaveLength(3);
    expect(second.some((prompt) => prompt.label === first[0]?.label)).toBe(false);
    expect(second.some((prompt) => prompt.label === "Rep target")).toBe(true);
  });

  it("keeps buildCoachQuickPrompts compatible", () => {
    expect(buildCoachQuickPrompts(workout)).toHaveLength(3);
  });
});
