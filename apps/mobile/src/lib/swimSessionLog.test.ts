import {
  EMPTY_SWIM_LOG,
  canAdvanceSwimLog,
  distancePresets,
  initialDistance,
  isSkipped,
  normalizeLogStatus,
  notesPrompt,
  parseDistance,
  rpeDescriptor,
  rpeVerdict,
  rpeVerdictLabel,
  statusLabel,
  stepTitle,
  swimLogFromExisting,
  swimLogRecap,
  swimLogToSubmission,
  visibleSwimLogSteps,
  type SwimLogForm,
} from "./swimSessionLog";
import type { SwimSession } from "../types";

function form(over: Partial<SwimLogForm> = {}): SwimLogForm {
  return { ...EMPTY_SWIM_LOG, ...over };
}

const session: SwimSession = {
  version: 1,
  unit: "yd",
  total_distance: 2200,
  estimated_minutes: 60,
  target_rpe: 7,
  blocks: [],
};

describe("visibleSwimLogSteps", () => {
  it("walks the full flow for a completed session", () => {
    expect(visibleSwimLogSteps(form({ status: "completed" }))).toEqual([
      "status",
      "rpe",
      "distance",
      "notes",
      "recap",
    ]);
  });

  it("skips effort and volume for a missed session", () => {
    const missed = form({ status: "skipped" });
    expect(isSkipped(missed)).toBe(true);
    expect(visibleSwimLogSteps(missed)).toEqual(["status", "notes", "recap"]);
  });

  it("still asks everything for a shortened session", () => {
    expect(visibleSwimLogSteps(form({ status: "partial" }))).toContain("distance");
  });
});

describe("canAdvanceSwimLog", () => {
  it("blocks until a status is picked", () => {
    expect(canAdvanceSwimLog("status", form())).toBe(false);
    expect(canAdvanceSwimLog("status", form({ status: "completed" }))).toBe(true);
  });

  it("blocks until an RPE is picked", () => {
    expect(canAdvanceSwimLog("rpe", form({ status: "completed" }))).toBe(false);
    expect(canAdvanceSwimLog("rpe", form({ status: "completed", actualRpe: 7 }))).toBe(true);
  });

  it("never blocks on the optional steps", () => {
    expect(canAdvanceSwimLog("distance", form())).toBe(true);
    expect(canAdvanceSwimLog("notes", form())).toBe(true);
    expect(canAdvanceSwimLog("recap", form())).toBe(true);
  });
});

describe("rpeVerdict", () => {
  it("treats ±1 as on target — RPE isn't precise enough to act on", () => {
    expect(rpeVerdict(7, 7)).toBe("on_target");
    expect(rpeVerdict(8, 7)).toBe("on_target");
    expect(rpeVerdict(6, 7)).toBe("on_target");
  });

  it("flags a 2-point gap in either direction", () => {
    expect(rpeVerdict(9, 7)).toBe("harder");
    expect(rpeVerdict(5, 7)).toBe("easier");
  });

  it("is null when either side is missing", () => {
    expect(rpeVerdict(null, 7)).toBeNull();
    expect(rpeVerdict(7, null)).toBeNull();
    expect(rpeVerdictLabel(null)).toBe("");
  });

  it("labels each verdict", () => {
    expect(rpeVerdictLabel(rpeVerdict(9, 7))).toBe("Harder than planned");
    expect(rpeVerdictLabel(rpeVerdict(5, 7))).toBe("Easier than planned");
    expect(rpeVerdictLabel(rpeVerdict(7, 7))).toBe("Right on target");
  });
});

describe("rpeDescriptor", () => {
  it("anchors the scale in plain language", () => {
    expect(rpeDescriptor(1)).toContain("Very easy");
    expect(rpeDescriptor(7)).toContain("Comfortably hard");
    expect(rpeDescriptor(10)).toContain("Maximum");
    expect(rpeDescriptor(null)).toBe("");
  });
});

describe("distance", () => {
  it("derives quick picks from the prescription, rounded to 25s", () => {
    expect(distancePresets(2200)).toEqual([
      { label: "All of it", value: 2200 },
      { label: "About ¾", value: 1650 },
      { label: "About half", value: 1100 },
    ]);
  });

  it("offers no presets when nothing was prescribed", () => {
    expect(distancePresets(null)).toEqual([]);
    expect(distancePresets(0)).toEqual([]);
  });

  it("parses only positive whole numbers", () => {
    expect(parseDistance("2200")).toBe(2200);
    expect(parseDistance("2,200 yd")).toBe(2200);
    expect(parseDistance("")).toBeNull();
    expect(parseDistance("abc")).toBeNull();
  });

  it("prefills the prescription for a full session but not a shortened one", () => {
    expect(initialDistance(form({ status: "completed" }), 2200)).toBe("2200");
    expect(initialDistance(form({ status: "modified" }), 2200)).toBe("2200");
    expect(initialDistance(form({ status: "partial" }), 2200)).toBe("");
    expect(initialDistance(form({ status: "skipped" }), 2200)).toBe("");
  });
});

describe("copy", () => {
  it("asks a different notes question per status", () => {
    expect(notesPrompt(form({ status: "skipped" }))).toBe("What got in the way?");
    expect(notesPrompt(form({ status: "partial" }))).toBe("What made you cut it short?");
    expect(notesPrompt(form({ status: "modified" }))).toBe("What did you change?");
    expect(notesPrompt(form({ status: "completed" }))).toBe(
      "Anything your coach should know?",
    );
  });

  it("titles each step, using the notes prompt for the notes step", () => {
    const missed = form({ status: "skipped" });
    expect(stepTitle("status", missed)).toBe("How did it go?");
    expect(stepTitle("rpe", missed)).toBe("How hard did it feel?");
    expect(stepTitle("notes", missed)).toBe("What got in the way?");
    expect(stepTitle("recap", missed)).toBe("That's logged.");
  });

  it("labels statuses for the session list", () => {
    expect(statusLabel("completed")).toBe("Did it as written");
    expect(statusLabel(null)).toBe("");
  });
});

describe("swimLogToSubmission", () => {
  const args = { week: 1, day: 2, sessionName: "Threshold", session };

  it("sends status, both RPEs, volume and notes", () => {
    const body = swimLogToSubmission(
      form({ status: "completed", actualRpe: 8, distance: "2200", notes: " felt good " }),
      args,
    );
    expect(body).toEqual({
      week: 1,
      day: 2,
      status: "completed",
      session_name: "Threshold",
      recommended_rpe: 7,
      actual_rpe: 8,
      completed_distance: 2200,
      distance_unit: "yd",
      notes: "felt good",
    });
  });

  it("drops effort and volume for a missed session, keeping the reason", () => {
    const body = swimLogToSubmission(
      form({ status: "skipped", actualRpe: 8, distance: "2200", notes: "pool closed" }),
      args,
    );
    expect(body.status).toBe("skipped");
    expect(body.actual_rpe).toBeUndefined();
    expect(body.completed_distance).toBeUndefined();
    expect(body.notes).toBe("pool closed");
  });

  it("omits blank notes and unparseable distance", () => {
    const body = swimLogToSubmission(
      form({ status: "completed", actualRpe: 6, distance: "", notes: "   " }),
      args,
    );
    expect(body.notes).toBeUndefined();
    expect(body.completed_distance).toBeUndefined();
    expect(body.distance_unit).toBeUndefined();
  });

  it("defaults to completed when somehow saved without a status", () => {
    expect(swimLogToSubmission(form({ actualRpe: 5 }), args).status).toBe("completed");
  });
});

describe("normalizeLogStatus", () => {
  it("reads pre-flow rows and junk as completed", () => {
    expect(normalizeLogStatus(undefined)).toBe("completed");
    expect(normalizeLogStatus(null)).toBe("completed");
    expect(normalizeLogStatus("nonsense")).toBe("completed");
  });

  it("passes through known statuses, case-insensitively", () => {
    expect(normalizeLogStatus("skipped")).toBe("skipped");
    expect(normalizeLogStatus(" PARTIAL ")).toBe("partial");
  });
});

describe("swimLogFromExisting", () => {
  it("is empty with no prior log", () => {
    expect(swimLogFromExisting(null)).toEqual(EMPTY_SWIM_LOG);
  });

  it("round-trips a saved log so re-opening edits it", () => {
    const original = form({
      status: "partial",
      actualRpe: 9,
      distance: "1500",
      notes: "shoulder tight",
    });
    const submitted = swimLogToSubmission(original, {
      week: 2,
      day: 1,
      sessionName: "Endurance",
      session,
    });
    const restored = swimLogFromExisting({
      id: "log-1",
      week: 2,
      day: 1,
      completed_at: "2026-07-31T10:00:00Z",
      status: submitted.status,
      actual_rpe: submitted.actual_rpe ?? null,
      completed_distance: submitted.completed_distance ?? null,
      notes: submitted.notes ?? null,
    });
    expect(restored).toEqual(original);
  });
});

describe("swimLogRecap", () => {
  it("shows planned alongside actual effort", () => {
    const rows = swimLogRecap(
      form({ status: "completed", actualRpe: 9, distance: "2200" }),
      session,
    );
    expect(rows.find((r) => r.label === "Effort")?.value).toBe("RPE 9 (planned 7)");
    expect(rows.find((r) => r.label === "Distance")?.value).toBe("2,200 yd");
  });

  it("hides effort and distance for a missed session", () => {
    const rows = swimLogRecap(form({ status: "skipped", notes: "travel" }), session);
    expect(rows.map((r) => r.label)).toEqual(["Session", "Notes"]);
    expect(rows[0].value).toBe("Missed it");
  });

  it("says so when a value wasn't recorded", () => {
    const rows = swimLogRecap(form({ status: "completed", actualRpe: 6 }), session);
    expect(rows.find((r) => r.label === "Distance")?.value).toBe("Not recorded");
    expect(rows.find((r) => r.label === "Notes")?.value).toBe("None");
  });
});
