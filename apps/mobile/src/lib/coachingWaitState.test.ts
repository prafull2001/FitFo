import { describe, expect, it } from "vitest";

import {
  coachWaitModalBody,
  isFitFoProPlatformCoach,
  isWaitingForCoachDelivery,
} from "./coachingWaitState";
import type { CoachingProgram } from "../types";

const shellProgram: CoachingProgram = {
  id: "p1",
  name: "Starter",
  status: "active",
  weeks: [{ label: "Week 0", status: "locked", workouts: [] }],
};

describe("isWaitingForCoachDelivery", () => {
  it("returns false before intake is completed", () => {
    expect(
      isWaitingForCoachDelivery({
        intakeCompleted: false,
        program: null,
        planDelivery: null,
      }),
    ).toBe(false);
  });

  it("returns true when delivery is still generating", () => {
    expect(
      isWaitingForCoachDelivery({
        intakeCompleted: true,
        program: null,
        planDelivery: { status: "generating" },
      }),
    ).toBe(true);
  });

  it("returns true when only locked week shells exist", () => {
    expect(
      isWaitingForCoachDelivery({
        intakeCompleted: true,
        program: shellProgram,
        planDelivery: { status: "ready" },
      }),
    ).toBe(true);
  });

  it("returns true when delivery is ready but no program exists yet", () => {
    expect(
      isWaitingForCoachDelivery({
        intakeCompleted: true,
        program: null,
        planDelivery: { status: "ready" },
      }),
    ).toBe(true);
  });

  it("returns false when a generated week is available", () => {
    expect(
      isWaitingForCoachDelivery({
        intakeCompleted: true,
        program: {
          ...shellProgram,
          weeks: [
            {
              label: "Week 1",
              status: "generated",
              workouts: [{ name: "Day 1", day: 1, exercises: [{ name: "Squat", sets: "3", reps: "8" }] }],
            },
          ],
        },
        planDelivery: { status: "ready" },
      }),
    ).toBe(false);
  });

  it("never waits on the FitFo Pro platform coach", () => {
    expect(
      isWaitingForCoachDelivery({
        intakeCompleted: true,
        program: null,
        planDelivery: null,
        isPlatformProCoach: true,
      }),
    ).toBe(false);
  });
});

describe("isFitFoProPlatformCoach", () => {
  it("matches handle, name, and stable id", () => {
    expect(isFitFoProPlatformCoach({ handle: "fitfo-pro" })).toBe(true);
    expect(isFitFoProPlatformCoach({ name: "FitFo Pro" })).toBe(true);
    expect(
      isFitFoProPlatformCoach({ id: "a1000000-0000-4000-8000-0000000000f1" }),
    ).toBe(true);
    expect(isFitFoProPlatformCoach({ handle: "jacob", name: "Jacob" })).toBe(false);
  });
});

describe("coachWaitModalBody", () => {
  it("does not say FitFo Pro is coaching", () => {
    expect(coachWaitModalBody(null, "FitFo Pro")).toBe(
      "We'll notify you when it's ready.",
    );
  });

  it("uses plural copy for a 2:1 community", () => {
    expect(
      coachWaitModalBody(null, "Jacob", {
        coachName: "Jacob",
        communityName: "Jacob & Nuno",
      }),
    ).toBe("Jacob & Nuno are on it. We'll notify you when it's ready.");
  });

  it("uses singular copy for one coach", () => {
    expect(coachWaitModalBody(null, "Arjun Kulkarni")).toBe(
      "Arjun Kulkarni is on it. We'll notify you when it's ready.",
    );
  });
});
