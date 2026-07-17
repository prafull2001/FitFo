import { useCallback, useEffect, useRef, useState } from "react";

import {
  fetchWorkoutGroup,
  postWorkoutGroupMessage,
  updateWorkoutGroupPresence,
} from "../lib/api";
import { buildActiveWorkoutPresencePayload } from "../lib/activeWorkoutPresence";
import type {
  ActiveSessionPreview,
  WorkoutGroupResponse,
} from "../types";

const GROUP_POLL_MS = 3_000;
const GROUP_PRESENCE_MS = 12_000;

export function useWorkoutGroup(options: {
  accessToken: string | null;
  groupId: string | null;
  session: ActiveSessionPreview | null;
  userId?: string | null;
  enabled?: boolean;
}) {
  const { accessToken, groupId, session, userId = null, enabled = true } = options;
  const [group, setGroup] = useState<WorkoutGroupResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const fetchedAtRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!accessToken || !groupId || !enabled) {
      setGroup(null);
      return;
    }
    try {
      const next = await fetchWorkoutGroup(accessToken, groupId);
      fetchedAtRef.current = Date.now();
      setGroup(next);
      setError(null);
    } catch (refreshError) {
      setError(
        refreshError instanceof Error
          ? refreshError.message
          : "Unable to load group workout.",
      );
    }
  }, [accessToken, enabled, groupId]);

  useEffect(() => {
    if (!accessToken || !groupId || !enabled) {
      setGroup(null);
      return;
    }

    void refresh();
    const intervalId = setInterval(() => {
      void refresh();
    }, GROUP_POLL_MS);
    return () => clearInterval(intervalId);
  }, [accessToken, enabled, groupId, refresh]);

  const sessionRef = useRef(session);
  sessionRef.current = session;

  useEffect(() => {
    if (!accessToken || !groupId || !enabled) {
      return;
    }

    const syncPresence = () => {
      const currentSession = sessionRef.current;
      if (!currentSession) {
        return;
      }
      const payload = buildActiveWorkoutPresencePayload(currentSession);
      void updateWorkoutGroupPresence(accessToken, groupId, {
        current_exercise_name: payload.current_exercise_name ?? null,
        current_set_number: payload.current_set_number ?? null,
        completed_set_count: payload.completed_set_count,
        total_set_count: payload.total_set_count,
        is_paused: payload.is_paused,
      });
    };

    syncPresence();
    const intervalId = setInterval(syncPresence, GROUP_PRESENCE_MS);
    return () => clearInterval(intervalId);
  }, [accessToken, enabled, groupId]);

  const sendMessage = useCallback(
    async (body: string) => {
      if (!accessToken || !groupId) {
        throw new Error("Sign in to chat.");
      }
      setIsSending(true);
      try {
        await postWorkoutGroupMessage(accessToken, groupId, body);
        await refresh();
      } finally {
        setIsSending(false);
      }
    },
    [accessToken, groupId, refresh],
  );

  return {
    group,
    error,
    isSending,
    refresh,
    sendMessage,
    viewerUserId: userId,
  };
}
