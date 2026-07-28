import {
  getMaxAllowedLiftWeightLbs,
  getWorldRecordWeightLbs,
  LIFT_WORLD_RECORD_BUFFER,
  parseLiftWeightToLbs,
  validateLiftWeightLbs,
  validateLoggedLiftWeight,
} from "./liftWeightLimits";

describe("liftWeightLimits", () => {
  it("caps back squat at world record + 2%", () => {
    const worldRecordLbs = getWorldRecordWeightLbs("Barbell Back Squat");
    const maxLbs = getMaxAllowedLiftWeightLbs("Barbell Back Squat");
    expect(worldRecordLbs).toBeCloseTo(595 * 2.2046226218, 1);
    expect(maxLbs).toBeCloseTo(worldRecordLbs * LIFT_WORLD_RECORD_BUFFER, 2);
    expect(maxLbs).toBeLessThan(1400);
  });

  it("rejects a typo like 10090 lb on back squat", () => {
    const result = validateLiftWeightLbs("Back Squat", 10090);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.maxLbs).toBeLessThan(1400);
      expect(result.message).toContain("world record");
    }
  });

  it("allows a normal working weight", () => {
    expect(validateLiftWeightLbs("Back Squat", 100).ok).toBe(true);
    expect(validateLiftWeightLbs("Back Squat", 225).ok).toBe(true);
  });

  it("converts kg before validating", () => {
    const result = validateLoggedLiftWeight("Bench Press", "400", "kg");
    expect(result.ok).toBe(false);
  });

  it("uses a lower cap for dumbbell curls", () => {
    const dbCurlMax = getMaxAllowedLiftWeightLbs("Dumbbell Curl");
    const squatMax = getMaxAllowedLiftWeightLbs("Back Squat");
    expect(dbCurlMax).toBeLessThan(squatMax);
  });

  it("does not treat machine lifts as chin-ups (substring false positive)", () => {
    // Regression: "machine".includes("chin") was true → ~230 lb cap.
    const smithCalfMax = getMaxAllowedLiftWeightLbs("Smith Machine Standing Calf Raise");
    expect(smithCalfMax).toBeGreaterThan(500);
    expect(validateLiftWeightLbs("Smith Machine Standing Calf Raise", 315).ok).toBe(
      true,
    );
    expect(validateLiftWeightLbs("Machine Leg Press", 800).ok).toBe(true);
  });

  it("still caps real chin-ups tightly", () => {
    const chinMax = getMaxAllowedLiftWeightLbs("Chin-Up");
    expect(chinMax).toBeLessThan(250);
    expect(validateLiftWeightLbs("Chin-Up", 400).ok).toBe(false);
  });

  it("parses comma decimals for metric athletes", () => {
    expect(parseLiftWeightToLbs("92,5", "kg")).toBeCloseTo(92.5 * 2.2046226218, 1);
  });
});
