import { describe, expect, it } from "vitest";

import { draftToWeeks, programToDraftWeeks } from "./coachProgramsShared";

describe("coach program cardio drafts", () => {
  it("preserves prescribed cardio while editing a program on mobile", () => {
    const draft = programToDraftWeeks([
      {
        week: 1,
        label: "Week 1",
        workouts: [{ day: 1, name: "Push", exercises: [] }],
        cardio: [
          {
            id: "zone-2-tuesday",
            weekday: 1,
            modality: "Incline treadmill",
            duration_min: 30,
            notes: "Zone 2",
          },
        ],
      },
    ]);

    expect(draft[0]?.cardio).toEqual([
      {
        id: "zone-2-tuesday",
        weekday: 1,
        modality: "Incline treadmill",
        durationMin: "30",
        notes: "Zone 2",
      },
    ]);

    const weeks = draftToWeeks({ id: null, name: "Plan", description: "", weeks: draft });
    expect(weeks[0]?.cardio).toEqual([
      {
        id: "zone-2-tuesday",
        weekday: 1,
        modality: "Incline treadmill",
        duration_min: 30,
        notes: "Zone 2",
      },
    ]);
  });

  it("clamps cardio duration before sending it to the API", () => {
    const draft = programToDraftWeeks([
      {
        workouts: [{ name: "Pull", exercises: [] }],
        cardio: [{ weekday: 4, modality: "Bike", duration_min: 20 }],
      },
    ]);
    draft[0]!.cardio[0]!.durationMin = "999";

    const weeks = draftToWeeks({ id: null, name: "Plan", description: "", weeks: draft });
    expect(weeks[0]?.cardio?.[0]?.duration_min).toBe(180);
  });

  it("round-trips a flexible weekly cardio target", () => {
    const draft = programToDraftWeeks([{
      workouts: [],
      cardio_target: {
        mode: "weekly_target",
        total_minutes: 150,
        recommended_modality: "Zone 2",
        recommended_session_minutes: 30,
        min_session_minutes: 20,
        max_session_minutes: 60,
        allow_client_modality: true,
        notes: "Split it however you want.",
      },
    }]);
    const weeks = draftToWeeks({ id: null, name: "Plan", description: "", weeks: draft });
    expect(weeks[0]?.cardio_target).toEqual({
      mode: "weekly_target",
      total_minutes: 150,
      recommended_modality: "Zone 2",
      recommended_session_minutes: 30,
      min_session_minutes: 20,
      max_session_minutes: 60,
      allow_client_modality: true,
      notes: "Split it however you want.",
    });
  });
});
