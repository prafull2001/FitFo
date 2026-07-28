import { describe, expect, it } from "vitest";

import {
  applyHealthPrefillToVitals,
  healthPrefillHasValues,
  healthPrefillSourceLabel,
} from "./dailyCheckInHealthPrefill";

describe("applyHealthPrefillToVitals", () => {
  it("fills empty vitals from Apple Health", () => {
    expect(
      applyHealthPrefillToVitals(
        { weight: "", steps: "", sleepHours: "" },
        {
          source: "apple_health",
          steps: 8421,
          weightLbs: 178.5,
          sleepHours: 7.2,
        },
      ),
    ).toEqual({
      weight: "178.5",
      steps: "8421",
      sleepHours: "7.2",
    });
  });

  it("never overwrites athlete-entered or saved values", () => {
    expect(
      applyHealthPrefillToVitals(
        { weight: "180", steps: "1000", sleepHours: "6" },
        {
          source: "apple_health",
          steps: 8421,
          weightLbs: 178.5,
          sleepHours: 7.2,
        },
      ),
    ).toEqual({
      weight: "180",
      steps: "1000",
      sleepHours: "6",
    });
  });

  it("ignores zero / empty health readings", () => {
    expect(
      applyHealthPrefillToVitals(
        { weight: "", steps: "", sleepHours: "" },
        { source: "apple_health", steps: 0, weightLbs: null, sleepHours: 0 },
      ),
    ).toEqual({ weight: "", steps: "", sleepHours: "" });
  });
});

describe("healthPrefillHasValues", () => {
  it("requires at least one positive vital", () => {
    expect(
      healthPrefillHasValues({
        source: "apple_health",
        steps: 10,
        weightLbs: null,
        sleepHours: null,
      }),
    ).toBe(true);
    expect(
      healthPrefillHasValues({
        source: "apple_health",
        steps: 0,
        weightLbs: null,
        sleepHours: null,
      }),
    ).toBe(false);
  });
});

describe("healthPrefillSourceLabel", () => {
  it("labels known sources", () => {
    expect(healthPrefillSourceLabel("apple_health")).toBe("Apple Health");
    expect(healthPrefillSourceLabel("google_health")).toBe("Health Connect");
    expect(healthPrefillSourceLabel(null)).toBeNull();
  });
});
