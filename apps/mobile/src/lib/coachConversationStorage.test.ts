import { describe, expect, it } from "vitest";

import {
  generateConversationTitle,
  makeLastMessagePreview,
  normalizeConversationTitle,
} from "./coachConversationStorage";
import type { CoachChatMessage } from "../types";

const userMsg = (content: string): CoachChatMessage => ({ role: "user", content });
const assistantMsg = (content: string): CoachChatMessage => ({ role: "assistant", content });

describe("generateConversationTitle", () => {
  it("uses workoutTitle for workout type", () => {
    const title = generateConversationTitle([], "Push Day", "workout");
    expect(title).toBe("Push Day");
  });

  it("falls back to first user message when workoutTitle is absent", () => {
    const title = generateConversationTitle([userMsg("How do I improve my bench?")], undefined, "workout");
    expect(title).toBe("How do I improve my bench?");
  });

  it("truncates long first user messages", () => {
    const long = "a".repeat(50);
    const title = generateConversationTitle([userMsg(long)], undefined, "general");
    expect(title).toHaveLength(42);
    expect(title.endsWith("…")).toBe(true);
  });

  it("falls back to date-based title when no messages exist", () => {
    const title = generateConversationTitle([], undefined, "general");
    expect(title).toMatch(/^Chat - /);
  });
});

describe("normalizeConversationTitle", () => {
  it("converts legacy chat titles to a regular hyphen", () => {
    expect(normalizeConversationTitle("Chat – Jun 18")).toBe("Chat - Jun 18");
    expect(normalizeConversationTitle("Chat — Jun 18")).toBe("Chat - Jun 18");
    expect(normalizeConversationTitle("Chat - Jun 18")).toBe("Chat - Jun 18");
  });
});

describe("makeLastMessagePreview", () => {
  it("returns the last non-feature-feedback message", () => {
    const msgs: CoachChatMessage[] = [
      userMsg("Hello"),
      assistantMsg("Hi there!"),
      { role: "assistant", content: "Rate us!", variant: "feature_feedback" },
    ];
    expect(makeLastMessagePreview(msgs)).toBe("Hi there!");
  });

  it("truncates long previews", () => {
    const long = "x".repeat(70);
    expect(makeLastMessagePreview([userMsg(long)])).toHaveLength(60);
  });

  it("returns empty string for no messages", () => {
    expect(makeLastMessagePreview([])).toBe("");
  });
});
