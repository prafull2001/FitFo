"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Video } from "lucide-react";

import {
  deleteCoachLiveChat,
  endCoachLive,
  fetchCoachLiveChat,
  fetchCoachLiveChatMutes,
  fetchCoachLiveSessions,
  fetchCurrentCoachLive,
  joinCoachLiveAsHost,
  muteCoachLiveChatParticipant,
  sendCoachLiveChat,
  startCoachLive,
  unmuteCoachLiveChatParticipant,
  updateCoachLiveSession,
  type CoachLiveChatMessage,
  type CoachLiveJoin,
  type CoachLiveMuteDuration,
  type CoachLiveSession,
} from "@/lib/coachingApi";
import { webLiveEncoderConfig, type LiveVideoQuality } from "@/lib/agoraLiveVideo";
import {
  acquireCoachLiveTracks,
  coachLiveSetupStageLabel,
  logCoachLiveSetup,
  playCoachLivePreview,
  preloadAgoraRtc,
  toCoachLiveSetupError,
  type CoachLiveSetupErrorInfo,
  type CoachLiveSetupStage,
} from "@/lib/agoraCoachLive";
import { liveChatAuthorLabel } from "@/lib/liveChatDisplay";
import { ToggleField } from "../coachOnboardingUi";
import { DASHBOARD } from "./dashboardTheme";

type AgoraClient = import("agora-rtc-sdk-ng").IAgoraRTCClient;
type AgoraLocalTrack = import("agora-rtc-sdk-ng").ILocalTrack;
type AgoraCameraTrack = import("agora-rtc-sdk-ng").ICameraVideoTrack;
type AgoraRemoteUser = import("agora-rtc-sdk-ng").IAgoraRTCRemoteUser;

/**
 * Calls page — go-live studio, settings, live chat moderation, and the
 * recordings/video-library list. Restyled chrome around the existing
 * Agora go-live wiring (unchanged): camera acquisition, room create/join,
 * publish/subscribe, and live chat moderation all still flow through
 * `@/lib/agoraCoachLive` + `coachingApi` exactly as before.
 */
export function CallsPanel({ coachId }: { coachId: string }) {
  const [current, setCurrent] = useState<CoachLiveSession | null>(null);
  const [recent, setRecent] = useState<CoachLiveSession[]>([]);
  const [join, setJoin] = useState<CoachLiveJoin | null>(null);
  const [title, setTitle] = useState("Live coaching");
  const [isPublicLive, setIsPublicLive] = useState(true);
  const [phase, setPhase] = useState<"loading" | "idle" | "starting" | "live" | "ending">(
    "loading",
  );
  const [startingStep, setStartingStep] = useState<CoachLiveSetupStage | null>(null);
  const [hasPreview, setHasPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorInfo, setErrorInfo] = useState<CoachLiveSetupErrorInfo | null>(null);
  const [hdMode, setHdMode] = useState(false);
  const [hasCoHostVideo, setHasCoHostVideo] = useState(false);
  const videoRef = useRef<HTMLDivElement | null>(null);
  const coHostVideoRef = useRef<HTMLDivElement | null>(null);
  const clientRef = useRef<AgoraClient | null>(null);
  const tracksRef = useRef<AgoraLocalTrack[]>([]);

  const activeSessionId = join?.session_id ?? current?.id ?? null;
  const isLive = phase === "live";
  const hasServerLive = current?.status === "live";

  const loadLiveState = useCallback(async () => {
    try {
      const [currentPayload, sessionsPayload] = await Promise.all([
        fetchCurrentCoachLive(),
        fetchCoachLiveSessions(),
      ]);
      if ("id" in currentPayload && currentPayload.status === "live") {
        setCurrent(currentPayload);
        setTitle(currentPayload.title || "Live coaching");
      } else {
        setCurrent(null);
      }
      setRecent(sessionsPayload.sessions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load live status.");
    } finally {
      setPhase((prev) => (prev === "loading" ? "idle" : prev));
    }
  }, []);

  useEffect(() => {
    preloadAgoraRtc();
    void loadLiveState();
    return () => {
      void cleanupAgora();
    };
  }, [loadLiveState]);

  useEffect(() => {
    if (phase !== "starting") return;
    const timeoutId = window.setTimeout(() => {
      setPhase((prev) => {
        if (prev !== "starting") return prev;
        void cleanupAgora();
        const timeoutErr = toCoachLiveSetupError(
          new Error("Camera setup timed out"),
          startingStep ?? "camera",
        );
        setErrorInfo(timeoutErr.info);
        setError(timeoutErr.info.summary);
        logCoachLiveSetup("error", "setup_timeout", {
          coachId,
          stage: startingStep,
          debugCode: timeoutErr.info.debugCode,
        });
        setHasPreview(false);
        setStartingStep(null);
        return "idle";
      });
    }, 45_000);
    return () => window.clearTimeout(timeoutId);
  }, [phase]);

  const cleanupAgora = async () => {
    const tracks = tracksRef.current;
    tracksRef.current = [];
    for (const track of tracks) {
      try {
        track.stop();
        track.close();
      } catch {
        /* ignore */
      }
    }
    const client = clientRef.current;
    clientRef.current = null;
    if (client) {
      try {
        await client.unpublish();
      } catch {
        /* ignore */
      }
      try {
        await client.leave();
      } catch {
        /* ignore */
      }
    }
    if (videoRef.current) videoRef.current.innerHTML = "";
    if (coHostVideoRef.current) coHostVideoRef.current.innerHTML = "";
    setHasCoHostVideo(false);
    setHasPreview(false);
    setStartingStep(null);
  };

  const connectAgora = async (
    payload: CoachLiveJoin,
    tracks: AgoraLocalTrack[],
  ) => {
    if (payload.provider !== "agora") {
      throw toCoachLiveSetupError(
        new Error("This live provider is not supported in the dashboard yet."),
        "connecting",
      );
    }
    const AgoraRTC = (await import("agora-rtc-sdk-ng")).default;
    if (!AgoraRTC.checkSystemRequirements()) {
      throw toCoachLiveSetupError(
        new Error("This browser does not support Agora livestreaming."),
        "connecting",
      );
    }
    const client = AgoraRTC.createClient({ mode: "live", codec: "h264", role: "host" });
    clientRef.current = client;

    const playCoHostAudio = (user: AgoraRemoteUser) => {
      if (!user.audioTrack) return;
      try {
        user.audioTrack.play();
      } catch {
        /* browser autoplay policies — audio still routes once allowed */
      }
    };

    const playCoHostVideo = (user: AgoraRemoteUser) => {
      if (!user.videoTrack || !coHostVideoRef.current) return;
      try {
        coHostVideoRef.current.innerHTML = "";
        user.videoTrack.play(coHostVideoRef.current);
        setHasCoHostVideo(true);
      } catch {
        /* rendering failure degrades to audio-only — never break the broadcast */
      }
    };

    const subscribeCoHost = async (user: AgoraRemoteUser) => {
      if (user.hasAudio) {
        await client.subscribe(user, "audio");
        playCoHostAudio(user);
      }
      if (user.hasVideo) {
        await client.subscribe(user, "video");
        playCoHostVideo(user);
      }
    };

    client.on("user-published", async (user, mediaType) => {
      try {
        if (mediaType === "audio") {
          await client.subscribe(user, "audio");
          playCoHostAudio(user);
        } else if (mediaType === "video") {
          await client.subscribe(user, "video");
          playCoHostVideo(user);
        }
      } catch (err) {
        logCoachLiveSetup("warn", "cohost_subscribe_failed", {
          coachId,
          sessionId: payload.session_id,
          uid: user.uid,
          mediaType,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    const clearCoHostVideo = () => {
      if (coHostVideoRef.current) coHostVideoRef.current.innerHTML = "";
      setHasCoHostVideo(false);
    };
    client.on("user-unpublished", (_user, mediaType) => {
      if (mediaType === "video") clearCoHostVideo();
    });
    client.on("user-left", clearCoHostVideo);

    await client.setClientRole("host");
    try {
      await client.join(payload.app_id, payload.channel, payload.token, payload.uid);
      await client.publish(tracks);
      for (const user of client.remoteUsers) {
        try {
          await subscribeCoHost(user);
        } catch (err) {
          logCoachLiveSetup("warn", "cohost_subscribe_failed", {
            coachId,
            sessionId: payload.session_id,
            uid: user.uid,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      throw toCoachLiveSetupError(err, "connecting");
    }
    if (videoRef.current) {
      playCoachLivePreview(tracks[1] as AgoraCameraTrack, videoRef.current);
    }
    logCoachLiveSetup("info", "agora_publish_ok", {
      coachId,
      sessionId: payload.session_id,
      channel: payload.channel,
    });
  };

  const startingButtonLabel = (() => {
    if (phase !== "starting") return null;
    switch (startingStep) {
      case "camera":
        return "Allow camera…";
      case "preview":
        return "Opening studio…";
      case "room":
        return "Creating room…";
      case "connecting":
        return "Going live…";
      default:
        return "Starting…";
    }
  })();

  const openStudio = async (
    createSession: () => Promise<CoachLiveJoin>,
    { rollbackSessionOnFailure = false }: { rollbackSessionOnFailure?: boolean } = {},
  ) => {
    if (phase === "starting" || phase === "ending") return;
    setPhase("starting");
    setError(null);
    setErrorInfo(null);
    setHasPreview(false);
    let step: CoachLiveSetupStage = "camera";
    let createdSessionId: string | null = null;

    logCoachLiveSetup("info", "setup_started", {
      coachId,
      hdMode,
      rollbackSessionOnFailure,
      hasServerLive,
    });

    try {
      setStartingStep("camera");
      step = "camera";
      const local = await acquireCoachLiveTracks(hdMode ? "hd" : "standard");
      if (local.quality !== (hdMode ? "hd" : "standard")) {
        setHdMode(false);
      }
      const tracks = [local.audioTrack, local.videoTrack];
      tracksRef.current = tracks;

      step = "preview";
      setStartingStep("preview");
      playCoachLivePreview(local.videoTrack, videoRef.current);
      setHasPreview(true);

      step = "room";
      setStartingStep("room");
      const payload = await createSession();
      createdSessionId = payload.session_id;
      setJoin(payload);

      step = "connecting";
      setStartingStep("connecting");
      await connectAgora(payload, tracks);

      setStartingStep(null);
      setPhase("live");
      logCoachLiveSetup("info", "setup_succeeded", {
        coachId,
        sessionId: payload.session_id,
      });
      void loadLiveState();
    } catch (err) {
      const setupErr = toCoachLiveSetupError(err, step);
      logCoachLiveSetup("error", "setup_failed", {
        coachId,
        stage: step,
        kind: setupErr.info.kind,
        debugCode: setupErr.info.debugCode,
        rawMessage: setupErr.info.rawMessage,
        hadServerLive: hasServerLive,
        rollbackSessionOnFailure,
        createdSessionId,
      });
      await cleanupAgora();
      if (rollbackSessionOnFailure && createdSessionId) {
        try {
          await endCoachLive(createdSessionId);
        } catch (rollbackErr) {
          logCoachLiveSetup("warn", "rollback_end_failed", {
            coachId,
            sessionId: createdSessionId,
            error: rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr),
          });
        }
        setJoin(null);
        setCurrent(null);
      }
      setErrorInfo(setupErr.info);
      setError(setupErr.info.summary);
      setPhase("idle");
    }
  };

  const applyVideoQuality = async (enabled: boolean) => {
    setHdMode(enabled);
    const quality: LiveVideoQuality = enabled ? "hd" : "standard";
    const videoTrack = tracksRef.current[1] as AgoraCameraTrack | undefined;
    if (!videoTrack) return;
    try {
      await videoTrack.setEncoderConfiguration(webLiveEncoderConfig(quality));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update video quality.");
    }
  };

  const start = async () => {
    await openStudio(
      async () => {
        const payload = await startCoachLive(title.trim() || undefined, isPublicLive);
        setCurrent({
          id: payload.session_id,
          coach_id: coachId,
          title: payload.title ?? title.trim() ?? "Live coaching",
          status: "live",
          provider: payload.provider,
          provider_channel_id: payload.channel,
          started_at: new Date().toISOString(),
        });
        return payload;
      },
      { rollbackSessionOnFailure: true },
    );
  };

  const reconnect = async () => {
    if (!activeSessionId) return;
    await openStudio(async () => {
      const payload = await joinCoachLiveAsHost(activeSessionId);
      return payload;
    });
  };

  const end = async () => {
    if (!activeSessionId || phase === "ending") return;
    setPhase("ending");
    setError(null);
    setErrorInfo(null);
    try {
      await cleanupAgora();
      await endCoachLive(activeSessionId);
      setJoin(null);
      setCurrent(null);
      setPhase("idle");
      void loadLiveState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not end live.");
      setPhase("live");
    }
  };

  const sharedCommunityLive =
    hasServerLive && Boolean(current?.coach_id) && current.coach_id !== coachId;

  return (
    <div className="mx-auto w-full max-w-[1180px] pb-16">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-stretch">
        {/* Studio card */}
        <div className="flex min-h-0 flex-col">
          <p
            className="mb-2.5 text-[12px] font-bold uppercase tracking-[0.1em]"
            style={{ color: DASHBOARD.textFaint }}
          >
            Live studio
          </p>
          <div
            className="flex flex-1 flex-col rounded-2xl border p-6"
            style={{
              borderColor: DASHBOARD.border,
              background: hasServerLive
                ? "linear-gradient(160deg,#1a1210,#141416)"
                : DASHBOARD.card,
            }}
          >
            <div className="mb-4 flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${hasServerLive ? "bg-red-400" : ""}`}
                style={!hasServerLive ? { background: DASHBOARD.textFaint } : undefined}
              />
              <span
                className="text-[12px] font-bold tracking-wide"
                style={{ color: hasServerLive ? "#f87171" : DASHBOARD.textMuted }}
              >
                {hasServerLive ? "LIVE NOW" : "OFFLINE"}
              </span>
            </div>

            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={isLive}
              maxLength={200}
              placeholder="Stream title"
              className="mb-1 w-full bg-transparent text-[22px] font-black tracking-tight outline-none disabled:opacity-70"
              style={{ color: DASHBOARD.text }}
            />
            <p className="mb-5 text-[13.5px]" style={{ color: DASHBOARD.textSecondary }}>
              Broadcast to paid coaching subscribers, or go public for free story links at{" "}
              <span style={{ color: DASHBOARD.textSecondary, fontWeight: 600 }}>
                fitfo.app/live
              </span>
              .
            </p>

            {sharedCommunityLive ? (
              <p
                className="mb-4 rounded-xl px-3 py-2 text-xs leading-relaxed"
                style={{
                  border: `1px solid ${DASHBOARD.accentMutedBg}`,
                  background: DASHBOARD.accentMutedBg,
                  color: DASHBOARD.textSecondary,
                }}
              >
                Your co-host already opened the shared live room. Tap{" "}
                <span style={{ color: DASHBOARD.text, fontWeight: 700 }}>Open studio</span> to
                join as co-host — each coach uses their own camera.
              </p>
            ) : null}

            {errorInfo ? (
              <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-4 text-sm text-red-100">
                <p className="font-semibold text-red-200">{errorInfo.title}</p>
                <p className="mt-1 leading-relaxed text-red-100/90">{errorInfo.summary}</p>
                <p className="mt-3 text-[11px] font-bold uppercase tracking-wide text-red-200/80">
                  What to do
                </p>
                <ol className="mt-2 list-decimal space-y-2 pl-5 leading-relaxed text-red-100/90">
                  {errorInfo.steps.map((stepText) => (
                    <li key={stepText}>{stepText}</li>
                  ))}
                </ol>
                <p className="mt-3 text-[11px] text-red-200/70">
                  Support code: {errorInfo.debugCode}
                </p>
              </div>
            ) : error ? (
              <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
                {error}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2.5">
              {!hasServerLive ? (
                <button
                  type="button"
                  onClick={() => void start()}
                  disabled={phase === "loading" || phase === "starting"}
                  className="inline-flex items-center gap-2 rounded-[9px] px-5 py-2.5 text-[14px] font-bold text-black transition disabled:cursor-not-allowed disabled:opacity-50"
                  style={{ background: DASHBOARD.accent }}
                >
                  <Video size={16} />
                  {phase === "starting" ? (startingButtonLabel ?? "Starting…") : "Go live"}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void (isLive ? end() : reconnect())}
                    disabled={phase === "starting" || phase === "ending"}
                    className={`inline-flex items-center gap-2 rounded-[9px] px-5 py-2.5 text-[14px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      isLive ? "bg-red-500 text-white hover:bg-red-400" : "text-black"
                    }`}
                    style={!isLive ? { background: DASHBOARD.accent } : undefined}
                  >
                    <Video size={16} />
                    {phase === "ending"
                      ? "Ending…"
                      : phase === "starting"
                        ? (startingButtonLabel ?? "Starting…")
                        : isLive
                          ? "End stream"
                          : "Open studio"}
                  </button>
                  {!isLive ? (
                    <button
                      type="button"
                      onClick={() => void end()}
                      disabled={phase === "ending"}
                      className="rounded-[9px] border px-4 py-2.5 text-[14px] font-bold transition disabled:opacity-50"
                      style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.textSecondary }}
                    >
                      End without opening
                    </button>
                  ) : null}
                </>
              )}
              <button
                type="button"
                onClick={() => void loadLiveState()}
                className="rounded-[9px] border px-4 py-2.5 text-[14px] font-bold transition"
                style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.textSecondary }}
              >
                Refresh
              </button>
            </div>

            {/* Settings — full-width equal rows */}
            <div className="mt-auto">
              <div
                className="mt-6 border-t pt-5"
                style={{ borderColor: DASHBOARD.borderSubtle }}
              >
                <p
                  className="mb-3 text-[12px] font-bold uppercase tracking-[0.06em]"
                  style={{ color: DASHBOARD.textFaint }}
                >
                  Settings
                </p>
                <div className="flex w-full flex-col gap-2.5">
                  <ToggleField
                    label="Public live (free)"
                    hint="Anyone can watch from fitfo.app/live — great for Instagram story links."
                    checked={isPublicLive}
                    onChange={setIsPublicLive}
                  />
                  <ToggleField
                    label="HD mode"
                    hint="720p at 30 fps for sharper video on member phones. Wi-Fi recommended."
                    checked={hdMode}
                    onChange={(enabled) => void applyVideoQuality(enabled)}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Preview + chat */}
        <div className="flex min-h-0 flex-col">
          <p
            className="mb-2.5 text-[12px] font-bold uppercase tracking-[0.1em]"
            style={{ color: DASHBOARD.textFaint }}
          >
            Preview
          </p>
          <div
            className="relative aspect-[9/12] min-h-[280px] flex-1 overflow-hidden rounded-2xl border lg:aspect-auto"
            style={{ borderColor: DASHBOARD.border, background: "#000" }}
          >
            <div ref={videoRef} className="absolute inset-0 h-full w-full" />
            <div
              className={`absolute right-3 bottom-3 z-10 aspect-[3/4] w-24 overflow-hidden rounded-lg border border-white/40 bg-black shadow-lg ${
                hasCoHostVideo ? "" : "hidden"
              }`}
            >
              <div ref={coHostVideoRef} className="h-full w-full" />
              <span className="absolute bottom-1 left-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[9px] font-bold text-white">
                Co-host
              </span>
            </div>
            {isLive && hdMode ? (
              <span className="absolute right-3 top-3 z-10 rounded-full bg-black/60 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
                HD
              </span>
            ) : null}
            {isLive ? (
              <span className="absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-red-500/90 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                Live
              </span>
            ) : null}
            {phase === "starting" && !hasPreview ? (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/85 px-6 text-center">
                <span
                  className="h-9 w-9 animate-spin rounded-full border-2 border-t-transparent"
                  style={{ borderColor: DASHBOARD.accent }}
                />
                <p className="text-sm font-semibold text-white">
                  {coachLiveSetupStageLabel(startingStep ?? "camera")}
                </p>
                <p className="text-xs leading-relaxed" style={{ color: DASHBOARD.textMuted }}>
                  Your browser should ask to use your camera and microphone. Tap{" "}
                  <span style={{ color: DASHBOARD.textSecondary, fontWeight: 600 }}>Allow</span>.
                </p>
              </div>
            ) : null}
            {phase === "starting" && hasPreview ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 to-transparent px-4 pb-4 pt-10">
                <p className="text-center text-xs font-semibold text-white">
                  {coachLiveSetupStageLabel(startingStep ?? "connecting")}
                </p>
              </div>
            ) : null}
            {!isLive && !hasPreview && phase !== "starting" ? (
              <div
                className="absolute inset-0 flex h-full w-full items-center justify-center px-6 text-center text-sm"
                style={{ color: DASHBOARD.textMuted }}
              >
                Camera preview appears when studio opens.
              </div>
            ) : null}
          </div>

          {activeSessionId ? (
            <div className="mt-3.5">
              <CoachLiveChatPanel sessionId={activeSessionId} live={hasServerLive} />
            </div>
          ) : null}
        </div>
      </div>

      {!activeSessionId ? (
        <div className="mt-8">
          <CoachVideoLibraryPanel sessions={recent} onUpdated={() => void loadLiveState()} />
        </div>
      ) : null}
    </div>
  );
}

function formatLiveSessionWhen(iso?: string | null): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function sessionReplayUrl(session: CoachLiveSession): string {
  return (session.replay_url || session.recording_url || "").trim();
}

function sortPastLiveSessions(sessions: CoachLiveSession[]): CoachLiveSession[] {
  const seen = new Set<string>();
  return sessions
    .filter((session) => {
      const status = (session.status || "").toLowerCase();
      if (status === "cancelled" || status === "scheduled") {
        return false;
      }
      if (!(status === "ended" || status === "replay" || Boolean(session.ended_at))) {
        return false;
      }
      if (!session.id || seen.has(session.id)) {
        return false;
      }
      seen.add(session.id);
      return true;
    })
    .sort((a, b) => {
      const aTime = new Date(a.ended_at || a.started_at || a.scheduled_start_at || 0).getTime();
      const bTime = new Date(b.ended_at || b.started_at || b.scheduled_start_at || 0).getTime();
      return bTime - aTime;
    });
}

function liveSessionRowTitle(session: CoachLiveSession): string {
  const raw = (session.title || "").trim();
  const when = formatLiveSessionWhen(
    session.ended_at || session.started_at || session.scheduled_start_at,
  );
  const isGeneric = !raw || /^live coaching$/i.test(raw);
  if (isGeneric) {
    return when ? `Coaching call · ${when}` : "Coaching call";
  }
  return when ? `${raw} · ${when}` : raw;
}

function CoachVideoLibraryPanel({
  sessions,
  onUpdated,
}: {
  sessions: CoachLiveSession[];
  onUpdated: () => void;
}) {
  const [showAllNeedsReplay, setShowAllNeedsReplay] = useState(false);
  const [showInLibrary, setShowInLibrary] = useState(false);
  const past = sortPastLiveSessions(sessions);
  const needsReplay = past.filter((session) => !sessionReplayUrl(session));
  const inLibrary = past.filter((session) => sessionReplayUrl(session));
  const visibleNeedsReplay = showAllNeedsReplay ? needsReplay : needsReplay.slice(0, 5);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-[14px] font-bold" style={{ color: DASHBOARD.text }}>
          Past calls &amp; recordings
        </h3>
      </div>

      {past.length === 0 ? (
        <div
          className="rounded-xl border px-5 py-6 text-sm"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardDeep, color: DASHBOARD.textSecondary }}
        >
          After you end a live call, paste a replay link here so members can watch anything they
          missed.
        </div>
      ) : (
        <div
          className="overflow-hidden rounded-xl border"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardDeep }}
        >
          {visibleNeedsReplay.map((session) => (
            <CoachReplayRow key={session.id} session={session} onUpdated={onUpdated} />
          ))}
          {needsReplay.length > 5 ? (
            <button
              type="button"
              onClick={() => setShowAllNeedsReplay((open) => !open)}
              className="w-full border-t px-5 py-3 text-left text-xs font-semibold"
              style={{ borderColor: DASHBOARD.borderSubtle, color: DASHBOARD.accentSoft }}
            >
              {showAllNeedsReplay
                ? "Show fewer"
                : `Show all ${needsReplay.length} calls needing a link`}
            </button>
          ) : null}
          {needsReplay.length === 0 ? (
            <p className="px-5 py-4 text-sm" style={{ color: DASHBOARD.textSecondary }}>
              All recent calls are in the library. Members can watch them in the app.
            </p>
          ) : null}
          {inLibrary.length > 0 ? (
            <>
              <button
                type="button"
                onClick={() => setShowInLibrary((open) => !open)}
                className="w-full border-t px-5 py-3 text-left text-xs font-semibold"
                style={{ borderColor: DASHBOARD.borderSubtle, color: DASHBOARD.textMuted }}
              >
                {showInLibrary ? "Hide" : "Show"} {inLibrary.length} call
                {inLibrary.length === 1 ? "" : "s"} already in library
              </button>
              {showInLibrary
                ? inLibrary.map((session) => (
                    <CoachReplayRow key={session.id} session={session} onUpdated={onUpdated} />
                  ))
                : null}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}

function CoachReplayRow({
  session,
  onUpdated,
}: {
  session: CoachLiveSession;
  onUpdated: () => void;
}) {
  const existing = sessionReplayUrl(session);
  const [url, setUrl] = useState(existing);
  const [editing, setEditing] = useState(!existing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const next = sessionReplayUrl(session);
    setUrl(next);
    setSaved(false);
    setError(null);
    setEditing(!next);
  }, [session.id, session.replay_url, session.recording_url]);

  const save = async () => {
    const next = url.trim();
    if (!next) {
      setError("Paste a replay URL first.");
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await updateCoachLiveSession(session.id, { replay_url: next });
      setSaved(true);
      setEditing(false);
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save replay link.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="flex items-center gap-4 border-t px-5 py-3.5 first:border-t-0"
      style={{ borderColor: DASHBOARD.borderSubtle }}
    >
      <span
        className="flex h-[38px] w-[52px] shrink-0 items-center justify-center rounded-lg"
        style={{ background: DASHBOARD.elevated }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={DASHBOARD.textMuted} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <polygon points="6 3 20 12 6 21 6 3" />
        </svg>
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-bold" style={{ color: DASHBOARD.text }}>
          {liveSessionRowTitle(session)}
        </p>
        {editing || !existing ? (
          <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
            <input
              type="url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setSaved(false);
              }}
              placeholder="https://… replay or recording link"
              className="min-w-0 flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
              style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card, color: DASHBOARD.text }}
            />
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold text-black disabled:opacity-60"
              style={{ background: DASHBOARD.accent }}
            >
              {saving ? "Saving…" : existing ? "Update" : "Add to library"}
            </button>
          </div>
        ) : (
          <p className="mt-0.5 truncate text-xs" style={{ color: DASHBOARD.textSecondary }}>
            {existing}
          </p>
        )}
        {error ? <p className="mt-1.5 text-xs text-red-400">{error}</p> : null}
        {saved ? <p className="mt-1.5 text-xs text-emerald-400">Saved — members can watch this now.</p> : null}
      </div>
      <span
        className="shrink-0 rounded-md px-2.5 py-1 text-[11px] font-bold"
        style={
          existing
            ? { background: DASHBOARD.greenBg, color: DASHBOARD.green }
            : { background: DASHBOARD.yellowBg, color: DASHBOARD.yellow }
        }
      >
        {existing ? "In library" : "Needs link"}
      </span>
      {existing && !editing ? (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold"
          style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.text }}
        >
          Edit link
        </button>
      ) : null}
    </div>
  );
}

function CoachLiveChatPanel({
  sessionId,
  live,
}: {
  sessionId: string;
  live: boolean;
}) {
  const [messages, setMessages] = useState<CoachLiveChatMessage[]>([]);
  const [mutedUserIds, setMutedUserIds] = useState<Set<string>>(new Set());
  const [muteMenuFor, setMuteMenuFor] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const payload = await fetchCoachLiveChat(sessionId);
      setMessages(payload.messages ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load live chat.");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [sessionId]);

  const loadMutes = useCallback(async () => {
    try {
      const payload = await fetchCoachLiveChatMutes(sessionId);
      setMutedUserIds(new Set((payload.mutes ?? []).map((m) => m.user_id)));
    } catch {
      // Non-fatal: moderation state simply won't reflect until next poll.
    }
  }, [sessionId]);

  useEffect(() => {
    void load(false);
    void loadMutes();
    const id = window.setInterval(() => {
      void load(true);
      void loadMutes();
    }, 3000);
    return () => window.clearInterval(id);
  }, [load, loadMutes]);

  const MUTE_OPTIONS: { label: string; duration: CoachLiveMuteDuration }[] = [
    { label: "1 hour", duration: "1h" },
    { label: "24 hours", duration: "24h" },
    { label: "7 days", duration: "7d" },
    { label: "Forever", duration: "forever" },
  ];

  const mute = async (userId: string, duration: CoachLiveMuteDuration) => {
    setMuteMenuFor(null);
    try {
      await muteCoachLiveChatParticipant(sessionId, userId, duration);
      setMutedUserIds((prev) => new Set(prev).add(userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not mute participant.");
    }
  };

  const unmute = async (userId: string) => {
    try {
      await unmuteCoachLiveChatParticipant(sessionId, userId);
      setMutedUserIds((prev) => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not unmute participant.");
    }
  };

  const send = async (text: string, kind: "message" | "reaction" = "message") => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const sent = await sendCoachLiveChat(sessionId, body, kind);
      setMessages((prev) => [...prev, sent]);
      if (kind === "message") setMessage("");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send chat.");
    } finally {
      setSending(false);
    }
  };

  const remove = async (messageId: string) => {
    try {
      await deleteCoachLiveChat(sessionId, messageId);
      setMessages((prev) => prev.filter((item) => item.id !== messageId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete message.");
    }
  };

  return (
    <div
      className="rounded-2xl border p-4"
      style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <p
            className="text-[11px] font-bold uppercase tracking-wide"
            style={{ color: DASHBOARD.textFaint }}
          >
            Live chat
          </p>
          <p className="mt-1 text-xs" style={{ color: DASHBOARD.textMuted }}>
            {live ? "Messages from viewers appear here." : "Chat remains visible for this live."}
          </p>
        </div>
        {loading ? <span className="text-xs" style={{ color: DASHBOARD.textMuted }}>Loading…</span> : null}
      </div>

      <div
        className="mt-3 max-h-64 space-y-2 overflow-y-auto rounded-xl border p-3"
        style={{ borderColor: DASHBOARD.borderSubtle, background: DASHBOARD.cardDeep }}
      >
        {messages.length === 0 ? (
          <p className="py-6 text-center text-sm" style={{ color: DASHBOARD.textMuted }}>No chat yet.</p>
        ) : (
          messages.map((item) => {
            const isCoach = item.sender_role === "coach";
            const userId = item.user_id;
            const isMuted = Boolean(userId && mutedUserIds.has(userId));
            const menuOpen = muteMenuFor === item.id;
            return (
              <div
                key={item.id}
                className="rounded-lg px-3 py-2"
                style={
                  isCoach
                    ? { border: `1px solid ${DASHBOARD.accentMutedBg}`, background: DASHBOARD.accentMutedBg }
                    : { background: DASHBOARD.elevated }
                }
              >
                <div className="flex items-center gap-2">
                  <span
                    className="text-xs font-bold"
                    style={{ color: isCoach ? DASHBOARD.accentSoft : DASHBOARD.textMuted }}
                  >
                    {liveChatAuthorLabel(item)}
                  </span>
                  {isMuted ? (
                    <span
                      className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{ background: DASHBOARD.cardAlt, color: DASHBOARD.textMuted }}
                    >
                      Muted
                    </span>
                  ) : null}
                  <div className="ml-auto flex items-center gap-2">
                    {!isCoach && userId ? (
                      isMuted ? (
                        <button
                          type="button"
                          onClick={() => void unmute(userId)}
                          className="text-[11px] font-medium"
                          style={{ color: DASHBOARD.textMuted }}
                        >
                          Unmute
                        </button>
                      ) : (
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setMuteMenuFor(menuOpen ? null : item.id)}
                            className="text-[11px] font-medium"
                            style={{ color: DASHBOARD.textMuted }}
                          >
                            Mute
                          </button>
                          {menuOpen ? (
                            <div
                              className="absolute right-0 z-10 mt-1 w-32 overflow-hidden rounded-lg border shadow-lg"
                              style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
                            >
                              {MUTE_OPTIONS.map((option) => (
                                <button
                                  key={option.duration}
                                  type="button"
                                  onClick={() => void mute(userId, option.duration)}
                                  className="block w-full px-3 py-1.5 text-left text-[11px]"
                                  style={{ color: DASHBOARD.textSecondary }}
                                >
                                  {option.label}
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      )
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void remove(item.id)}
                      className="text-[11px] font-medium hover:text-red-300"
                      style={{ color: DASHBOARD.textMuted }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
                <p className="mt-1 text-sm" style={{ color: DASHBOARD.text }}>{item.message}</p>
              </div>
            );
          })
        )}
      </div>

      {error ? <p className="mt-2 text-sm text-red-300">{error}</p> : null}

      <div className="mt-3 flex flex-wrap gap-2">
        {["100", "Strong", "Lets go"].map((reaction) => (
          <button
            key={reaction}
            type="button"
            onClick={() => void send(reaction, "reaction")}
            disabled={sending}
            className="rounded-full border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            style={{ borderColor: DASHBOARD.border, color: DASHBOARD.textSecondary }}
          >
            {reaction}
          </button>
        ))}
      </div>

      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(message);
        }}
      >
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          disabled={sending}
          placeholder="Message live chat"
          className="min-w-0 flex-1 rounded-xl border px-4 py-2.5 text-sm outline-none disabled:opacity-60"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardDeep, color: DASHBOARD.text }}
        />
        <button
          type="submit"
          disabled={sending || !message.trim()}
          className="rounded-xl px-4 py-2.5 text-sm font-semibold text-black disabled:opacity-50"
          style={{ background: DASHBOARD.accent }}
        >
          Send
        </button>
      </form>
    </div>
  );
}
