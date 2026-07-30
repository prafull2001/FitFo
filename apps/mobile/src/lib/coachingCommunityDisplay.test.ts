import { describe, expect, it } from "vitest";

import {
  formatCoachCopyLabel,
  formatCoachDisplayName,
  isDuoCoachingIdentity,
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

describe("isDuoCoachingIdentity", () => {
  it("treats a solo coach as one coach", () => {
    expect(
      isDuoCoachingIdentity({
        coachName: "Arjun Kulkarni",
        handle: "arjun",
      }),
    ).toBe(false);
  });

  it("detects Jacob & Nuno community as 2:1", () => {
    expect(
      isDuoCoachingIdentity({
        coachName: "Jacob",
        communityName: "Jacob & Nuno",
      }),
    ).toBe(true);
  });

  it("detects equal-duo from directCoachCount", () => {
    expect(
      isDuoCoachingIdentity({
        coachName: "Coach A",
        directCoachCount: 2,
      }),
    ).toBe(true);
  });

  it("detects duo from two avatar urls", () => {
    expect(
      isDuoCoachingIdentity({
        coachName: "Community",
        duoAvatarUrls: ["https://a.example/a.jpg", "https://a.example/b.jpg"],
      }),
    ).toBe(true);
  });
});
