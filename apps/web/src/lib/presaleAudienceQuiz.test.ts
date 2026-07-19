import { describe, expect, it } from "vitest";

import {
  buildLeadIcpProfile,
  formatPresaleAudienceQuizSummary,
} from "./presaleAudienceQuiz";

describe("formatPresaleAudienceQuizSummary", () => {
  it("joins labeled answers", () => {
    expect(
      formatPresaleAudienceQuizSummary({
        goal: "build_muscle",
        frequency: "3_4",
        experience: "beginner",
        age: "22_25",
      }),
    ).toBe("Build muscle · 3 to 4 days / week · Just starting · 22 to 25");
  });

  it("returns null when empty", () => {
    expect(formatPresaleAudienceQuizSummary(null)).toBeNull();
    expect(formatPresaleAudienceQuizSummary({})).toBeNull();
  });
});

describe("buildLeadIcpProfile", () => {
  it("aggregates modes across coachee quizzes", () => {
    const profile = buildLeadIcpProfile([
      {
        goal: "build_muscle",
        frequency: "3_4",
        experience: "beginner",
        age: "22_25",
      },
      {
        goal: "build_muscle",
        frequency: "5_plus",
        experience: "beginner",
        age: "18_21",
      },
      {
        goal: "lose_fat",
        frequency: "3_4",
        experience: "intermediate",
        age: "22_25",
      },
      null,
      {},
    ]);

    expect(profile.sampleSize).toBe(3);
    expect(profile.summary).toContain("Build muscle");
    expect(profile.breakdown.find((r) => r.id === "goal")?.top?.value).toBe(
      "build_muscle",
    );
    expect(profile.breakdown.find((r) => r.id === "goal")?.top?.pct).toBe(67);
    expect(profile.breakdown.find((r) => r.id === "experience")?.top?.value).toBe(
      "beginner",
    );
  });

  it("handles no quiz data", () => {
    const profile = buildLeadIcpProfile([null, undefined, {}]);
    expect(profile.sampleSize).toBe(0);
    expect(profile.summary).toBeNull();
  });
});
