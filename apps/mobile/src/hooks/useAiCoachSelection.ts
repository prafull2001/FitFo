import { useCallback, useEffect, useRef, useState } from "react";

import {
  AiCoachApiError,
  AiCoachSelection,
  fetchAiCoachSelection,
} from "../lib/aiCoach";

export function useAiCoachSelection(
  accessToken: string | null | undefined,
  enabled = true,
) {
  const [selection, setSelection] = useState<AiCoachSelection | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  const reload = useCallback(async () => {
    if (!enabled || !accessToken) {
      setSelection(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const row = await fetchAiCoachSelection(accessToken);
      if (mountedRef.current) setSelection(row);
    } catch (err) {
      const message =
        err instanceof AiCoachApiError ? err.message : "Could not load AI coach.";
      if (mountedRef.current) {
        setError(message);
        setSelection(null);
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [accessToken, enabled]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  return {
    selection,
    setSelection,
    loading,
    error,
    reload,
    hasSelection: Boolean(selection?.creator_id),
  };
}
