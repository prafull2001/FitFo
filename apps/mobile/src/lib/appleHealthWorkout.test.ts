import { describe, expect, it } from "vitest";

import {
  clampWorkoutEndMs,
  daysAgo,
  describeWorkoutActivityType,
  estimateStrengthWorkoutCaloriesKcal,
  kgToLbs,
  sleepHoursFromAnalysisSamples,
  startOfLocalDay,
} from "./appleHealthWorkout";

describe("estimateStrengthWorkoutCaloriesKcal", () => {
  it("computes MET * kg * hours for a plausible bodyweight", () => {
    // 1 hour at 220.46 lbs (100 kg) at MET 5.0 -> 500 kcal.
    expect(estimateStrengthWorkoutCaloriesKcal(3600, 220.46226218)).toBe(500);
  });

  it("falls back to a default bodyweight when none is on file", () => {
    const withFallback = estimateStrengthWorkoutCaloriesKcal(3600, null);
    expect(withFallback).toBe(estimateStrengthWorkoutCaloriesKcal(3600, 170));
  });

  it("ignores implausible bodyweights", () => {
    expect(estimateStrengthWorkoutCaloriesKcal(3600, 12)).toBe(
      estimateStrengthWorkoutCaloriesKcal(3600, 170),
    );
  });

  it("returns null for zero, negative, or non-finite durations", () => {
    expect(estimateStrengthWorkoutCaloriesKcal(0)).toBeNull();
    expect(estimateStrengthWorkoutCaloriesKcal(-30)).toBeNull();
    expect(estimateStrengthWorkoutCaloriesKcal(Number.NaN)).toBeNull();
  });

  it("caps runaway durations from a timer left running", () => {
    const capped = estimateStrengthWorkoutCaloriesKcal(48 * 3600, 170);
    expect(capped).toBe(estimateStrengthWorkoutCaloriesKcal(6 * 3600, 170));
  });

  it("never rounds a real session down to zero", () => {
    expect(estimateStrengthWorkoutCaloriesKcal(5, 170)).toBe(1);
  });
});

describe("date helpers", () => {
  it("startOfLocalDay zeroes the time of day", () => {
    const reference = new Date(2026, 6, 5, 14, 33, 21, 456);
    const start = startOfLocalDay(reference);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(6);
    expect(start.getDate()).toBe(5);
    expect(start.getHours()).toBe(0);
    expect(start.getMinutes()).toBe(0);
    expect(start.getSeconds()).toBe(0);
    expect(start.getMilliseconds()).toBe(0);
  });

  it("daysAgo walks back across month boundaries", () => {
    const reference = new Date(2026, 6, 3, 9, 0, 0);
    const past = daysAgo(7, reference);
    expect(past.getMonth()).toBe(5);
    expect(past.getDate()).toBe(26);
    expect(past.getHours()).toBe(9);
  });
});

describe("clampWorkoutEndMs", () => {
  it("keeps a valid end untouched", () => {
    expect(clampWorkoutEndMs(1000, 61000)).toBe(61000);
  });

  it("forces end after start when the clock went backwards", () => {
    expect(clampWorkoutEndMs(61000, 1000)).toBe(62000);
  });
});

describe("describeWorkoutActivityType", () => {
  it("labels strength training", () => {
    expect(describeWorkoutActivityType(50)).toBe("Strength Training");
  });

  it("falls back to a generic label for unknown raw values", () => {
    expect(describeWorkoutActivityType(999999)).toBe("Workout");
  });
});

describe("kgToLbs", () => {
  it("converts HealthKit kilograms to pounds", () => {
    expect(kgToLbs(100)).toBeCloseTo(220.46, 1);
  });
});

describe("sleepHoursFromAnalysisSamples", () => {
  it("sums asleep segments and ignores in-bed / awake", () => {
    const night = sleepHoursFromAnalysisSamples([
      {
        value: 0, // inBed
        startDate: "2026-07-27T22:00:00.000Z",
        endDate: "2026-07-28T06:30:00.000Z",
      },
      {
        value: 3, // core
        startDate: "2026-07-27T23:00:00.000Z",
        endDate: "2026-07-28T02:00:00.000Z",
      },
      {
        value: 4, // deep
        startDate: "2026-07-28T02:00:00.000Z",
        endDate: "2026-07-28T03:00:00.000Z",
      },
      {
        value: 2, // awake
        startDate: "2026-07-28T03:00:00.000Z",
        endDate: "2026-07-28T03:15:00.000Z",
      },
      {
        value: 5, // rem
        startDate: "2026-07-28T03:15:00.000Z",
        endDate: "2026-07-28T06:00:00.000Z",
      },
    ]);
    // 3h core + 1h deep + 2.75h rem = 6.75h
    expect(night).toBe(6.8);
  });

  it("returns null when there is no asleep data", () => {
    expect(
      sleepHoursFromAnalysisSamples([
        {
          value: 0,
          startDate: "2026-07-27T22:00:00.000Z",
          endDate: "2026-07-28T06:00:00.000Z",
        },
      ]),
    ).toBeNull();
  });
});
