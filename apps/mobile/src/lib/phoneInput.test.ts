import { describe, expect, it, vi } from "vitest";

vi.mock("expo-localization", () => ({
  getLocales: () => [{ regionCode: "AU" }],
}));

import {
  applyPhoneInputChange,
  parseInitialPhone,
  toE164,
} from "./phoneInput";

describe("phoneInput", () => {
  it("defaults empty input to device region", () => {
    expect(parseInitialPhone("")).toEqual({
      countryCode: "AU",
      localNumber: "",
    });
  });

  it("builds Australian E.164 from local mobile", () => {
    expect(toE164("412345678", "61")).toBe("+61412345678");
    expect(toE164("0412345678", "61")).toBe("+61412345678");
  });

  it("builds Libyan E.164 from local mobile", () => {
    expect(toE164("912345678", "218")).toBe("+218912345678");
    expect(toE164("0912345678", "218")).toBe("+218912345678");
  });

  it("detects country when user pastes international prefix", () => {
    expect(applyPhoneInputChange("+218912345678", "US")).toEqual({
      countryCode: "LY",
      localNumber: "912345678",
    });
    expect(applyPhoneInputChange("+61412345678", "US")).toEqual({
      countryCode: "AU",
      localNumber: "412345678",
    });
  });

  it("parses 00 international prefix", () => {
    expect(parseInitialPhone("00614912345678")).toEqual({
      countryCode: "AU",
      localNumber: "4912345678",
    });
  });
});
