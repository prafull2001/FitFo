import { useCallback, useEffect, useRef, useState } from "react";

import {
  disconnectWhoop,
  getWhoopStatus,
  getWhoopSummary,
  type WhoopSummary,
} from "../lib/api";
import { startWhoopConnect } from "../lib/whoopService";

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
  const [error, setError] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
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
      if (result === "error") {
        setError("Could not connect WHOOP. Please try again.");
      }
      return false;
    } catch {
      if (isMountedRef.current) {
        setError("Could not connect WHOOP. Please try again.");
      }
      return false;
    } finally {
      if (isMountedRef.current) {
        setIsConnecting(false);
      }
    }
  }, [accessToken, refresh]);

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
    isConnecting,
    isRefreshing,
    error,
    connect,
    disconnect,
    refresh,
  };
}
