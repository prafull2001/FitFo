import { describe, expect, it } from "vitest";

import { isV2MigrationNeeded } from "./v2Migration";
import type { UserProfile } from "../types";

const baseProfile: UserProfile = {
  id: "user-1",
  full_name: "Alex",
  username: "alexfit",
  phone: "+15551234567",
  email: null,
  apple_user_id: null,
  created_at: null,
  updated_at: null,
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
    birth_date: null,
    available_equipment: [],
    completed_at: "2025-01-01T00:00:00Z",
    created_at: null,
    updated_at: null,
  },
};

describe("isV2MigrationNeeded", () => {
  it("does not block returning users with username and completed onboarding", () => {
    expect(isV2MigrationNeeded(baseProfile)).toBe(false);
  });

  it("still requires migration when username is missing", () => {
    expect(
      isV2MigrationNeeded({
        ...baseProfile,
        username: null,
      }),
    ).toBe(true);
  });
});
