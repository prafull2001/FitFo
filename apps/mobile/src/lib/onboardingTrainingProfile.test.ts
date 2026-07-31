import { describe, expect, it } from "vitest";

import {
  buildTrainingProfile,
  TRAINING_PROFILE_AXES,
  type OnboardingPersonalityAnswers,
} from "./onboardingTrainingProfile";

const structuredAnswers: OnboardingPersonalityAnswers = {
  energyWindow: "morning",
  friction: "schedule",
  motivation: "progress",
  setback: "drift",
  minimumCommitment: "decide",
};

describe("buildTrainingProfile", () => {
  it("turns the same answers into the same explainable profile", () => {
    const first = buildTrainingProfile({
      answers: structuredAnswers,
      daysPerWeek: 4,
      experienceLevel: "intermediate",
    });
    const second = buildTrainingProfile({
      answers: structuredAnswers,
      daysPerWeek: 4,
      experienceLevel: "intermediate",
    });

    expect(first).toEqual(second);
    expect(first.archetype).toBe("The Structured Striver");
  });

  it("keeps every displayed axis inside the chart range", () => {
    const profile = buildTrainingProfile({
      answers: {
        energyWindow: "evening",
        friction: "recovery",
        motivation: "competition",
        setback: "double",
        minimumCommitment: "full",
      },
      daysPerWeek: 7,
      experienceLevel: "advanced",
    });

    for (const axis of TRAINING_PROFILE_AXES) {
      expect(profile.scores[axis.key]).toBeGreaterThanOrEqual(35);
      expect(profile.scores[axis.key]).toBeLessThanOrEqual(92);
    }
  });
});
