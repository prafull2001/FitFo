import { describe, expect, it } from "vitest";

import { normalizeWorkoutTitle, titlesMatch } from "./liveHopInMatch";

describe("liveHopIn helpers", () => {
  it("normalizes workout titles for matching", () => {
    expect(normalizeWorkoutTitle("  Pull  ")).toBe("pull");
    expect(normalizeWorkoutTitle("Push Day")).toBe("push day");
    expect(titlesMatch("Pull", " pull ")).toBe(true);
  });
});
