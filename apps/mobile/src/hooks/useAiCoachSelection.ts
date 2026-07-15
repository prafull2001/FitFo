import { useCallback, useEffect, useState } from "react";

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
      setSelection(row);
    } catch (err) {
      const message =
        err instanceof AiCoachApiError ? err.message : "Could not load AI coach.";
      setError(message);
      setSelection(null);
    } finally {
      setLoading(false);
    }
  }, [accessToken, enabled]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return {
    selection,
    setSelection,
    loading,
    error,
    reload,
    hasSelection: Boolean(selection?.creator_id),
  };
}
