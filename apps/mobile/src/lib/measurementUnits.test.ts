import { describe, expect, it } from "vitest";
import {
  convertLoggedWeightString,
  convertWeightValue,
  formatLoggedWeightForUnit,
  measurementSystemForWeightUnit,
  normalizeWeightUnit,
} from "./measurementUnits";

describe("measurementUnits weight conversion", () => {
  it("converts lb to kg with one decimal", () => {
    expect(convertWeightValue(225, "lb", "kg")).toBeCloseTo(102.058, 2);
    expect(formatLoggedWeightForUnit(102.058, "kg")).toBe("102.1");
    expect(convertLoggedWeightString("225", "lb", "kg")).toBe("102.1");
  });

  it("converts kg to lb as whole numbers", () => {
    expect(convertWeightValue(100, "kg", "lb")).toBeCloseTo(220.462, 2);
    expect(formatLoggedWeightForUnit(220.462, "lb")).toBe("220");
    expect(convertLoggedWeightString("100", "kg", "lb")).toBe("220");
  });

  it("preserves empty and invalid weight strings", () => {
    expect(convertLoggedWeightString("", "lb", "kg")).toBe("");
    expect(convertLoggedWeightString("abc", "lb", "kg")).toBe("abc");
  });

  it("normalizes persisted weight unit aliases", () => {
    expect(normalizeWeightUnit("kg")).toBe("kg");
    expect(normalizeWeightUnit("KG")).toBe("kg");
    expect(normalizeWeightUnit("lbs")).toBe("lb");
    expect(normalizeWeightUnit("pounds")).toBe("lb");
    expect(normalizeWeightUnit(undefined)).toBeUndefined();
  });

  it("maps weight units to measurement systems", () => {
    expect(measurementSystemForWeightUnit("kg")).toBe("metric");
    expect(measurementSystemForWeightUnit("lb")).toBe("imperial");
  });
});
