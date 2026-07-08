import { describe, expect, it, vi } from "vitest";

vi.mock("expo-localization", () => ({
  getLocales: () => [{ regionCode: "AU" }],
}));

import {
  applyPhoneInputChange,
  isValidPhoneNumber,
  parseInitialPhone,
  phoneValidationMessage,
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
    expect(toE164("412345678", "AU")).toBe("+61412345678");
    expect(toE164("0412345678", "AU")).toBe("+61412345678");
    expect(isValidPhoneNumber("0412345678", "AU")).toBe(true);
  });

  it("builds Libyan E.164 from local mobile", () => {
    expect(toE164("912345678", "LY")).toBe("+218912345678");
    expect(toE164("0912345678", "LY")).toBe("+218912345678");
    expect(isValidPhoneNumber("0912345678", "LY")).toBe(true);
  });

  it("builds UK E.164 from local mobile", () => {
    expect(toE164("07911123456", "GB")).toBe("+447911123456");
    expect(isValidPhoneNumber("07911123456", "GB")).toBe(true);
  });

  it("builds Philippines E.164 from local mobile", () => {
    expect(toE164("9171234567", "PH")).toBe("+639171234567");
    expect(isValidPhoneNumber("9171234567", "PH")).toBe(true);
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

  it("rejects invalid numbers for the selected country", () => {
    expect(isValidPhoneNumber("123", "AU")).toBe(false);
    expect(phoneValidationMessage("123", "AU")).toMatch(/valid phone number/i);
  });
});
