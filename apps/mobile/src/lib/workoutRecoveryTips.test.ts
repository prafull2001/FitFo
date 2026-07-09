import { describe, expect, it } from "vitest";

import {
  buildPersonalizedRecoveryPlan,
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

  it("builds personalized recovery from profile and history", () => {
    const plan = buildPersonalizedRecoveryPlan({
      profile: {
        id: "u1",
        full_name: "Test",
        phone: null,
        email: null,
        apple_user_id: null,
        onboarding: {
          goals: ["build_muscle"],
          sex: "male",
          training_split: "ppl",
          custom_split_notes: null,
          days_per_week: 4,
          weight_lbs: 180,
          height_inches: 70,
          experience_level: "intermediate",
          age: 28,
          completed_at: null,
          created_at: null,
          updated_at: null,
        },
        created_at: null,
        updated_at: null,
      },
      completedWorkouts: [legWorkout],
      latestWorkout: legWorkout,
      latestDurationSec: 3600,
    });

    expect(plan.headline.length).toBeGreaterThan(0);
    expect(plan.tips.length).toBeGreaterThan(2);
    expect(plan.insights.some((insight) => insight.id === "profile-goals")).toBe(true);
  });
});
