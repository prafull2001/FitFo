import { useCallback, useEffect, useRef, useState } from "react";

import { getCoachingHub, type CoachingHubResponse } from "../lib/api";
import {
  readCachedCoachingHub,
  writeCachedCoachingHub,
} from "../lib/coachingHubStorage";

interface UseCoachingHubResult {
  hub: CoachingHubResponse | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
  refetchAsync: () => Promise<void>;
}

const EMPTY_HUB: CoachingHubResponse = { activeEntitlements: [], communities: [] };

/**
 * Loads the member Coach Hub payload. Returns an empty (non-error) hub when the
 * user has no token yet so the screen can fall back to its discovery state.
 */
export function useCoachingHub(
  accessToken: string | null,
  userId?: string | null,
): UseCoachingHubResult {
  const [hub, setHub] = useState<CoachingHubResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(accessToken));
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const hubRef = useRef<CoachingHubResponse | null>(null);
  const cacheUserIdRef = useRef<string | null>(null);
  cacheUserIdRef.current = userId?.trim() || null;

  useEffect(() => {
    hubRef.current = hub;
  }, [hub]);

  const refetch = useCallback(() => setNonce((n) => n + 1), []);

  const persistHub = useCallback((data: CoachingHubResponse) => {
    const cacheUserId = cacheUserIdRef.current;
    if (cacheUserId) {
      void writeCachedCoachingHub(cacheUserId, data);
    }
  }, []);

  const refetchAsync = useCallback(async () => {
    if (!accessToken) {
      setHub(EMPTY_HUB);
      return;
    }
    setError(null);
    try {
      const data = await getCoachingHub(accessToken);
      setHub(data);
      persistHub(data);
    } catch (e: unknown) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't load your coaching.");
    } finally {
      setLoading(false);
    }
  }, [accessToken, persistHub]);

  useEffect(() => {
    const cacheUserId = cacheUserIdRef.current;
    if (!cacheUserId || hubRef.current !== null) {
      return;
    }
    let cancelled = false;
    void readCachedCoachingHub(cacheUserId).then((cached) => {
      if (!cancelled && cached && hubRef.current === null) {
        setHub(cached);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    if (!accessToken) {
      setHub(EMPTY_HUB);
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
          persistHub(data);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(e instanceof Error && e.message ? e.message : "Couldn't load your coaching.");
          if (hubRef.current === null) {
            setHub(EMPTY_HUB);
          }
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
  }, [accessToken, nonce, persistHub]);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    const id = setInterval(() => {
      getCoachingHub(accessToken)
        .then((data) => {
          if (!cancelled) {
            setHub(data);
            persistHub(data);
          }
        })
        .catch(() => {
          // Keep the last good hub payload during background refresh failures.
        });
    }, 30000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [accessToken, persistHub]);

  return { hub, loading, error, refetch, refetchAsync };
}
