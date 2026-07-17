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

function watchSessionId(session: ActiveSessionPreview, userId: string | null): string {
  return `${userId?.trim() || "local"}:${session.startedAt}`;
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
        void callbacksRef.current.onFinish(result.session);
      } else if (result.discardRequested) {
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
      if (previousSessionId) void AppleWatchBridge.clearWorkout(previousSessionId);
      return;
    }

    const sessionId = watchSessionId(session, userId);
    if (activeSessionIdRef.current !== sessionId) {
      activeSessionIdRef.current = sessionId;
      revisionRef.current = 1;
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
