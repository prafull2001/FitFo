/**
 * Post-session swim logging step machine — pure, so vitest can cover the
 * branching without rendering. `SwimSessionLogFlow.tsx` is a thin renderer over
 * this. See docs/swim-vertical.md.
 *
 * The PRD asks for recommended-vs-actual RPE plus notes after every session;
 * completion status and volume ride along because the end-of-week rebuild needs
 * to tell "hard but finished" apart from "cut it short".
 */
import type { SwimSessionLog } from "./swimApi";
import type { SwimSession } from "../types";

export type SwimLogStatus = "completed" | "modified" | "partial" | "skipped";

export type SwimLogStepId = "status" | "rpe" | "distance" | "notes" | "recap";

export interface SwimLogForm {
  status: SwimLogStatus | null;
  actualRpe: number | null;
  /** Empty string means "not answered"; kept as text for the numeric input. */
  distance: string;
  notes: string;
}

export const EMPTY_SWIM_LOG: SwimLogForm = {
  status: null,
  actualRpe: null,
  distance: "",
  notes: "",
};

export const RPE_SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export interface SwimLogOption {
  value: SwimLogStatus;
  label: string;
  hint: string;
  icon: string;
}

export const STATUS_OPTIONS: SwimLogOption[] = [
  {
    value: "completed",
    label: "Did it as written",
    hint: "Hit the whole session",
    icon: "checkmark-circle-outline",
  },
  {
    value: "modified",
    label: "Changed some of it",
    hint: "Swapped sets or paces, but got the work in",
    icon: "swap-horizontal-outline",
  },
  {
    value: "partial",
    label: "Cut it short",
    hint: "Ran out of time, pool or energy",
    icon: "contract-outline",
  },
  {
    value: "skipped",
    label: "Missed it",
    hint: "Didn't get in the water",
    icon: "close-circle-outline",
  },
];

/** A missed session has no effort or volume to report. */
export function isSkipped(form: SwimLogForm): boolean {
  return form.status === "skipped";
}

/**
 * Status of a persisted log. Rows written before the flow existed (and any
 * unrecognised value) read as `completed`, which is what logging used to mean.
 */
export function normalizeLogStatus(value: unknown): SwimLogStatus {
  const status = String(value ?? "").trim().toLowerCase();
  return STATUS_OPTIONS.some((option) => option.value === status)
    ? (status as SwimLogStatus)
    : "completed";
}

const ALL_STEPS: SwimLogStepId[] = ["status", "rpe", "distance", "notes", "recap"];

/** Steps this log actually walks, given the status picked. */
export function visibleSwimLogSteps(form: SwimLogForm): SwimLogStepId[] {
  if (isSkipped(form)) return ["status", "notes", "recap"];
  return ALL_STEPS;
}

export function canAdvanceSwimLog(step: SwimLogStepId, form: SwimLogForm): boolean {
  if (step === "status") return form.status !== null;
  if (step === "rpe") return form.actualRpe !== null;
  // Distance and notes are optional — nobody should be blocked from logging.
  return true;
}

// ── RPE ───────────────────────────────────────────────────────────────────

export type RpeVerdict = "easier" | "on_target" | "harder";

/**
 * How the actual effort compares to what was prescribed. Anything within one
 * point is "on target" — RPE is not precise enough to treat ±1 as a signal.
 */
export function rpeVerdict(
  actual: number | null,
  recommended: number | null | undefined,
): RpeVerdict | null {
  if (actual == null || recommended == null) return null;
  const delta = actual - recommended;
  if (delta >= 2) return "harder";
  if (delta <= -2) return "easier";
  return "on_target";
}

export function rpeVerdictLabel(verdict: RpeVerdict | null): string {
  if (verdict === "harder") return "Harder than planned";
  if (verdict === "easier") return "Easier than planned";
  if (verdict === "on_target") return "Right on target";
  return "";
}

export function rpeVerdictHint(verdict: RpeVerdict | null): string {
  if (verdict === "harder") {
    return "Your coach will see this and can pull next week's volume back.";
  }
  if (verdict === "easier") {
    return "Your coach will see this and can add a little next week.";
  }
  if (verdict === "on_target") return "Nice — that's exactly the effort this session was after.";
  return "";
}

/** Plain-language anchor for an RPE value, shown as the client taps. */
export function rpeDescriptor(value: number | null): string {
  if (value == null) return "";
  if (value <= 2) return "Very easy — barely working";
  if (value <= 4) return "Easy — could hold this all day";
  if (value <= 6) return "Moderate — breathing but comfortable";
  if (value <= 7) return "Comfortably hard — threshold effort";
  if (value <= 8) return "Hard — could not hold much longer";
  if (value <= 9) return "Very hard — near maximum";
  return "Maximum — nothing left";
}

// ── Distance ──────────────────────────────────────────────────────────────

export interface DistancePreset {
  label: string;
  value: number;
}

/** Quick-pick volumes derived from what was prescribed. */
export function distancePresets(prescribed: number | null | undefined): DistancePreset[] {
  if (!prescribed || prescribed <= 0) return [];
  const round = (n: number) => Math.max(25, Math.round(n / 25) * 25);
  return [
    { label: "All of it", value: prescribed },
    { label: "About ¾", value: round(prescribed * 0.75) },
    { label: "About half", value: round(prescribed * 0.5) },
  ];
}

export function parseDistance(text: string): number | null {
  const parsed = Number.parseInt(String(text).replace(/[^\d]/g, ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Distance the flow starts on. A completed session defaults to the prescribed
 * volume so the common case is one tap; a shortened one starts blank so the
 * client has to tell us what they actually swam.
 */
export function initialDistance(
  form: SwimLogForm,
  prescribed: number | null | undefined,
): string {
  if (isSkipped(form) || form.status === "partial") return "";
  return prescribed && prescribed > 0 ? String(prescribed) : "";
}

// ── Copy ──────────────────────────────────────────────────────────────────

export function notesPrompt(form: SwimLogForm): string {
  if (isSkipped(form)) return "What got in the way?";
  if (form.status === "partial") return "What made you cut it short?";
  if (form.status === "modified") return "What did you change?";
  return "Anything your coach should know?";
}

export function notesPlaceholder(form: SwimLogForm): string {
  if (isSkipped(form)) return "Pool closed, travel, sick… no judgement.";
  if (form.status === "partial") return "Ran out of time, shoulder felt off…";
  if (form.status === "modified") return "Swapped the main set for…";
  return "How the water felt, anything that hurt, wins worth repeating.";
}

export function statusLabel(status: SwimLogStatus | null): string {
  return STATUS_OPTIONS.find((option) => option.value === status)?.label ?? "";
}

export function stepTitle(step: SwimLogStepId, form: SwimLogForm): string {
  switch (step) {
    case "status":
      return "How did it go?";
    case "rpe":
      return "How hard did it feel?";
    case "distance":
      return "How much did you swim?";
    case "notes":
      return notesPrompt(form);
    case "recap":
      return "That's logged.";
  }
}

/** Recap rows for the final step, in the order they were asked. */
export function swimLogRecap(
  form: SwimLogForm,
  session: SwimSession | null | undefined,
): { label: string; value: string }[] {
  const unit = session?.unit ?? "yd";
  const rows: { label: string; value: string }[] = [
    { label: "Session", value: statusLabel(form.status) },
  ];
  if (!isSkipped(form)) {
    const recommended = session?.target_rpe ?? null;
    rows.push({
      label: "Effort",
      value:
        form.actualRpe != null
          ? `RPE ${form.actualRpe}${recommended != null ? ` (planned ${recommended})` : ""}`
          : "Not recorded",
    });
    const distance = parseDistance(form.distance);
    rows.push({
      label: "Distance",
      value: distance ? `${distance.toLocaleString()} ${unit}` : "Not recorded",
    });
  }
  rows.push({ label: "Notes", value: form.notes.trim() || "None" });
  return rows;
}

// ── Persistence ───────────────────────────────────────────────────────────

export function swimLogToSubmission(
  form: SwimLogForm,
  args: {
    week: number;
    day: number;
    sessionName?: string | null;
    session: SwimSession | null | undefined;
  },
): {
  week: number;
  day: number;
  status: SwimLogStatus;
  session_name?: string;
  recommended_rpe?: number;
  actual_rpe?: number;
  completed_distance?: number;
  distance_unit?: "yd" | "m";
  notes?: string;
} {
  const recommended = args.session?.target_rpe ?? null;
  const distance = isSkipped(form) ? null : parseDistance(form.distance);
  return {
    week: args.week,
    day: args.day,
    status: form.status ?? "completed",
    ...(args.sessionName ? { session_name: args.sessionName } : {}),
    ...(recommended != null ? { recommended_rpe: recommended } : {}),
    ...(!isSkipped(form) && form.actualRpe != null ? { actual_rpe: form.actualRpe } : {}),
    ...(distance != null ? { completed_distance: distance } : {}),
    ...(distance != null && args.session?.unit ? { distance_unit: args.session.unit } : {}),
    ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
  };
}

/** Rehydrate a saved log so re-opening the flow edits rather than restarts. */
export function swimLogFromExisting(
  existing: SwimSessionLog | null | undefined,
): SwimLogForm {
  if (!existing) return { ...EMPTY_SWIM_LOG };
  return {
    status: normalizeLogStatus(existing.status),
    actualRpe: existing.actual_rpe ?? null,
    distance: existing.completed_distance != null ? String(existing.completed_distance) : "",
    notes: existing.notes ?? "",
  };
}
