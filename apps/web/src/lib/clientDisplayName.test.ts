import { describe, expect, it } from "vitest";

import {
  formatPhoneLabel,
  isGenericClientName,
  isPhoneLikeLabel,
  normalizeClientDisplayName,
} from "./clientDisplayName";

describe("isPhoneLikeLabel", () => {
  it("detects raw digit phones", () => {
    expect(isPhoneLikeLabel("9568737064")).toBe(true);
    expect(isPhoneLikeLabel("(956) 873-7064")).toBe(true);
    expect(isPhoneLikeLabel("+1 956 873 7064")).toBe(true);
  });

  it("allows real names", () => {
    expect(isPhoneLikeLabel("Kevin Rivas")).toBe(false);
    expect(isPhoneLikeLabel("Fitfo User")).toBe(false);
    expect(isPhoneLikeLabel("do")).toBe(false);
  });
});

describe("isGenericClientName", () => {
  it("flags oauth placeholders", () => {
    expect(isGenericClientName("Fitfo User")).toBe(true);
    expect(isGenericClientName("Apple User")).toBe(true);
    expect(isGenericClientName("FitFo client")).toBe(true);
  });

  it("allows real names", () => {
    expect(isGenericClientName("Kevin Rivas")).toBe(false);
    expect(isGenericClientName("huddie")).toBe(false);
  });
});

describe("normalizeClientDisplayName", () => {
  it("skips phone-as-name and falls back", () => {
    expect(
      normalizeClientDisplayName({
        name: "9568737064",
        email: "kevin@example.com",
      }),
    ).toBe("kevin");
  });

  it("prefers a real preferred name", () => {
    expect(
      normalizeClientDisplayName({
        preferred_name: "Kev",
        name: "9568737064",
      }),
    ).toBe("Kev");
  });

  it("never surfaces Fitfo User — uses username then email", () => {
    expect(
      normalizeClientDisplayName({
        name: "Fitfo User",
        username: "arjun",
      }),
    ).toBe("arjun");
    expect(
      normalizeClientDisplayName({
        preferred_name: "Fitfo User",
        name: "Fitfo User",
        email: "alex@gmail.com",
      }),
    ).toBe("alex");
    expect(normalizeClientDisplayName({ name: "Fitfo User" })).toBe("Client");
  });

  it("falls back to Client when only a phone name exists", () => {
    expect(normalizeClientDisplayName({ name: "9568737064" })).toBe("Client");
    expect(
      normalizeClientDisplayName({
        name: "9568737064",
        phone: "9568737064",
      }),
    ).toBe("Client");
  });
});

describe("formatPhoneLabel", () => {
  it("formats US numbers", () => {
    expect(formatPhoneLabel("9568737064")).toBe("(956) 873-7064");
  });
});
