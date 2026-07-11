import { describe, expect, it } from "vitest";

import {
  analyzeClientMessages,
  buildDirectMessageProfileSummary,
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
});
