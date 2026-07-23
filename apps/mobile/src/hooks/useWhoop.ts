import { useCallback, useEffect, useRef, useState } from "react";

import {
  disconnectWhoop,
  getWhoopAvailability,
  getWhoopStatus,
  getWhoopSummary,
  type WhoopSummary,
} from "../lib/api";
import { startWhoopConnect, WhoopConnectError } from "../lib/whoopService";

export type UseWhoopStatus = "loading" | "connected" | "not_connected";

/**
 * Connection state + latest Recovery/Sleep/Strain for WHOOP. Mirrors
 * useAppleHealth, but WHOOP is server-side: every call is an authenticated
 * request, so a null accessToken settles to "not_connected".
 */
export function useWhoop(accessToken: string | null) {
  const [status, setStatus] = useState<UseWhoopStatus>("loading");
  const [summary, setSummary] = useState<WhoopSummary | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isAvailable, setIsAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getWhoopAvailability()
      .then((available) => {
        if (!cancelled && isMountedRef.current) {
          setIsAvailable(available);
        }
      })
      .catch(() => {
        if (!cancelled && isMountedRef.current) {
          setIsAvailable(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!accessToken) {
      setStatus("not_connected");
      setSummary(null);
      return;
    }
    setIsRefreshing(true);
    try {
      const statusResult = await getWhoopStatus(accessToken);
      if (!isMountedRef.current) {
        return;
      }
      if (!statusResult.connected) {
        setStatus("not_connected");
        setSummary(null);
        return;
      }
      setStatus("connected");
      const summaryResult = await getWhoopSummary(accessToken);
      if (isMountedRef.current) {
        setSummary(summaryResult);
      }
    } catch {
      if (isMountedRef.current) {
        // A failed status check shouldn't strand the UI on "loading".
        setStatus("not_connected");
      }
    } finally {
      if (isMountedRef.current) {
        setIsRefreshing(false);
      }
    }
  }, [accessToken]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Opens the WHOOP consent browser; call only from a user action. */
  const connect = useCallback(async () => {
    if (!accessToken) {
      return false;
    }
    if (!isAvailable) {
      setError("WHOOP linking isn't available yet. Check back soon.");
      return false;
    }
    setIsConnecting(true);
    setError(null);
    try {
      const result = await startWhoopConnect(accessToken);
      if (!isMountedRef.current) {
        return false;
      }
      if (result === "connected") {
        await refresh();
        return true;
      }
      return false;
    } catch (error) {
      if (!isMountedRef.current) {
        return false;
      }
      if (error instanceof WhoopConnectError) {
        setError(error.message);
      } else {
        setError("Could not connect WHOOP. Please try again.");
      }
      return false;
    } finally {
      if (isMountedRef.current) {
        setIsConnecting(false);
      }
    }
  }, [accessToken, isAvailable, refresh]);

  const disconnect = useCallback(async () => {
    if (!accessToken) {
      return;
    }
    await disconnectWhoop(accessToken);
    if (!isMountedRef.current) {
      return;
    }
    setStatus("not_connected");
    setSummary(null);
    setError(null);
  }, [accessToken]);

  return {
    status,
    summary,
    isAvailable,
    isConnecting,
    isRefreshing,
    error,
    connect,
    disconnect,
    refresh,
  };
}
