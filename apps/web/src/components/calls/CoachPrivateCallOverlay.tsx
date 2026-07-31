"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  cancelPrivateCall,
  endCoachPrivateCall,
  getCoachPrivateCall,
  joinCoachPrivateCall,
  startPrivateCall,
  type CohortClient,
  type PrivateCall,
  type PrivateCallJoin,
  type PrivateCallMediaMode,
} from "@/lib/coachingApi";
import {
  joinPrivateCallAgora,
  preloadPrivateCallAgora,
  type PrivateCallAgoraSession,
} from "@/lib/agoraPrivateCall";
import { DirectMessageClientContext } from "@/components/coaching/DirectMessageClientContext";

type Props = {
  clientId: string;
  peerLabel: string;
  open: boolean;
  mediaMode?: PrivateCallMediaMode;
  /**
   * Override how the ring is started. Defaults to a plain ad-hoc private call.
   * The Schedule screen passes a starter that goes through the scheduled-call
   * endpoint instead, so the appointment gets linked to the live call.
   * Read through a ref, so an inline arrow will not re-trigger the ring.
   */
  startCall?: () => Promise<PrivateCall>;
  /** Roster row when available — seeds the right-rail context panel. */
  cohortClient?: CohortClient | null;
  onOpenProgram?: () => void;
  onOpenProfile?: () => void;
  onOpenCheckIns?: () => void;
  returnFocusTarget?: HTMLElement | null;
  onClose: () => void;
};

function visibleFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => {
    if (
      element.hasAttribute("hidden") ||
      element.getAttribute("aria-hidden") === "true" ||
      element.getClientRects().length === 0
    ) {
      return false;
    }
    const closedDetails = element.closest("details:not([open])");
    return !closedDetails || closedDetails.querySelector("summary") === element;
  });
}

/**
 * Coach web overlay: start ring → poll → join Agora Communication on answer.
 * Video sits on the left; the same DM client-context rail stays on the right
 * so the coach can coach without leaving the call.
 */
export function CoachPrivateCallOverlay({
  clientId,
  peerLabel,
  open,
  mediaMode = "video",
  startCall,
  cohortClient = null,
  onOpenProgram,
  onOpenProfile,
  onOpenCheckIns,
  returnFocusTarget = null,
  onClose,
}: Props) {
  const [call, setCall] = useState<PrivateCall | null>(null);
  const [join, setJoin] = useState<PrivateCallJoin | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(mediaMode === "audio");
  // Held in a ref so callers can pass an inline arrow without re-ringing.
  const startCallRef = useRef(startCall);
  startCallRef.current = startCall;
  const remoteRef = useRef<HTMLDivElement | null>(null);
  const localRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<PrivateCallAgoraSession | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const focusReturnRef = useRef<HTMLElement | null>(null);

  const stopPoll = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const leaveAgora = useCallback(async () => {
    const s = sessionRef.current;
    sessionRef.current = null;
    if (s) await s.leave();
  }, []);

  const reset = useCallback(async () => {
    stopPoll();
    await leaveAgora();
    setCall(null);
    setJoin(null);
    setError(null);
    setBusy(false);
  }, [leaveAgora, stopPoll]);

  useEffect(() => {
    if (!open) return;
    focusReturnRef.current =
      returnFocusTarget ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    return () => {
      const target = focusReturnRef.current;
      focusReturnRef.current = null;
      window.requestAnimationFrame(() => target?.focus());
    };
  }, [open, returnFocusTarget]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      if (!overlayRef.current) return;
      const focusable = visibleFocusableElements(overlayRef.current);
      const current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      if (current && focusable.includes(current)) return;
      const target =
        focusable.find((element) =>
          element.hasAttribute("data-call-initial-focus"),
        ) ?? null;
      (target ?? overlayRef.current).focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [busy, call?.status, join, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !overlayRef.current) return;
      const focusable = visibleFocusableElements(overlayRef.current);
      if (focusable.length === 0) {
        event.preventDefault();
        overlayRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (!open) {
      void reset();
      return;
    }
    preloadPrivateCallAgora();
    let cancelled = false;
    (async () => {
      setBusy(true);
      setError(null);
      try {
        const starter = startCallRef.current;
        const started = starter
          ? await starter()
          : await startPrivateCall(clientId, mediaMode);
        if (cancelled) return;
        setCall(started);
        pollRef.current = setInterval(async () => {
          try {
            const next = await getCoachPrivateCall(started.id);
            if (cancelled) return;
            setCall(next);
            if (next.status === "active") {
              stopPoll();
              const joined = await joinCoachPrivateCall(started.id);
              if (cancelled) return;
              setCall(joined);
              setJoin(joined.join || null);
            } else if (
              next.status === "declined" ||
              next.status === "missed" ||
              next.status === "canceled" ||
              next.status === "ended"
            ) {
              stopPoll();
            }
          } catch {
            // keep polling
          }
        }, 1500);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Couldn’t start the call.");
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
      stopPoll();
    };
  }, [open, clientId, mediaMode, reset, stopPoll]);

  useEffect(() => {
    if (!join || !remoteRef.current) return;
    let cancelled = false;
    (async () => {
      try {
        await leaveAgora();
        if (cancelled || !remoteRef.current) return;
        const session = await joinPrivateCallAgora({
          appId: join.app_id,
          channel: join.channel,
          token: join.token,
          uid: join.uid,
          video: mediaMode !== "audio",
          remoteContainer: remoteRef.current,
          localContainer: localRef.current,
        });
        if (cancelled) {
          await session.leave();
          return;
        }
        sessionRef.current = session;
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Couldn’t join media.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [join, leaveAgora, mediaMode]);

  const onCancel = async () => {
    if (!call) {
      onClose();
      return;
    }
    setBusy(true);
    try {
      if (call.status === "ringing") await cancelPrivateCall(call.id);
      else if (call.status === "active") await endCoachPrivateCall(call.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t hang up.");
    } finally {
      await reset();
      onClose();
    }
  };

  const toggleMute = async () => {
    const s = sessionRef.current;
    if (!s) return;
    const next = !muted;
    await s.audioTrack.setEnabled(!next);
    setMuted(next);
  };

  const toggleCam = async () => {
    const s = sessionRef.current;
    if (!s?.videoTrack) return;
    const next = !camOff;
    await s.videoTrack.setEnabled(!next);
    setCamOff(next);
  };

  const navigateAndClose = useCallback(
    (action?: () => void) => {
      if (!action) return;
      void (async () => {
        if (call?.status === "active") {
          try {
            await endCoachPrivateCall(call.id);
          } catch {
            /* still leave UI */
          }
        } else if (call?.status === "ringing") {
          try {
            await cancelPrivateCall(call.id);
          } catch {
            /* still leave UI */
          }
        }
        await reset();
        onClose();
        action();
      })();
    },
    [call, onClose, reset],
  );

  if (!open) return null;

  const status = call?.status || "ringing";
  const active = status === "active" && join;

  return (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Call with ${peerLabel}`}
      tabIndex={-1}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-3 sm:p-4"
    >
      <div className="relative flex h-[min(820px,92vh)] w-full max-w-[1180px] overflow-hidden rounded-2xl bg-zinc-950 text-white shadow-2xl">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {active ? (
            <>
              <div ref={remoteRef} className="relative min-h-0 flex-1 bg-black" />
              <div
                ref={localRef}
                className="absolute right-4 top-4 h-36 w-28 overflow-hidden rounded-xl border border-white/20 bg-zinc-900"
              />
              <div className="pointer-events-none absolute left-4 top-4 rounded-full bg-black/50 px-3 py-1.5 text-[13px] font-medium text-white/90 backdrop-blur">
                {peerLabel}
              </div>
              <div className="absolute bottom-6 left-0 right-0 flex justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void toggleMute()}
                  className="rounded-full bg-white/15 px-4 py-3 text-sm"
                >
                  {muted ? "Unmute" : "Mute"}
                </button>
                {mediaMode !== "audio" ? (
                  <button
                    type="button"
                    onClick={() => void toggleCam()}
                    className="rounded-full bg-white/15 px-4 py-3 text-sm"
                  >
                    {camOff ? "Camera on" : "Camera off"}
                  </button>
                ) : null}
                <button
                  type="button"
                  data-call-initial-focus
                  disabled={busy}
                  onClick={() => void onCancel()}
                  className="rounded-full bg-rose-600 px-5 py-3 text-sm font-semibold"
                >
                  End
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-emerald-600 text-3xl font-bold">
                {peerLabel.trim().charAt(0).toUpperCase() || "?"}
              </div>
              <div className="text-2xl font-semibold">{peerLabel}</div>
              <div className="text-white/70">
                {status === "ringing"
                  ? "Calling…"
                  : status === "declined"
                    ? "Declined"
                    : status === "missed"
                      ? "No answer"
                      : status === "canceled"
                        ? "Canceled"
                        : status === "ended"
                          ? "Call ended"
                          : status}
              </div>
              {error ? <div className="text-sm text-rose-300">{error}</div> : null}
              <button
                type="button"
                data-call-initial-focus
                disabled={busy}
                onClick={() => void onCancel()}
                className="mt-4 rounded-full bg-rose-600 px-6 py-3 text-sm font-semibold"
              >
                {status === "ringing" ? "Cancel" : "Done"}
              </button>
            </div>
          )}
        </div>

        <div className="hidden h-full min-h-0 shrink-0 md:flex">
          <DirectMessageClientContext
            clientId={clientId}
            cohortClient={cohortClient}
            onOpenProgram={
              onOpenProgram ? () => navigateAndClose(onOpenProgram) : undefined
            }
            onOpenProfile={
              onOpenProfile ? () => navigateAndClose(onOpenProfile) : undefined
            }
            onOpenCheckIns={
              onOpenCheckIns ? () => navigateAndClose(onOpenCheckIns) : undefined
            }
          />
        </div>
      </div>
    </div>
  );
}
