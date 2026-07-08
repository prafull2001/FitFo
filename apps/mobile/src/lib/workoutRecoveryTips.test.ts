import { describe, expect, it } from "vitest";

import {
  buildPostWorkoutRecoveryPlan,
  pickRecoveryNotificationTip,
  recoveryTipNotificationTitle,
} from "./workoutRecoveryTips";
import type { CompletedWorkoutRecord } from "../types";

describe("workoutRecoveryTips", () => {
  const legWorkout: CompletedWorkoutRecord = {
    id: "w1",
    user_id: "u1",
    title: "Leg Day",
    completed_at: new Date().toISOString(),
    exercises: [
      {
        id: "e1",
        name: "Back Squat",
        sets: [{ id: "s1", completed: true, loggedReps: "5", loggedWeight: "225" }],
      },
    ],
  };

  it("builds leg-focused recovery tips", () => {
    const plan = buildPostWorkoutRecoveryPlan(legWorkout, 3600);
    expect(plan.focusLabel.toLowerCase()).toContain("leg");
    expect(plan.tips.length).toBeGreaterThanOrEqual(3);
    expect(plan.tips.some((tip) => tip.category === "hydrate")).toBe(true);
    expect(plan.tips.some((tip) => tip.category === "nutrition")).toBe(true);
  });

  it("picks different notification slots", () => {
    const soon = pickRecoveryNotificationTip(legWorkout, 3600, "soon");
    const morning = pickRecoveryNotificationTip(legWorkout, 3600, "morning");
    expect(soon.title.length).toBeGreaterThan(0);
    expect(morning.title.length).toBeGreaterThan(0);
  });

  it("formats notification titles with workout name", () => {
    const tip = pickRecoveryNotificationTip(legWorkout, 1800, "soon");
    expect(recoveryTipNotificationTitle(tip, "Leg Day")).toContain("Leg Day");
  });

  it("handles push workouts", () => {
    const pushWorkout: CompletedWorkoutRecord = {
      ...legWorkout,
      title: "Push Day",
      exercises: [
        {
          id: "e1",
          name: "Bench Press",
          sets: [{ id: "s1", completed: true, loggedReps: "8", loggedWeight: "185" }],
        },
      ],
    };
    const plan = buildPostWorkoutRecoveryPlan(pushWorkout, 2700);
    expect(plan.focusLabel.toLowerCase()).toContain("push");
  });
});
