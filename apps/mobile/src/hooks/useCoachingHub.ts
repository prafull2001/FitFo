import { useCallback, useEffect, useRef, useState } from "react";

import { getCoachingHub, type CoachingHubResponse } from "../lib/api";

interface UseCoachingHubResult {
  hub: CoachingHubResponse | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
  refetchAsync: () => Promise<void>;
}

/**
 * Loads the member Coach Hub payload. Returns an empty (non-error) hub when the
 * user has no token yet so the screen can fall back to its discovery state.
 */
export function useCoachingHub(accessToken: string | null): UseCoachingHubResult {
  const [hub, setHub] = useState<CoachingHubResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(accessToken));
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const hubRef = useRef<CoachingHubResponse | null>(null);

  useEffect(() => {
    hubRef.current = hub;
  }, [hub]);

  const refetch = useCallback(() => setNonce((n) => n + 1), []);

  const refetchAsync = useCallback(async () => {
    if (!accessToken) {
      setHub({ activeEntitlements: [], communities: [] });
      return;
    }
    setError(null);
    try {
      const data = await getCoachingHub(accessToken);
      setHub(data);
    } catch (e: unknown) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't load your coaching.");
    } finally {
      setLoading(false);
    }
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken) {
      setHub({ activeEntitlements: [] });
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    const isInitialLoad = hubRef.current === null;
    if (isInitialLoad) {
      setLoading(true);
    }
    setError(null);

    getCoachingHub(accessToken)
      .then((data) => {
        if (!cancelled) {
          setHub(data);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(e instanceof Error && e.message ? e.message : "Couldn't load your coaching.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [accessToken, nonce]);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    const id = setInterval(() => {
      getCoachingHub(accessToken)
        .then((data) => {
          if (!cancelled) setHub(data);
        })
        .catch(() => {
          // Keep the last good hub payload during background refresh failures.
        });
    }, 30000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [accessToken]);

  return { hub, loading, error, refetch, refetchAsync };
}
