import type {
  ActiveExercisePreview,
  ActiveSessionPreview,
  ActiveSetPreview,
} from "../../types";

export const APPLE_WATCH_PROTOCOL_VERSION = 1 as const;

export type AppleWatchWorkoutOwnership = "iphone" | "watch";

export interface AppleWatchEnvelope<TType extends string, TPayload> {
  protocolVersion: typeof APPLE_WATCH_PROTOCOL_VERSION;
  messageId: string;
  sessionId: string;
  revision: number;
  sentAtMs: number;
  type: TType;
  payload: TPayload;
}

export interface AppleWatchSetSnapshot {
  id: string;
  label: string;
  targetReps: number | null;
  targetDurationSec: number | null;
  loggedWeight: string;
  loggedReps: string;
  rir: string | null;
  weightUnit: "lb" | "kg";
  completed: boolean;
  skipped: boolean;
  side: "left" | "right" | null;
}

export interface AppleWatchExerciseSnapshot {
  id: string;
  name: string;
  notes: string | null;
  restSeconds: number | null;
  sets: AppleWatchSetSnapshot[];
}

export interface AppleWatchWorkoutSnapshot {
  protocolVersion: typeof APPLE_WATCH_PROTOCOL_VERSION;
  sessionId: string;
  revision: number;
  ownership: AppleWatchWorkoutOwnership;
  title: string;
  startedAtMs: number;
  pausedAtMs: number | null;
  pausedAccumulatorMs: number;
  restEndAtMs: number | null;
  currentExerciseId: string | null;
  currentSetId: string | null;
  exercises: AppleWatchExerciseSnapshot[];
}

export type AppleWatchWorkoutCommand =
  | AppleWatchEnvelope<"watch_workout_started", { occurredAtMs: number }>
  | AppleWatchEnvelope<"set_logged", {
      exerciseId: string;
      setId: string;
      loggedWeight: string;
      loggedReps: string;
      rir?: string | null;
      weightUnit: "lb" | "kg";
    }>
  | AppleWatchEnvelope<"set_skipped", { exerciseId: string; setId: string }>
  | AppleWatchEnvelope<"set_added", { exerciseId: string }>
  | AppleWatchEnvelope<"set_removed", { exerciseId: string }>
  | AppleWatchEnvelope<"workout_paused", { occurredAtMs: number }>
  | AppleWatchEnvelope<"workout_resumed", { occurredAtMs: number }>
  | AppleWatchEnvelope<"rest_adjusted", { restEndAtMs?: number | null }>
  | AppleWatchEnvelope<"workout_finished", {
      occurredAtMs: number;
      averageHeartRateBpm?: number | null;
      maxHeartRateBpm?: number | null;
      activeCaloriesKcal?: number | null;
    }>
  | AppleWatchEnvelope<"workout_discarded", { occurredAtMs: number }>;

export interface AppleWatchLiveMetrics {
  sessionId: string;
  heartRateBpm: number;
  activeCaloriesKcal: number;
  averageHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
}

export type AppleWatchBridgeEvent =
  | { kind: "command"; command: AppleWatchWorkoutCommand }
  | { kind: "metrics"; metrics: AppleWatchLiveMetrics }
  | { kind: "reachability"; reachable: boolean }
  | { kind: "activation"; activated: boolean; paired: boolean; installed: boolean }
  | { kind: "error"; code: string; message: string };

export interface ApplyAppleWatchCommandResult {
  session: ActiveSessionPreview;
  applied: boolean;
  finishRequested: boolean;
  discardRequested: boolean;
  restEndAtMs: number | null | undefined;
}

function cloneSession(session: ActiveSessionPreview): ActiveSessionPreview {
  return {
    ...session,
    exercises: session.exercises.map((exercise) => ({
      ...exercise,
      sets: exercise.sets.map((set) => ({ ...set })),
    })),
  };
}

function findExercise(
  exercises: ActiveExercisePreview[],
  exerciseId: string,
): ActiveExercisePreview | null {
  return exercises.find((exercise) => exercise.id === exerciseId) ?? null;
}

function findSet(
  exercise: ActiveExercisePreview,
  setId: string,
): ActiveSetPreview | null {
  return exercise.sets.find((set) => set.id === setId) ?? null;
}

function nextSetId(exercise: ActiveExercisePreview, messageId: string): string {
  return `s-${exercise.id}-watch-${messageId}`;
}

/**
 * Applies a watch command without depending on React or native modules.
 * Commands are intentionally idempotent: replaying a log/skip/pause/resume
 * message leaves the same durable session state.
 */
export function applyAppleWatchCommand(
  session: ActiveSessionPreview,
  command: AppleWatchWorkoutCommand,
  options?: {
    /**
     * Phone-side "now" (the session's monotonic clock) at command receipt.
     * Watch timestamps live on the WATCH's wall clock — a third time domain.
     * When provided, forward-looking rest deadlines are re-based onto the
     * phone clock (discounted by how stale the command is, per wallNowMs) so
     * they agree with every other in-session timer. Pause/resume deltas stay
     * in the watch's own domain — occurredAtMs pairs are internally
     * consistent and stay correct even when a queued command replays hours
     * later. Without options (tests, replays) watch stamps pass through
     * unchanged.
     */
    nowMs?: number;
    /** Phone wall-clock at receipt; used to estimate command staleness. */
    wallNowMs?: number;
  },
): ApplyAppleWatchCommandResult {
  const next = cloneSession(session);
  const receivedAtMs = options?.nowMs ?? command.sentAtMs;
  // How long ago the watch sent this (cross-clock, so only trustworthy at
  // minute granularity — exactly what stale-replay detection needs).
  const stalenessMs =
    options?.nowMs != null
      ? Math.max(0, (options.wallNowMs ?? command.sentAtMs) - command.sentAtMs)
      : 0;
  const rebasedRestEndAtMs = (remainingMs: number): number | null => {
    const left = remainingMs - stalenessMs;
    return left > 0 ? receivedAtMs + left : null;
  };
  let applied = false;
  let finishRequested = false;
  let discardRequested = false;
  let restEndAtMs: number | null | undefined;

  switch (command.type) {
    case "watch_workout_started":
      next.appleHealthWorkoutOwner = "watch";
      applied = true;
      break;
    case "set_logged": {
      const exercise = findExercise(next.exercises, command.payload.exerciseId);
      const set = exercise ? findSet(exercise, command.payload.setId) : null;
      if (!set) break;
      Object.assign(set, {
        loggedWeight: command.payload.loggedWeight,
        loggedReps: command.payload.loggedReps,
        rir: command.payload.rir ?? null,
        weightUnit: command.payload.weightUnit,
        completed: true,
        skipped: false,
      });
      const restSeconds = Math.max(
        0,
        exercise?.restSeconds ?? next.averageRestSeconds ?? 90,
      );
      restEndAtMs = restSeconds > 0
        ? rebasedRestEndAtMs(restSeconds * 1_000)
        : null;
      next.restEndAtMs = restEndAtMs;
      applied = true;
      break;
    }
    case "set_skipped": {
      const exercise = findExercise(next.exercises, command.payload.exerciseId);
      const set = exercise ? findSet(exercise, command.payload.setId) : null;
      if (!set) break;
      set.completed = false;
      set.skipped = true;
      const restSeconds = Math.max(
        0,
        exercise?.restSeconds ?? next.averageRestSeconds ?? 90,
      );
      restEndAtMs = restSeconds > 0
        ? rebasedRestEndAtMs(restSeconds * 1_000)
        : null;
      next.restEndAtMs = restEndAtMs;
      applied = true;
      break;
    }
    case "set_added": {
      const exercise = findExercise(next.exercises, command.payload.exerciseId);
      if (!exercise) break;
      const addedSetId = nextSetId(exercise, command.messageId);
      if (exercise.sets.some((set) => set.id === addedSetId)) {
        applied = true;
        break;
      }
      const template = exercise.sets.at(-1);
      exercise.sets.push({
        id: addedSetId,
        label: `Set ${exercise.sets.length + 1}`,
        targetReps: template?.targetReps ?? null,
        targetDurationSec: template?.targetDurationSec ?? null,
        loggedWeight: "",
        loggedReps: "",
        rir: "",
        weightUnit: template?.weightUnit ?? "lb",
        completed: false,
      });
      applied = true;
      break;
    }
    case "set_removed": {
      const exercise = findExercise(next.exercises, command.payload.exerciseId);
      if (!exercise || exercise.sets.length <= 1) break;
      const last = exercise.sets.at(-1);
      if (!last || last.completed || last.skipped) break;
      exercise.sets.pop();
      applied = true;
      break;
    }
    case "workout_paused": {
      if (next.workoutPausedAtWallMs == null) {
        // Deliberately the WATCH's stamp: pause/resume deltas are computed
        // occurredAt-vs-occurredAt, which stays correct even when a queued
        // pair replays hours later (receipt-time stamps would collapse the
        // real pause duration to ~0).
        next.workoutPausedAtWallMs = command.payload.occurredAtMs;
      }
      applied = true;
      break;
    }
    case "workout_resumed": {
      if (next.workoutPausedAtWallMs != null) {
        next.workoutPausedAccumulatorMs =
          (next.workoutPausedAccumulatorMs ?? 0) +
          Math.max(0, command.payload.occurredAtMs - next.workoutPausedAtWallMs);
        if (next.restEndAtMs != null) {
          next.restEndAtMs += Math.max(
            0,
            command.payload.occurredAtMs - next.workoutPausedAtWallMs,
          );
        }
        next.workoutPausedAtWallMs = null;
      }
      applied = true;
      break;
    }
    case "rest_adjusted": {
      const watchEndAtMs = command.payload.restEndAtMs ?? null;
      // The watch computed this deadline on ITS clock. Carry the remaining
      // duration (watch end − watch send, skew-free) over to the phone clock,
      // discounted by staleness, so watch↔phone skew never stretches the rest
      // and a stale replay never resurrects an expired one.
      restEndAtMs =
        watchEndAtMs != null
          ? rebasedRestEndAtMs(Math.max(0, watchEndAtMs - command.sentAtMs))
          : null;
      next.restEndAtMs = restEndAtMs;
      applied = true;
      break;
    }
    case "workout_finished":
      // Preserve the watch's sensor summary so the finish flow can use real
      // measurements instead of estimates.
      next.watchMetrics = {
        averageHeartRateBpm: command.payload.averageHeartRateBpm ?? null,
        maxHeartRateBpm: command.payload.maxHeartRateBpm ?? null,
        activeCaloriesKcal: command.payload.activeCaloriesKcal ?? null,
      };
      // The command may replay hours after the fact (queued while the phone
      // app was dead) — keep the real finish time for duration math.
      next.watchFinishedAtMs = command.payload.occurredAtMs;
      finishRequested = true;
      applied = true;
      break;
    case "workout_discarded":
      discardRequested = true;
      applied = true;
      break;
  }

  return {
    session: next,
    applied,
    finishRequested,
    discardRequested,
    restEndAtMs,
  };
}

export function buildAppleWatchSnapshot(input: {
  session: ActiveSessionPreview;
  sessionId: string;
  revision: number;
  ownership?: AppleWatchWorkoutOwnership;
  restEndAtMs?: number | null;
}): AppleWatchWorkoutSnapshot {
  const current = input.session.exercises
    .flatMap((exercise) =>
      exercise.sets.map((set) => ({ exerciseId: exercise.id, set })),
    )
    .find(({ set }) => !set.completed && !set.skipped);

  return {
    protocolVersion: APPLE_WATCH_PROTOCOL_VERSION,
    sessionId: input.sessionId,
    revision: input.revision,
    ownership: input.ownership ?? "iphone",
    title: input.session.title,
    startedAtMs: input.session.startedAt,
    pausedAtMs: input.session.workoutPausedAtWallMs ?? null,
    pausedAccumulatorMs: input.session.workoutPausedAccumulatorMs ?? 0,
    restEndAtMs: input.restEndAtMs ?? input.session.restEndAtMs ?? null,
    currentExerciseId: current?.exerciseId ?? null,
    currentSetId: current?.set.id ?? null,
    exercises: input.session.exercises.map((exercise) => ({
      id: exercise.id,
      name: exercise.name,
      notes: exercise.notes,
      restSeconds: exercise.restSeconds,
      sets: exercise.sets.map((set) => ({
        id: set.id,
        label: set.label,
        targetReps: set.targetReps,
        targetDurationSec: set.targetDurationSec,
        loggedWeight: set.loggedWeight,
        loggedReps: set.loggedReps,
        rir: set.rir ?? null,
        weightUnit: set.weightUnit ?? "lb",
        completed: set.completed,
        skipped: set.skipped ?? false,
        side: set.side ?? null,
      })),
    })),
  };
}

export function isAppleWatchLiveMetrics(
  value: unknown,
): value is AppleWatchLiveMetrics {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  const optionalFinite = (key: string) =>
    candidate[key] == null ||
    (typeof candidate[key] === "number" && Number.isFinite(candidate[key]));
  return (
    typeof candidate.sessionId === "string" &&
    Boolean(candidate.sessionId) &&
    typeof candidate.heartRateBpm === "number" &&
    Number.isFinite(candidate.heartRateBpm) &&
    typeof candidate.activeCaloriesKcal === "number" &&
    Number.isFinite(candidate.activeCaloriesKcal) &&
    optionalFinite("averageHeartRateBpm") &&
    optionalFinite("maxHeartRateBpm")
  );
}

export function isAppleWatchWorkoutCommand(
  value: unknown,
): value is AppleWatchWorkoutCommand {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  const payload = candidate.payload;
  if (
    candidate.protocolVersion !== APPLE_WATCH_PROTOCOL_VERSION ||
    typeof candidate.messageId !== "string" ||
    !candidate.messageId ||
    typeof candidate.sessionId !== "string" ||
    !candidate.sessionId ||
    typeof candidate.revision !== "number" ||
    !Number.isFinite(candidate.revision) ||
    typeof candidate.sentAtMs !== "number" ||
    !Number.isFinite(candidate.sentAtMs) ||
    !payload ||
    typeof payload !== "object"
  ) {
    return false;
  }

  const body = payload as Record<string, unknown>;
  const isString = (key: string) => typeof body[key] === "string";
  const isOccurredAt = () =>
    typeof body.occurredAtMs === "number" &&
    Number.isFinite(body.occurredAtMs);

  switch (candidate.type) {
    case "watch_workout_started":
    case "workout_paused":
    case "workout_resumed":
    case "workout_discarded":
      return isOccurredAt();
    case "workout_finished":
      return (
        isOccurredAt() &&
        (body.averageHeartRateBpm == null ||
          (typeof body.averageHeartRateBpm === "number" &&
            Number.isFinite(body.averageHeartRateBpm))) &&
        (body.maxHeartRateBpm == null ||
          (typeof body.maxHeartRateBpm === "number" &&
            Number.isFinite(body.maxHeartRateBpm))) &&
        (body.activeCaloriesKcal == null ||
          (typeof body.activeCaloriesKcal === "number" &&
            Number.isFinite(body.activeCaloriesKcal)))
      );
    case "set_logged":
      return (
        isString("exerciseId") &&
        isString("setId") &&
        isString("loggedWeight") &&
        isString("loggedReps") &&
        (body.rir == null || typeof body.rir === "string") &&
        (body.weightUnit === "lb" || body.weightUnit === "kg")
      );
    case "set_skipped":
      return isString("exerciseId") && isString("setId");
    case "set_added":
    case "set_removed":
      return isString("exerciseId");
    case "rest_adjusted":
      // WatchConnectivity cannot transport null (NSNull is not a plist type),
      // so an omitted key is the wire encoding of "rest cleared".
      return (
        body.restEndAtMs == null ||
        (typeof body.restEndAtMs === "number" &&
          Number.isFinite(body.restEndAtMs))
      );
    default:
      return false;
  }
}
