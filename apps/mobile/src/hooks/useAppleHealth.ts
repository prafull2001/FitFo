import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import {
  connectAppleHealth,
  disconnectAppleHealth,
  fetchRecentAppleHealthWorkouts,
  fetchTodayHealthSummary,
  getAppleHealthStatus,
  type AppleHealthDailySummary,
  type AppleHealthStatus,
  type AppleHealthWorkoutSummary,
} from "../lib/appleHealthService";

export type UseAppleHealthStatus = AppleHealthStatus | "loading";

/**
 * Connection state + reads for Apple Health. Safe to mount anywhere on any
 * platform: off-iOS it settles to "unavailable" without touching native code,
 * and the permission sheet only ever appears from an explicit connect() call.
 */
export function useAppleHealth() {
  const [status, setStatus] = useState<UseAppleHealthStatus>("loading");
  const [todaySummary, setTodaySummary] =
    useState<AppleHealthDailySummary | null>(null);
  const [recentWorkouts, setRecentWorkouts] = useState<
    AppleHealthWorkoutSummary[]
  >([]);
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

  const loadHealthData = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const [summary, workouts] = await Promise.all([
        fetchTodayHealthSummary(),
        fetchRecentAppleHealthWorkouts(7),
      ]);
      if (!isMountedRef.current) {
        return;
      }
      setTodaySummary(summary);
      setRecentWorkouts(workouts);
    } finally {
      if (isMountedRef.current) {
        setIsRefreshing(false);
      }
    }
  }, []);

  /** Re-check status; when connected, also refresh today's summary + workouts. */
  const refresh = useCallback(async () => {
    const nextStatus = await getAppleHealthStatus();
    if (!isMountedRef.current) {
      return;
    }
    setStatus(nextStatus);
    if (nextStatus === "connected") {
      await loadHealthData();
    } else {
      setTodaySummary(null);
      setRecentWorkouts([]);
    }
  }, [loadHealthData]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void refresh();
      }
    });
    return () => subscription.remove();
  }, [refresh]);

  /** Shows the HealthKit permission sheet; call only from a user action. */
  const connect = useCallback(async () => {
    setIsConnecting(true);
    setError(null);
    try {
      const result = await connectAppleHealth();
      if (!isMountedRef.current) {
        return false;
      }
      if (result.connected) {
        setStatus("connected");
        await loadHealthData();
        return true;
      }
      if (result.reason === "unsupported" || result.reason === "unavailable") {
        setStatus("unavailable");
        setError("Apple Health is not available on this device.");
      } else {
        setError("Could not open Apple Health permissions. Please try again.");
      }
      return false;
    } finally {
      if (isMountedRef.current) {
        setIsConnecting(false);
      }
    }
  }, [loadHealthData]);

  const disconnect = useCallback(async () => {
    await disconnectAppleHealth();
    if (!isMountedRef.current) {
      return;
    }
    setStatus("not_connected");
    setTodaySummary(null);
    setRecentWorkouts([]);
    setError(null);
  }, []);

  return {
    status,
    todaySummary,
    recentWorkouts,
    isConnecting,
    isRefreshing,
    error,
    connect,
    disconnect,
    refresh,
  };
}
