import { describe, expect, it } from "vitest";

import { analyzeClientMessages, topicsForMessageText } from "./directMessageClientContext";
import type { CoachRoomChatMessage } from "./coachingApi";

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
});
