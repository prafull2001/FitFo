import { describe, expect, it } from "vitest";

import {
  formatCoachCopyLabel,
  formatCoachDisplayName,
} from "./coachingCommunityDisplay";

describe("formatCoachDisplayName", () => {
  it("prefers the person name over brand so intake never shows another coach's brand", () => {
    expect(
      formatCoachDisplayName({
        coachName: "Gabe Oreki",
        brandName: "Jesse",
      }),
    ).toBe("Gabe Oreki");
  });

  it("falls back to brand when person name is missing", () => {
    expect(
      formatCoachDisplayName({
        coachName: null,
        brandName: "Gabe Oreki",
      }),
    ).toBe("Gabe Oreki");
  });
});

describe("formatCoachCopyLabel", () => {
  it("uses the coach first name for Send to / Anything else copy", () => {
    expect(
      formatCoachCopyLabel({
        coachName: "Gabe Oreki",
        brandName: "Jesse Wilson",
      }).label,
    ).toBe("Gabe");
  });
});
