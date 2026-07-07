import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";

import { useEntitlements } from "../context/EntitlementsContext";
import {
  connectCalendarSync,
  disconnectCalendarSync,
  ensureCalendarPermission,
  getCalendarAccessState,
  getCalendarAddMode,
  getCalendarSyncStatus,
  getSecondaryCalendarId,
  getSelectedCalendarId,
  getSelectedCalendarName,
  getSelectedCalendarSummary,
  listWritableCalendars,
  openCalendarAccountSettings,
  openCalendarPermissionSettings,
  setCalendarAddMode,
  setSecondaryCalendarId,
  setSelectedCalendarId,
  type CalendarAccessState,
  type CalendarAddMode,
  type CalendarSyncStatus,
  type WritableCalendarOption,
} from "../lib/calendarSyncService";

export type UseCalendarSyncStatus = CalendarSyncStatus | "loading";

export function useCalendarSync() {
  const { isPro } = useEntitlements();
  const [status, setStatus] = useState<UseCalendarSyncStatus>("loading");
  const [calendarName, setCalendarName] = useState<string | null>(null);
  const [calendarSummary, setCalendarSummary] = useState<string | null>(null);
  const [addMode, setAddModeState] = useState<CalendarAddMode>("auto");
  const [selectedCalendarId, setSelectedCalendarIdState] = useState<string | null>(
    null,
  );
  const [secondaryCalendarId, setSecondaryCalendarIdState] = useState<string | null>(
    null,
  );
  const [calendars, setCalendars] = useState<WritableCalendarOption[]>([]);
  const [accessState, setAccessState] = useState<CalendarAccessState>("undetermined");
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async (options?: { requestPermission?: boolean }) => {
    const [
      nextStatus,
      nextName,
      nextSummary,
      nextAddMode,
      nextCalendars,
      nextSecondary,
      nextSelectedId,
      nextAccessState,
    ] = await Promise.all([
      getCalendarSyncStatus(),
      getSelectedCalendarName(),
      getSelectedCalendarSummary(),
      getCalendarAddMode(),
      listWritableCalendars({ requestPermission: options?.requestPermission }),
      getSecondaryCalendarId(),
      getSelectedCalendarId(),
      getCalendarAccessState(),
    ]);

    if (!isMountedRef.current) {
      return;
    }

    setStatus(nextStatus);
    setCalendarName(nextName);
    setCalendarSummary(nextSummary);
    setAddModeState(nextAddMode);
    setCalendars(nextCalendars);
    setSecondaryCalendarIdState(nextSecondary);
    setSelectedCalendarIdState(nextSelectedId);
    setAccessState(nextAccessState);
  }, []);

  useEffect(() => {
    void refresh({ requestPermission: true });
  }, [refresh]);

  useEffect(() => {
    const handleAppState = (nextState: AppStateStatus) => {
      if (nextState === "active") {
        void refresh();
      }
    };
    const subscription = AppState.addEventListener("change", handleAppState);
    return () => subscription.remove();
  }, [refresh]);

  useEffect(() => {
    if (isPro || status !== "connected") {
      return;
    }
    void disconnectCalendarSync().then(() => {
      if (isMountedRef.current) {
        setStatus("not_connected");
        setCalendarSummary(null);
        setSecondaryCalendarIdState(null);
      }
    });
  }, [isPro, status]);

  const connect = useCallback(
    async (calendarId?: string | null) => {
      if (!isPro) {
        return false;
      }
      setIsConnecting(true);
      setError(null);
      try {
        const result = await connectCalendarSync({ calendarId });
        if (!isMountedRef.current) {
          return false;
        }
        if (result.connected) {
          await refresh();
          return true;
        }
        if (result.reason === "permission_denied") {
          setError(
            "Calendar access was denied. You can allow it in your device settings.",
          );
        } else if (result.reason === "no_calendar_found") {
          setError("No writable calendar was found on this device.");
        } else {
          setError("Could not connect to your calendar. Please try again.");
        }
        return false;
      } finally {
        if (isMountedRef.current) {
          setIsConnecting(false);
        }
      }
    },
    [isPro, refresh],
  );

  const disconnect = useCallback(async () => {
    await disconnectCalendarSync();
    if (!isMountedRef.current) {
      return;
    }
    setStatus("not_connected");
    setCalendarSummary(null);
    setSecondaryCalendarIdState(null);
    setError(null);
    await refresh();
  }, [refresh]);

  const updateAddMode = useCallback(async (mode: CalendarAddMode) => {
    if (!isPro) {
      return;
    }
    await setCalendarAddMode(mode);
    if (isMountedRef.current) {
      setAddModeState(mode);
    }
  }, []);

  }, [isPro]);

  const selectCalendar = useCallback(
    async (calendarId: string) => {
      if (!isPro) {
        return false;
      }
      const trimmed = calendarId.trim();
      if (!trimmed) {
        return false;
      }

      setError(null);

      const hasPermission = await ensureCalendarPermission({ request: true });
      if (!hasPermission) {
        if (isMountedRef.current) {
          setError(
            "Calendar access is required to choose a destination calendar. Allow access in Settings.",
          );
        }
        return false;
      }

      const saved = await setSelectedCalendarId(trimmed);
      if (!saved) {
        if (isMountedRef.current) {
          setError("Could not select that calendar. Refresh the list and try again.");
        }
        return false;
      }

      if (isMountedRef.current) {
        setSelectedCalendarIdState(trimmed);
      }
      await refresh();
      return true;
    },
    [isPro, refresh],
  );

  const updateSecondaryCalendar = useCallback(
    async (calendarId: string | null) => {
      if (!isPro) {
        return;
      }
      await setSecondaryCalendarId(calendarId);
      if (isMountedRef.current) {
        setSecondaryCalendarIdState(calendarId);
      }
    },
    [isPro],
  );

  const openAccountSettings = useCallback(async () => {
    await openCalendarAccountSettings();
  }, []);

  const openPermissionSettings = useCallback(async () => {
    await openCalendarPermissionSettings();
  }, []);

  const reloadCalendars = useCallback(async () => {
    setError(null);
    await refresh({ requestPermission: true });
  }, [refresh]);

  const effectiveStatus: UseCalendarSyncStatus =
    !isPro && status === "connected" ? "not_connected" : status;

  return {
    status: effectiveStatus,
    isProLocked: !isPro,
    calendarName,
    calendarSummary,
    addMode,
    selectedCalendarId,
    secondaryCalendarId,
    calendars,
    accessState,
    isConnecting,
    error,
    connect,
    disconnect,
    refresh,
    reloadCalendars,
    updateAddMode,
    selectCalendar,
    updateSecondaryCalendar,
    openAccountSettings,
    openPermissionSettings,
  };
}
