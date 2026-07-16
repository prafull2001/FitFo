import { useCallback, useEffect, useRef, useState } from "react";

import { PrivateCallOverlay } from "./PrivateCallOverlay";
import {
  answerPrivateCall,
  declinePrivateCall,
  endPrivateCall,
  getActivePrivateCall,
  getPrivateCall,
} from "../../lib/api";
import type { PrivateCall, PrivateCallJoin } from "../../lib/privateCallTypes";
import type { ThemeMode } from "../../theme";

interface ClientPrivateCallHostProps {
  accessToken: string | null;
  /** When set (from push), force-load this ringing call. */
  pendingCallId?: string | null;
  onConsumePendingCallId?: () => void;
  themeMode?: ThemeMode;
}

/**
 * Member-side private call listener: polls `/client/private-calls/active` and
 * answers push deep-links. Mount near the app root while logged in.
 */
export function ClientPrivateCallHost({
  accessToken,
  pendingCallId = null,
  onConsumePendingCallId,
  themeMode = "dark",
}: ClientPrivateCallHostProps) {
  const [call, setCall] = useState<PrivateCall | null>(null);
  const [join, setJoin] = useState<PrivateCallJoin | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clear = useCallback(() => {
    setCall(null);
    setJoin(null);
    setError(null);
    setBusy(false);
  }, []);

  const refreshActive = useCallback(async () => {
    if (!accessToken) return;
    try {
      const active = await getActivePrivateCall(accessToken);
      if (!active || active.status === "none" || !active.id) {
        if (call && (call.status === "ringing" || call.status === "active")) {
          // Keep local terminal UI until dismissed.
        } else if (!call) {
          setCall(null);
        }
        return;
      }
      setCall(active);
    } catch {
      // non-fatal
    }
  }, [accessToken, call]);

  useEffect(() => {
    if (!accessToken) return;
    void refreshActive();
    pollRef.current = setInterval(() => void refreshActive(), 2500);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [accessToken, refreshActive]);

  useEffect(() => {
    if (!accessToken || !pendingCallId) return;
    let cancelled = false;
    (async () => {
      try {
        const next = await getPrivateCall(accessToken, pendingCallId);
        if (!cancelled) {
          setCall(next);
          onConsumePendingCallId?.();
        }
      } catch {
        onConsumePendingCallId?.();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [accessToken, pendingCallId, onConsumePendingCallId]);

  // While ringing, poll this call for cancel/miss.
  useEffect(() => {
    if (!accessToken || !call || call.status !== "ringing") return;
    const id = setInterval(async () => {
      try {
        const next = await getPrivateCall(accessToken, call.id);
        setCall(next);
      } catch {
        // ignore
      }
    }, 1500);
    return () => clearInterval(id);
  }, [accessToken, call]);

  const onAnswer = async () => {
    if (!accessToken || !call) return;
    setBusy(true);
    setError(null);
    try {
      const next = await answerPrivateCall(accessToken, call.id);
      setCall(next);
      setJoin(next.join || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t answer.");
    } finally {
      setBusy(false);
    }
  };

  const onDecline = async () => {
    if (!accessToken || !call) return;
    setBusy(true);
    try {
      const next = await declinePrivateCall(accessToken, call.id);
      setCall(next);
      setJoin(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t decline.");
    } finally {
      setBusy(false);
    }
  };

  const onEnd = async () => {
    if (!accessToken || !call) {
      clear();
      return;
    }
    if (call.status !== "active") {
      clear();
      return;
    }
    setBusy(true);
    try {
      const next = await endPrivateCall(accessToken, call.id);
      setCall(next);
      setJoin(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t end.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <PrivateCallOverlay
      busy={busy}
      call={call}
      error={error}
      join={join}
      peerLabel="Coach"
      role="client"
      themeMode={themeMode}
      onAnswer={() => void onAnswer()}
      onDecline={() => void onDecline()}
      onDismissTerminal={clear}
      onEnd={() => void onEnd()}
    />
  );
}
