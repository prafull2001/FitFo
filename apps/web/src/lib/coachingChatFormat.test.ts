import { describe, expect, it } from "vitest";

import { chatMessageListPreview } from "./coachingChatFormat";

describe("chatMessageListPreview", () => {
  it("prefers caption text when present", () => {
    expect(
      chatMessageListPreview({
        content: "Its hard to see on camera",
        message_type: "image",
        attachments: [{ url: "https://example.com/a.jpg", content_type: "image/jpeg" }],
      }),
    ).toBe("Its hard to see on camera");
  });

  it("falls back to Sent a photo for image-only messages", () => {
    expect(
      chatMessageListPreview({
        content: "  ",
        message_type: "image",
        attachments: [{ url: "https://example.com/a.jpg", content_type: "image/jpeg" }],
      }),
    ).toBe("Sent a photo");
  });
});
