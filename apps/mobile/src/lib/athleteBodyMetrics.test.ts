import { describe, expect, it } from "vitest";

import {
  augmentWeightEntriesWithProfile,
  resolveAthleteBodyMetrics,
  resolveAthleteWeightLbs,
} from "./athleteBodyMetrics";
import type { BodyWeightEntryRecord, UserProfile } from "../types";

const profile: UserProfile = {
  id: "user-1",
  full_name: "Test User",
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
    completed_at: "2026-01-01T00:00:00.000Z",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  },
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

describe("athleteBodyMetrics", () => {
  it("prefers logged weight over profile weight", () => {
    const entries: BodyWeightEntryRecord[] = [
      {
        id: "w1",
        user_id: "user-1",
        weight_lbs: 175,
        source: "manual",
        recorded_at: "2026-02-01T00:00:00.000Z",
        created_at: null,
        updated_at: null,
      },
    ];
    expect(resolveAthleteWeightLbs(profile, entries)).toEqual({
      weightLbs: 175,
      source: "logged",
    });
  });

  it("falls back to profile weight when nothing is logged", () => {
    expect(resolveAthleteWeightLbs(profile, [])).toEqual({
      weightLbs: 180,
      source: "profile",
    });
  });

  it("computes BMI from profile details", () => {
    const metrics = resolveAthleteBodyMetrics(profile, []);
    expect(metrics.heightInches).toBe(70);
    expect(metrics.weightLbs).toBe(180);
    expect(metrics.bmi).toBeCloseTo(25.8, 1);
  });

  it("adds a synthetic onboarding weight point for charts", () => {
    const augmented = augmentWeightEntriesWithProfile([], profile);
    expect(augmented).toHaveLength(1);
    expect(augmented[0]?.weight_lbs).toBe(180);
    expect(augmented[0]?.source).toBe("onboarding");
  });
});
