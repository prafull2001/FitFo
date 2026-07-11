import { describe, expect, it } from "vitest";

import {
  activityMultiplier,
  analyzeClientMessages,
  buildDirectMessageProfileSummary,
  buildDmNutritionTargets,
  computeNutritionTargets,
  formatHeightInches,
  topicsForMessageText,
} from "./directMessageClientContext";
import type { ClientDeepDive, CoachRoomChatMessage, CohortClient } from "./coachingApi";

describe("directMessageClientContext", () => {
  it("detects program and nutrition topics in client text", () => {
    expect(topicsForMessageText("When will the program be ready?")).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "program" })]),
    );
    expect(topicsForMessageText("Where is the meal plan?")).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "nutrition" })]),
    );
  });

  it("summarizes recent client messages for the coach sidebar", () => {
    const messages: CoachRoomChatMessage[] = [
      {
        id: "1",
        content: "Hey man! When will the program be ready so I can get started? ;)",
        created_at: "2026-07-09T08:07:00Z",
        message_type: "text",
        attachments: [],
        author: { id: "client-1", name: "Hermann", is_coach: false },
      },
      {
        id: "2",
        content: "Where is the meal plan?",
        created_at: "2026-07-09T15:07:00Z",
        message_type: "text",
        attachments: [],
        author: { id: "client-1", name: "Hermann", is_coach: false },
      },
    ];

    const { topics, highlights } = analyzeClientMessages(messages, "coach-1");
    expect(topics.map((t) => t.id).sort()).toEqual(["nutrition", "program"]);
    expect(highlights).toHaveLength(2);
  });

  it("formats heights given in inches", () => {
    expect(formatHeightInches(70)).toBe(`5'10"`);
    expect(formatHeightInches(72)).toBe(`6'0"`);
    expect(formatHeightInches("70")).toBe(`5'10"`);
    expect(formatHeightInches(`5'10`)).toBe(`5'10`);
    expect(formatHeightInches(null)).toBeNull();
    expect(formatHeightInches(0)).toBeNull();
  });

  it("builds age/height/weight stats from intake body data", () => {
    const deep = {
      client: { id: "client-1" },
      intake: {
        extra: {
          body_data: { age: 24, height_inches: 70, weight_lbs: 181 },
        },
      },
    } as unknown as ClientDeepDive;

    const profile = buildDirectMessageProfileSummary(deep, null);
    expect(profile.age).toBe("24");
    expect(profile.height).toBe(`5'10"`);
    expect(profile.weight).toBe("181 lb");
  });

  it("falls back to mobile onboarding for stats and prefers today's weight", () => {
    const deep = {
      client: { id: "client-1" },
      mobile: {
        profile: {},
        onboarding: { age: 31, height_inches: 66, weight_lbs: 150 },
        body_weight: [],
        completed_workouts: [],
        lifts: [],
      },
    } as unknown as ClientDeepDive;
    const cohort = {
      id: "client-1",
      weight_today: { weight_lbs: 148.6, rolling_7day_lbs: null },
    } as unknown as CohortClient;

    const profile = buildDirectMessageProfileSummary(deep, cohort);
    expect(profile.age).toBe("31");
    expect(profile.height).toBe(`5'6"`);
    expect(profile.weight).toBe("149 lb");
  });

  it("returns null stats when nothing is known", () => {
    const profile = buildDirectMessageProfileSummary(null, null);
    expect(profile.age).toBeNull();
    expect(profile.height).toBeNull();
    expect(profile.weight).toBeNull();
  });

  describe("nutrition targets", () => {
    it("maps training frequency onto the activity multiplier (backend parity)", () => {
      expect(activityMultiplier(1)).toBe(1.3);
      expect(activityMultiplier(3)).toBe(1.375);
      expect(activityMultiplier(4)).toBe(1.45);
      expect(activityMultiplier(5)).toBe(1.55);
      expect(activityMultiplier(6)).toBe(1.65);
      expect(activityMultiplier(null)).toBe(1.375);
    });

    it("computes maintenance + macro split for a male client", () => {
      const t = computeNutritionTargets({
        weightLbs: 180,
        heightInches: 70,
        age: 30,
        sex: "male",
        daysPerWeek: 4,
      });
      expect(t).not.toBeNull();
      expect(t!.bmr).toBe(1783);
      expect(t!.activityMult).toBe(1.45);
      expect(t!.maintenance).toBe(2575);
      expect(t!.sexKnown).toBe(true);
      // 1 g/lb protein, 0.3 g/lb fat, rest carbs.
      expect(t!.protein).toBe(180);
      expect(t!.fat).toBe(54);
      expect(t!.carbs).toBe(342);
      expect(t!.proteinKcal).toBe(720);
      expect(t!.fatKcal).toBe(486);
      // Calories roughly reconcile to maintenance.
      expect(t!.proteinKcal + t!.fatKcal + t!.carbsKcal).toBeCloseTo(t!.maintenance, -2);
    });

    it("uses the female sex term (lower maintenance than male)", () => {
      const female = computeNutritionTargets({
        weightLbs: 180,
        heightInches: 70,
        age: 30,
        sex: "female",
        daysPerWeek: 4,
      });
      expect(female!.maintenance).toBe(2350);
      expect(female!.sexKnown).toBe(true);
    });

    it("falls back to the neutral midpoint when sex is unknown", () => {
      const t = computeNutritionTargets({
        weightLbs: 180,
        heightInches: 70,
        age: 30,
        sex: null,
        daysPerWeek: 4,
      });
      expect(t!.maintenance).toBe(2475);
      expect(t!.sexKnown).toBe(false);
    });

    it("returns null when weight, height, or age is missing", () => {
      expect(
        computeNutritionTargets({ weightLbs: null, heightInches: 70, age: 30, sex: "male", daysPerWeek: 4 }),
      ).toBeNull();
      expect(
        computeNutritionTargets({ weightLbs: 180, heightInches: null, age: 30, sex: "male", daysPerWeek: 4 }),
      ).toBeNull();
      expect(
        computeNutritionTargets({ weightLbs: 180, heightInches: 70, age: null, sex: "male", daysPerWeek: 4 }),
      ).toBeNull();
    });

    it("resolves inputs from the deep-dive payload and today's weight", () => {
      const deep = {
        client: { id: "client-1" },
        intake: { extra: { body_data: { age: 30, height_inches: 70 } } },
        mobile: {
          profile: {},
          onboarding: { sex: "male", days_per_week: 4, weight_lbs: 175 },
          body_weight: [],
          completed_workouts: [],
          lifts: [],
        },
      } as unknown as ClientDeepDive;
      const cohort = {
        id: "client-1",
        weight_today: { weight_lbs: 180, rolling_7day_lbs: null },
      } as unknown as CohortClient;

      const t = buildDmNutritionTargets(deep, cohort, "4 days / week");
      expect(t!.maintenance).toBe(2575);
      expect(t!.protein).toBe(180);
    });
  });
});
