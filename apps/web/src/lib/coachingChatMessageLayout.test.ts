import { describe, expect, it } from "vitest";

import {
  MESSAGE_GROUP_WINDOW_MS,
  replyPreviewText,
  shouldStartMessageGroup,
} from "./coachingChatMessageLayout";

describe("shouldStartMessageGroup", () => {
  it("starts a group for the first message", () => {
    expect(
      shouldStartMessageGroup(null, {
        id: "author-1",
        created_at: "2026-07-09T12:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("continues a group for the same author within the window", () => {
    expect(
      shouldStartMessageGroup(
        { id: "author-1", created_at: "2026-07-09T12:00:00.000Z" },
        { id: "author-1", created_at: "2026-07-09T12:03:00.000Z" },
      ),
    ).toBe(false);
  });

  it("starts a new group after the window elapses", () => {
    expect(
      shouldStartMessageGroup(
        { id: "author-1", created_at: "2026-07-09T12:00:00.000Z" },
        {
          id: "author-1",
          created_at: new Date(
            Date.parse("2026-07-09T12:00:00.000Z") + MESSAGE_GROUP_WINDOW_MS + 1,
          ).toISOString(),
        },
      ),
    ).toBe(true);
  });

  it("starts a new group when the author changes", () => {
    expect(
      shouldStartMessageGroup(
        { id: "author-1", created_at: "2026-07-09T12:00:00.000Z" },
        { id: "author-2", created_at: "2026-07-09T12:01:00.000Z" },
      ),
    ).toBe(true);
  });
});

describe("replyPreviewText", () => {
  it("trims and collapses whitespace", () => {
    expect(replyPreviewText("  hello   world  ")).toBe("hello world");
  });

  it("truncates long previews", () => {
    expect(replyPreviewText("a".repeat(200), 40)).toHaveLength(40);
    expect(replyPreviewText("a".repeat(200), 40).endsWith("…")).toBe(true);
  });
});
