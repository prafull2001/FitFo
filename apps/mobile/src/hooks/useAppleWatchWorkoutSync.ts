import { useEffect, useRef, useState } from "react";

import type { ActiveSessionPreview } from "../types";
import { AppleWatchBridge } from "../lib/appleWatch/appleWatchBridge";
import type { AppleWatchLiveMetrics } from "../lib/appleWatch/protocol";
import {
  applyAppleWatchCommand,
  buildAppleWatchSnapshot,
} from "../lib/appleWatch/protocol";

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
  const [liveMetrics, setLiveMetrics] = useState<AppleWatchLiveMetrics | null>(
    null,
  );

  sessionRef.current = session;
  userIdRef.current = userId;
  callbacksRef.current = { onSessionChange, onFinish, onDiscard };

  useEffect(() => {
    void AppleWatchBridge.getStatus();
    return AppleWatchBridge.subscribe((event) => {
      if (event.kind === "metrics") {
        const current = sessionRef.current;
        if (!current) return;
        const currentSessionId = watchSessionId(current, userIdRef.current);
        if (event.metrics.sessionId !== currentSessionId) return;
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
      const current = sessionRef.current;
      if (!current) return;
      const currentSessionId = watchSessionId(current, userIdRef.current);
      const command = event.command;
      if (command.sessionId !== currentSessionId) return;

      if (processedMessageIdsRef.current.has(command.messageId)) {
        void AppleWatchBridge.acknowledgeCommand(
          command.messageId,
          revisionRef.current,
        );
        return;
      }
      processedMessageIdsRef.current.add(command.messageId);
      if (processedMessageIdsRef.current.size > 500) {
        const oldest = processedMessageIdsRef.current.values().next().value;
        if (typeof oldest === "string") processedMessageIdsRef.current.delete(oldest);
      }

      const result = applyAppleWatchCommand(current, command);
      if (!result.applied) return;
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
      }
    });
  }, []);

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
  }, [session, userId]);

  return liveMetrics;
}
