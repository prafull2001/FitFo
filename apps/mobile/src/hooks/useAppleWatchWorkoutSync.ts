import { useCallback, useEffect, useRef, useState } from "react";

import type { ActiveSessionPreview } from "../types";
import { AppleWatchBridge } from "../lib/appleWatch/appleWatchBridge";
import type {
  AppleWatchLiveMetrics,
  AppleWatchWorkoutCommand,
} from "../lib/appleWatch/protocol";
import {
  applyAppleWatchCommand,
  buildAppleWatchSnapshot,
} from "../lib/appleWatch/protocol";
import { monotonicNowMs } from "../lib/monotonicClock";

interface UseAppleWatchWorkoutSyncInput {
  session: ActiveSessionPreview | null;
  userId: string | null;
  onSessionChange: (session: ActiveSessionPreview) => void;
  onFinish: (session: ActiveSessionPreview) => void | Promise<void>;
  onDiscard: () => void;
}

export function appleWatchSessionIdFor(
  userId: string | null,
  startedAt: number,
): string {
  return `${userId?.trim() || "local"}:${startedAt}`;
}

function watchSessionId(session: ActiveSessionPreview, userId: string | null): string {
  return appleWatchSessionIdFor(userId, session.startedAt);
}

/**
 * Why a session ended, keyed by watch sessionId. The watch uses this to decide
 * whether to SAVE its HealthKit recording ("finished") or discard it — without
 * it, finishing on the phone silently destroyed the watch's workout data.
 */
const sessionOutcomes = new Map<string, "finished" | "discarded">();

export function markAppleWatchSessionOutcome(
  sessionId: string,
  outcome: "finished" | "discarded",
): void {
  sessionOutcomes.set(sessionId, outcome);
  if (sessionOutcomes.size > 8) {
    const oldest = sessionOutcomes.keys().next().value;
    if (typeof oldest === "string") sessionOutcomes.delete(oldest);
  }
}

/**
 * Keeps the embedded Watch companion synchronized with the React Native
 * session. The native layer chooses immediate vs durable WatchConnectivity
 * delivery; this hook only applies validated, deduplicated domain commands.
 */
export function useAppleWatchWorkoutSync({
  session,
  userId,
  onSessionChange,
  onFinish,
  onDiscard,
}: UseAppleWatchWorkoutSyncInput): AppleWatchLiveMetrics | null {
  const sessionRef = useRef(session);
  const userIdRef = useRef(userId);
  const revisionRef = useRef(0);
  const activeSessionIdRef = useRef<string | null>(null);
  const processedMessageIdsRef = useRef(new Set<string>());
  const callbacksRef = useRef({ onSessionChange, onFinish, onDiscard });
  /**
   * Commands that arrived before their session existed on this side — on a
   * cold launch the JS listener attaches (draining the native buffer) well
   * before auth + AsyncStorage restore the active session, so a watch-side
   * finish delivered in that window must wait here, not be dropped.
   */
  const pendingCommandsRef = useRef<AppleWatchWorkoutCommand[]>([]);
  const [liveMetrics, setLiveMetrics] = useState<AppleWatchLiveMetrics | null>(
    null,
  );

  sessionRef.current = session;
  userIdRef.current = userId;
  callbacksRef.current = { onSessionChange, onFinish, onDiscard };

  /**
   * Applies a command against the live session. Returns false when there is
   * nothing to apply it to yet (no session, or the sessionId doesn't match the
   * current session/user) — the caller keeps it pending for replay.
   */
  const applyCommand = useCallback((command: AppleWatchWorkoutCommand): boolean => {
    const current = sessionRef.current;
    if (!current) return false;
    const currentSessionId = watchSessionId(current, userIdRef.current);
    if (command.sessionId !== currentSessionId) return false;

    if (processedMessageIdsRef.current.has(command.messageId)) {
      void AppleWatchBridge.acknowledgeCommand(
        command.messageId,
        revisionRef.current,
      );
      return true;
    }
    processedMessageIdsRef.current.add(command.messageId);
    if (processedMessageIdsRef.current.size > 500) {
      const oldest = processedMessageIdsRef.current.values().next().value;
      if (typeof oldest === "string") processedMessageIdsRef.current.delete(oldest);
    }

    // Re-base watch rest deadlines onto the phone's in-session clock at
    // receipt — the watch's wall clock is a third time domain the timers
    // must not mix. wallNowMs lets stale queued replays expire naturally.
    const result = applyAppleWatchCommand(current, command, {
      nowMs: monotonicNowMs(),
      wallNowMs: Date.now(),
    });
    if (!result.applied) return true;
    revisionRef.current = Math.max(revisionRef.current + 1, command.revision + 1);
    sessionRef.current = result.session;
    void AppleWatchBridge.acknowledgeCommand(
      command.messageId,
      revisionRef.current,
    );

    if (result.finishRequested) {
      markAppleWatchSessionOutcome(currentSessionId, "finished");
      void callbacksRef.current.onFinish(result.session);
    } else if (result.discardRequested) {
      markAppleWatchSessionOutcome(currentSessionId, "discarded");
      callbacksRef.current.onDiscard();
    } else {
      callbacksRef.current.onSessionChange(result.session);
      // Push immediately so the watch advances without waiting for React to
      // re-render and fire the session effect (Bluetooth / Wi-Fi path).
      void AppleWatchBridge.updateSnapshot(
        buildAppleWatchSnapshot({
          session: result.session,
          sessionId: currentSessionId,
          revision: revisionRef.current,
          ownership: result.session.appleHealthWorkoutOwner ?? "iphone",
          restEndAtMs: result.restEndAtMs ?? result.session.restEndAtMs ?? null,
        }),
      );
    }
    return true;
  }, []);

  const stashPendingCommand = useCallback(
    (command: AppleWatchWorkoutCommand) => {
      const pending = pendingCommandsRef.current;
      if (pending.some((entry) => entry.messageId === command.messageId)) return;
      pending.push(command);
      if (pending.length > 64) pending.shift();
    },
    [],
  );

  useEffect(() => {
    void AppleWatchBridge.getStatus();
    return AppleWatchBridge.subscribe((event) => {
      if (event.kind === "metrics") {
        const current = sessionRef.current;
        if (!current) return;
        const currentSessionId = watchSessionId(current, userIdRef.current);
        if (event.metrics.sessionId !== currentSessionId) return;
        // Live metrics mean the watch started its HKWorkoutSession — flip
        // ownership immediately so a fast phone-side finish cannot duplicate
        // the HealthKit workout before watch_workout_started arrives.
        if (current.appleHealthWorkoutOwner !== "watch") {
          const nextSession: ActiveSessionPreview = {
            ...current,
            appleHealthWorkoutOwner: "watch",
          };
          sessionRef.current = nextSession;
          callbacksRef.current.onSessionChange(nextSession);
        }
        setLiveMetrics(event.metrics);
        return;
      }
      // A snapshot pushed while WCSession was still activating (or the watch
      // unpaired) is silently dropped — re-push when the link comes up so the
      // watch learns about the workout without waiting for the next mutation.
      if (
        event.kind === "activation" ||
        (event.kind === "reachability" && event.reachable)
      ) {
        const current = sessionRef.current;
        if (!current) return;
        revisionRef.current += 1;
        void AppleWatchBridge.updateSnapshot(
          buildAppleWatchSnapshot({
            session: current,
            sessionId: watchSessionId(current, userIdRef.current),
            revision: revisionRef.current,
            ownership: current.appleHealthWorkoutOwner ?? "iphone",
            restEndAtMs: current.restEndAtMs ?? null,
          }),
        );
        return;
      }
      if (event.kind !== "command") return;
      if (!applyCommand(event.command)) {
        stashPendingCommand(event.command);
      }
    });
  }, [applyCommand, stashPendingCommand]);

  useEffect(() => {
    if (!session) {
      const previousSessionId = activeSessionIdRef.current;
      activeSessionIdRef.current = null;
      revisionRef.current = 0;
      processedMessageIdsRef.current.clear();
      setLiveMetrics(null);
      if (previousSessionId) {
        const outcome = sessionOutcomes.get(previousSessionId) ?? null;
        sessionOutcomes.delete(previousSessionId);
        void AppleWatchBridge.clearWorkout(previousSessionId, outcome);
      }
      return;
    }

    const sessionId = watchSessionId(session, userId);
    if (activeSessionIdRef.current !== sessionId) {
      activeSessionIdRef.current = sessionId;
      // Wall-clock seed: the watch persists the last revision it accepted per
      // session, so an app relaunch restarting at 1 would have every phone
      // snapshot rejected as stale until ~N mutations happened.
      revisionRef.current = Math.max(revisionRef.current + 1, Date.now());
      processedMessageIdsRef.current.clear();
      setLiveMetrics(null);
    } else {
      revisionRef.current += 1;
    }

    void AppleWatchBridge.updateSnapshot(
      buildAppleWatchSnapshot({
        session,
        sessionId,
        revision: revisionRef.current,
        ownership: session.appleHealthWorkoutOwner ?? "iphone",
        restEndAtMs: session.restEndAtMs ?? null,
      }),
    );

    // Replay commands the watch sent before this session hydrated (cold
    // launch, or the user id resolving after restore changed the sessionId).
    const pending = pendingCommandsRef.current;
    if (pending.length > 0) {
      pendingCommandsRef.current = pending.filter(
        (command) => command.sessionId !== sessionId,
      );
      for (const command of pending) {
        if (command.sessionId === sessionId) applyCommand(command);
      }
    }
  }, [session, userId, applyCommand]);

  return liveMetrics;
}
