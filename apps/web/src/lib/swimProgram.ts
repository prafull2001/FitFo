/**
 * Swim vertical helpers for the coach dashboard (mirror of mobile/API guards).
 * Missing/unknown sport always means lift so Jacob & Nuno stay untouched.
 */
import type {
  CoachProgram,
  ProgramWeek,
  ProgramWorkout,
  SwimBlock,
  SwimBlockKind,
  SwimSession,
} from "./coachingApi";

export const SPORT_SWIM = "swim";
export const SPORT_LIFT = "lift";

export const SWIM_BLOCK_KINDS: { value: SwimBlockKind; label: string }[] = [
  { value: "warmup", label: "Warm-up" },
  { value: "drill", label: "Drill" },
  { value: "main", label: "Main" },
  { value: "pull", label: "Pull" },
  { value: "kick", label: "Kick" },
  { value: "swim", label: "Swim" },
  { value: "cooldown", label: "Cool-down" },
  { value: "strength", label: "Dryland" },
  { value: "test", label: "Test" },
];

export function normalizeSport(value: unknown): "lift" | "swim" {
  return String(value ?? "").trim().toLowerCase() === SPORT_SWIM
    ? SPORT_SWIM
    : SPORT_LIFT;
}

export function isSwimCoach(
  coach: { sport?: string | null } | null | undefined,
): boolean {
  return normalizeSport(coach?.sport) === SPORT_SWIM;
}

export function isSwimProgram(
  program:
    | (Pick<CoachProgram, "sport"> & { metadata?: Record<string, unknown> | null })
    | null
    | undefined,
): boolean {
  if (!program) return false;
  if (normalizeSport(program.sport) === SPORT_SWIM) return true;
  const meta = program.metadata;
  if (meta && typeof meta === "object") {
    return normalizeSport((meta as { sport?: unknown }).sport) === SPORT_SWIM;
  }
  return false;
}

export function isSwimWorkout(
  workout: ProgramWorkout | null | undefined,
): boolean {
  if (!workout) return false;
  if (String(workout.kind ?? "").toLowerCase() === SPORT_SWIM) return true;
  return Boolean(workout.swim && typeof workout.swim === "object");
}

export function emptySwimBlock(kind: SwimBlockKind = "main"): SwimBlock {
  const label =
    SWIM_BLOCK_KINDS.find((k) => k.value === kind)?.label ?? "Set";
  return { kind, label, text: "", distance: undefined, rationale: "" };
}

export function emptySwimSession(unit: "yd" | "m" = "yd"): SwimSession {
  return {
    version: 1,
    unit,
    pool_length: 25,
    environment: "pool",
    total_distance: 0,
    estimated_minutes: 60,
    target_rpe: 6,
    blocks: [emptySwimBlock("warmup"), emptySwimBlock("main")],
    rationale: "",
  };
}

export function emptySwimWorkout(dayIndex: number, unit: "yd" | "m" = "yd"): ProgramWorkout {
  return {
    day: dayIndex + 1,
    name: `Session ${dayIndex + 1}`,
    kind: SPORT_SWIM,
    exercises: [],
    swim: emptySwimSession(unit),
  };
}

/** Recompute total_distance from block distances when coach leaves total blank. */
export function sumBlockDistance(session: SwimSession | null | undefined): number {
  if (!session) return 0;
  return (session.blocks ?? []).reduce((sum, block) => {
    const d = Number(block.distance);
    return sum + (Number.isFinite(d) && d > 0 ? d : 0);
  }, 0);
}

export function normalizeSwimSessionForSave(
  workout: {
    name: string;
    note?: string;
    swim?: SwimSession | null;
  },
  day: number,
): ProgramWorkout {
  const unit =
    String(workout.swim?.unit ?? "yd").toLowerCase() === "m" ? "m" : "yd";
  const blocks = (workout.swim?.blocks ?? [])
    .map((block) => {
      const text = String(block.text ?? "").trim();
      if (!text) return null;
      const kind = String(block.kind || "main").trim().toLowerCase();
      const distance = Number(block.distance);
      const out: SwimBlock = {
        kind: kind || "main",
        label: String(block.label || "Set").trim() || "Set",
        text,
      };
      if (Number.isFinite(distance) && distance > 0) out.distance = distance;
      const rationale = String(block.rationale ?? "").trim();
      if (rationale) out.rationale = rationale;
      return out;
    })
    .filter((b): b is SwimBlock => Boolean(b));

  const totalFromBlocks = blocks.reduce(
    (sum, b) => sum + (typeof b.distance === "number" ? b.distance : 0),
    0,
  );
  const explicitTotal = Number(workout.swim?.total_distance);
  const total =
    Number.isFinite(explicitTotal) && explicitTotal > 0
      ? explicitTotal
      : totalFromBlocks;

  const minutes = Number(workout.swim?.estimated_minutes);
  const rpe = Number(workout.swim?.target_rpe);
  const rationale = String(workout.swim?.rationale ?? "").trim();
  const poolLength = Number(workout.swim?.pool_length);

  const swim: SwimSession = {
    version: 1,
    unit,
    pool_length:
      Number.isFinite(poolLength) && poolLength > 0 ? poolLength : 25,
    environment:
      String(workout.swim?.environment ?? "pool").toLowerCase() === "open_water"
        ? "open_water"
        : "pool",
    total_distance: total,
    blocks,
  };
  if (Number.isFinite(minutes) && minutes > 0) {
    swim.estimated_minutes = minutes;
  }
  if (Number.isFinite(rpe) && rpe >= 1 && rpe <= 10) {
    swim.target_rpe = rpe;
  }
  if (rationale) swim.rationale = rationale;

  const out: ProgramWorkout = {
    day,
    name: workout.name.trim() || `Session ${day}`,
    kind: SPORT_SWIM,
    exercises: [],
    swim,
  };
  if (workout.note?.trim()) out.note = workout.note.trim();
  return out;
}

/** True when any week already carries swim-shaped workouts. */
export function weeksLookLikeSwim(weeks: ProgramWeek[] | null | undefined): boolean {
  return (weeks ?? []).some((week) =>
    (week.workouts ?? []).some((workout) => isSwimWorkout(workout)),
  );
}
