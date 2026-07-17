import { describe, expect, it } from "vitest";

import { prepareChatContent, stripObjectReplacementChars } from "./chatContent";

describe("chatContent", () => {
  it("strips object replacement characters", () => {
    expect(stripObjectReplacementChars("hello \uFFFC world")).toBe("hello  world");
    expect(prepareChatContent("  yall it did take a while \uFFFC  ")).toBe(
      "yall it did take a while",
    );
  });

  it("keeps real emoji", () => {
    expect(prepareChatContent("great 🔥 session")).toBe("great 🔥 session");
  });
});
