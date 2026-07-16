import { describe, expect, it } from "vitest";

import { mergeProfilePreservingIdentity } from "./profileMerge";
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
    birth_date: "1997-06-15",
    available_equipment: ["bodyweight"],
    completed_at: "2026-01-01T00:00:00Z",
    created_at: null,
    updated_at: null,
  },
};

describe("mergeProfilePreservingIdentity", () => {
  it("preserves username and birth_date when the API omits them", () => {
    const merged = mergeProfilePreservingIdentity(baseProfile, {
      ...baseProfile,
      username: null,
      onboarding: baseProfile.onboarding
        ? {
            ...baseProfile.onboarding,
            birth_date: undefined,
            weight_lbs: 175,
          }
        : null,
    });

    expect(merged.username).toBe("alexfit");
    expect(merged.onboarding?.birth_date).toBe("1997-06-15");
    expect(merged.onboarding?.weight_lbs).toBe(175);
  });

  it("keeps the previous profile when reconnect returns an empty payload", () => {
    expect(mergeProfilePreservingIdentity(baseProfile, null)).toBe(baseProfile);
    expect(mergeProfilePreservingIdentity(baseProfile, undefined)).toBe(baseProfile);
  });
});
