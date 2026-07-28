"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Video } from "lucide-react";

import {
  deleteCoachLiveChat,
  endCoachLive,
  fetchCoachLiveAttendees,
  fetchCoachLiveCallNotes,
  fetchCoachLiveChat,
  fetchCoachLiveChatMutes,
  fetchCurrentCoachLive,
  joinCoachLiveAsHost,
  muteCoachLiveChatParticipant,
  processCoachLiveNotes,
  sendCoachLiveChat,
  startCoachLive,
  unmuteCoachLiveChatParticipant,
  uploadCoachLiveRecording,
  uploadCoachLiveReplay,
  type CoachLiveAttendee,
  type CoachLiveCallNotes,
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
import {
  createLiveCallRecorder,
  createLiveStreamRecorder,
  recordingFilename,
  streamReplayFilename,
  type LiveCallRecorder,
} from "@/lib/liveCallRecorder";
import { liveChatAuthorLabel } from "@/lib/liveChatDisplay";
import { ToggleField } from "../coachOnboardingUi";
import { CallsHub } from "./CallsHub";
import { DASHBOARD } from "./dashboardTheme";

type AgoraClient = import("agora-rtc-sdk-ng").IAgoraRTCClient;
type AgoraLocalTrack = import("agora-rtc-sdk-ng").ILocalTrack;
type AgoraCameraTrack = import("agora-rtc-sdk-ng").ICameraVideoTrack;
type AgoraRemoteUser = import("agora-rtc-sdk-ng").IAgoraRTCRemoteUser;

/**
 * Calls page — idle hub (start 1:1 / community, schedule, recent, people)
 * switches into the Agora go-live studio once this coach joins or starts.
 * Studio wiring is unchanged: camera, room create/join, publish/subscribe,
 * and live chat still flow through `@/lib/agoraCoachLive` + `coachingApi`.
 */
export function CallsPanel({ coachId }: { coachId: string }) {
  const [current, setCurrent] = useState<CoachLiveSession | null>(null);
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
  const notesRecorderRef = useRef<LiveCallRecorder | null>(null);
  const streamRecorderRef = useRef<LiveCallRecorder | null>(null);
  const [recordingActive, setRecordingActive] = useState(false);
  const [savingLibrary, setSavingLibrary] = useState(false);
  const [notesRefreshKey, setNotesRefreshKey] = useState(0);
  /** Open the live studio offline so title / public / HD can be set before Go live. */
  const [studioPrep, setStudioPrep] = useState(false);

  /** Server source of truth for the one community room that is live. */
  const liveRoomId =
    current?.status === "live" && current.id ? current.id : null;
  const activeSessionId = liveRoomId ?? join?.session_id ?? null;
  const isLive = phase === "live";
  const hasServerLive = Boolean(liveRoomId);

  const loadLiveState = useCallback(async () => {
    try {
      const currentPayload = await fetchCurrentCoachLive();
      if ("id" in currentPayload && currentPayload.status === "live") {
        setCurrent(currentPayload);
        setTitle(currentPayload.title || "Live coaching");
        // Drop a stale local join if the live room moved.
        setJoin((prev) =>
          prev && prev.session_id !== currentPayload.id ? null : prev,
        );
      } else {
        setCurrent(null);
        setJoin(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load live status.");
    } finally {
      setPhase((prev) => (prev === "loading" ? "idle" : prev));
    }
  }, []);

  useEffect(() => {
    preloadAgoraRtc();
    void loadLiveState();
    const pollId = window.setInterval(() => void loadLiveState(), 5000);
    return () => {
      window.clearInterval(pollId);
      void cleanupAgora();
    };
  }, [loadLiveState]);

  // Once connected, stay on the currently live room only. If it ends or switches, leave.
  useEffect(() => {
    if (phase !== "live") return;
    if (liveRoomId && join?.session_id === liveRoomId) return;
    void (async () => {
      await cleanupAgora();
      setJoin(null);
      setPhase("idle");
    })();
  }, [liveRoomId, join?.session_id, phase]);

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
    for (const ref of [notesRecorderRef, streamRecorderRef]) {
      if (ref.current?.isRecording()) {
        try {
          await ref.current.stop();
        } catch {
          /* ignore — end() uploads when it owns the stop */
        }
      }
      ref.current = null;
    }
    setRecordingActive(false);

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

      const notesRecorder = createLiveCallRecorder(tracks);
      const streamRecorder = createLiveStreamRecorder(tracks);
      notesRecorderRef.current = notesRecorder;
      streamRecorderRef.current = streamRecorder;
      notesRecorder?.start();
      streamRecorder?.start();
      setRecordingActive(Boolean(notesRecorder || streamRecorder));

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

  const start = async (opts?: { title?: string; isPublic?: boolean }) => {
    const liveTitle = (opts?.title ?? title).trim() || "Live coaching";
    const livePublic = opts?.isPublic ?? isPublicLive;
    if (opts?.title) setTitle(liveTitle);
    if (opts?.isPublic != null) setIsPublicLive(livePublic);
    await openStudio(
      async () => {
        // Prefer joining the currently live community room over creating another.
        const latest = await fetchCurrentCoachLive();
        if ("id" in latest && latest.status === "live") {
          setCurrent(latest);
          setTitle(latest.title || "Live coaching");
          return joinCoachLiveAsHost(latest.id);
        }
        const payload = await startCoachLive(liveTitle, livePublic);
        setCurrent({
          id: payload.session_id,
          coach_id: coachId,
          title: payload.title ?? liveTitle,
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

  const joinCurrentLive = async () => {
    if (!liveRoomId) return;
    await openStudio(async () => {
      const latest = await fetchCurrentCoachLive();
      if (!("id" in latest) || latest.status !== "live") {
        throw new Error("That live has already ended.");
      }
      setCurrent(latest);
      setTitle(latest.title || "Live coaching");
      return joinCoachLiveAsHost(latest.id);
    });
  };

  const joinSessionById = async (sessionId: string) => {
    await openStudio(async () => {
      const payload = await joinCoachLiveAsHost(sessionId);
      setCurrent({
        id: payload.session_id,
        coach_id: coachId,
        title: payload.title ?? title.trim() ?? "Live coaching",
        status: "live",
        provider: payload.provider,
        provider_channel_id: payload.channel,
        started_at: new Date().toISOString(),
      });
      if (payload.title) setTitle(payload.title);
      return payload;
    });
  };

  const openCommunityStudio = (opts?: { title?: string; isPublic?: boolean }) => {
    if (opts?.title) setTitle(opts.title.trim() || "Live coaching");
    if (opts?.isPublic != null) setIsPublicLive(opts.isPublic);
    setStudioPrep(true);
  };

  /**
   * Studio when prep, this coach is in/joining a room, or a community live
   * already exists (Join live / End without joining).
   */
  const showStudio =
    studioPrep ||
    hasServerLive ||
    isLive ||
    phase === "starting" ||
    phase === "ending" ||
    Boolean(join);

  const end = async () => {
    if (!liveRoomId || phase === "ending") return;
    const sessionId = liveRoomId;
    setPhase("ending");
    setError(null);
    setErrorInfo(null);
    try {
      let notesBlob: Blob | null = null;
      let replayBlob: Blob | null = null;
      try {
        notesBlob = (await notesRecorderRef.current?.stop()) ?? null;
      } catch {
        notesBlob = null;
      }
      try {
        replayBlob = (await streamRecorderRef.current?.stop()) ?? null;
      } catch {
        replayBlob = null;
      }
      notesRecorderRef.current = null;
      streamRecorderRef.current = null;
      setRecordingActive(false);

      await cleanupAgora();
      await endCoachLive(sessionId);

      const uploadErrors: string[] = [];
      if (notesBlob && notesBlob.size > 0) {
        try {
          await uploadCoachLiveRecording(
            sessionId,
            notesBlob,
            recordingFilename(notesBlob.type || "audio/webm"),
          );
          setNotesRefreshKey((k) => k + 1);
        } catch (uploadErr) {
          uploadErrors.push(
            uploadErr instanceof Error
              ? `Notes audio: ${uploadErr.message}`
              : "Notes audio upload failed.",
          );
        }
      }
      if (replayBlob && replayBlob.size > 0) {
        setSavingLibrary(true);
        try {
          await uploadCoachLiveReplay(
            sessionId,
            replayBlob,
            streamReplayFilename(replayBlob.type || "video/webm"),
          );
        } catch (uploadErr) {
          uploadErrors.push(
            uploadErr instanceof Error
              ? `Video library: ${uploadErr.message}`
              : "Video library upload failed.",
          );
        } finally {
          setSavingLibrary(false);
        }
      }
      if (uploadErrors.length) {
        setError(`Live ended, but upload failed — ${uploadErrors.join(" · ")}`);
      }

      setJoin(null);
      setCurrent(null);
      setStudioPrep(false);
      setPhase("idle");
      void loadLiveState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not end live.");
      setPhase("live");
    }
  };

  const sharedCommunityLive =
    hasServerLive && !!current?.coach_id && current.coach_id !== coachId;

  const backToHub = () => {
    if (phase === "starting" || phase === "ending" || isLive) return;
    setStudioPrep(false);
    setError(null);
    setErrorInfo(null);
  };

  if (!showStudio) {
    return (
      <CallsHub
        coachId={coachId}
        notesRefreshKey={notesRefreshKey}
        liveRoomId={liveRoomId}
        liveTitle={current?.title}
        onOpenCommunityStudio={openCommunityStudio}
        onJoinCurrentLive={() => void joinCurrentLive()}
        onJoinSessionById={(sessionId) => void joinSessionById(sessionId)}
      />
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1180px] pb-16">
      {studioPrep &&
      !hasServerLive &&
      !isLive &&
      phase !== "starting" &&
      phase !== "ending" &&
      !join ? (
        <button
          type="button"
          onClick={backToHub}
          className="mb-4 inline-flex items-center rounded-[9px] border px-3 py-1.5 text-[13px] font-bold transition hover:bg-white/[0.03]"
          style={{
            borderColor: DASHBOARD.borderStrong,
            background: DASHBOARD.elevated,
            color: DASHBOARD.textSecondary,
          }}
        >
          ← Back to Calls
        </button>
      ) : null}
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
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${hasServerLive ? "bg-red-400" : ""}`}
                style={!hasServerLive ? { background: DASHBOARD.textFaint } : undefined}
              />
              <span
                className="text-[12px] font-bold tracking-wide"
                style={{ color: hasServerLive ? "#f87171" : DASHBOARD.textMuted }}
              >
                {hasServerLive ? "Currently live" : "Offline"}
              </span>
              {isLive && recordingActive ? (
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                  style={{ background: "rgba(248,113,113,0.15)", color: "#f87171" }}
                >
                  Saving to video library
                </span>
              ) : null}
              {savingLibrary ? (
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                  style={{ background: "rgba(255,90,20,0.15)", color: DASHBOARD.accent }}
                >
                  Uploading replay…
                </span>
              ) : null}
            </div>

            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={isLive || hasServerLive}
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
                {isLive ? (
                  <>
                    You&apos;re in the{" "}
                    <span style={{ color: DASHBOARD.text, fontWeight: 700 }}>currently live</span>{" "}
                    community room as co-host — each coach uses their own camera.
                  </>
                ) : (
                  <>
                    A community live is{" "}
                    <span style={{ color: DASHBOARD.text, fontWeight: 700 }}>currently live</span>.
                    Tap{" "}
                    <span style={{ color: DASHBOARD.text, fontWeight: 700 }}>Join live</span> to
                    enter that room as co-host — each coach uses their own camera.
                  </>
                )}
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
                    onClick={() => void (isLive ? end() : joinCurrentLive())}
                    disabled={phase === "starting" || phase === "ending" || !liveRoomId}
                    className={`inline-flex items-center gap-2 rounded-[9px] px-5 py-2.5 text-[14px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      isLive ? "bg-red-500 text-white hover:bg-red-400" : "text-black"
                    }`}
                    style={!isLive ? { background: DASHBOARD.accent } : undefined}
                  >
                    <Video size={16} />
                    {phase === "ending"
                      ? "Ending…"
                      : phase === "starting"
                        ? (startingButtonLabel ?? "Joining…")
                        : isLive
                          ? "End stream"
                          : "Join live"}
                  </button>
                  {!isLive ? (
                    <button
                      type="button"
                      onClick={() => void end()}
                      disabled={phase === "ending" || !liveRoomId}
                      className="rounded-[9px] border px-4 py-2.5 text-[14px] font-bold transition disabled:opacity-50"
                      style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.textSecondary }}
                    >
                      End without joining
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
            <div className="mt-3.5 grid gap-3.5 lg:grid-cols-2">
              <CoachLiveChatPanel sessionId={activeSessionId} live={hasServerLive} />
              <CoachLiveAttendancePanel sessionId={activeSessionId} live={hasServerLive} />
            </div>
          ) : null}
        </div>
      </div>

      <PastCallNotes refreshKey={notesRefreshKey} />
    </div>
  );
}

function statusLabel(status: string | null | undefined): string {
  switch (status) {
    case "queued":
      return "Queued";
    case "transcribing":
      return "Transcribing…";
    case "cleaning":
      return "Cleaning notes…";
    case "ready":
      return "Ready";
    case "failed":
      return "Failed";
    default:
      return "No notes yet";
  }
}

function PastCallNotes({ refreshKey }: { refreshKey: number }) {
  const [sessions, setSessions] = useState<CoachLiveCallNotes[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchCoachLiveCallNotes(20);
      setSessions(data.sessions || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load call notes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    const pending = sessions.some((s) =>
      ["queued", "transcribing", "cleaning"].includes(String(s.transcript_status || "")),
    );
    if (!pending) return;
    const id = window.setInterval(() => void load(), 8000);
    return () => window.clearInterval(id);
  }, [sessions, load]);

  const retry = async (sessionId: string) => {
    setBusyId(sessionId);
    setError(null);
    try {
      await processCoachLiveNotes(sessionId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reprocess notes.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="mt-8">
      <div className="mb-2.5 flex items-end justify-between gap-3">
        <div>
          <p
            className="text-[12px] font-bold uppercase tracking-[0.1em]"
            style={{ color: DASHBOARD.textFaint }}
          >
            Past calls & notes
          </p>
          <p className="mt-1 text-sm" style={{ color: DASHBOARD.textMuted }}>
            We record your mic during live, transcribe it, then clean it with AI for a quick
            summary.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-[9px] border px-3 py-1.5 text-xs font-bold"
          style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.textSecondary }}
        >
          Refresh
        </button>
      </div>

      <div
        className="rounded-2xl border p-4"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
      >
        {loading && sessions.length === 0 ? (
          <p className="text-sm" style={{ color: DASHBOARD.textMuted }}>
            Loading past calls…
          </p>
        ) : null}
        {error ? <p className="mb-3 text-sm text-red-300">{error}</p> : null}
        {!loading && sessions.length === 0 ? (
          <p className="text-sm" style={{ color: DASHBOARD.textMuted }}>
            Ended lives will show up here with summaries after you finish a stream.
          </p>
        ) : null}

        <ul className="space-y-3">
          {sessions.map((session) => {
            const open = expandedId === session.id;
            const status = String(session.transcript_status || "none");
            const when = session.ended_at || session.started_at || session.created_at;
            return (
              <li
                key={session.id}
                className="rounded-xl border px-3.5 py-3"
                style={{ borderColor: DASHBOARD.borderSubtle, background: DASHBOARD.elevated }}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedId(open ? null : session.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-sm font-bold" style={{ color: DASHBOARD.text }}>
                      {session.title || "Live coaching"}
                    </p>
                    <p className="mt-0.5 text-[11px]" style={{ color: DASHBOARD.textMuted }}>
                      {when ? new Date(when).toLocaleString() : "—"} · {statusLabel(status)}
                    </p>
                  </button>
                  <div className="flex flex-wrap gap-2">
                    {session.replay_url ? (
                      <a
                        href={session.replay_url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
                        style={{
                          borderColor: DASHBOARD.borderStrong,
                          color: DASHBOARD.accentSoft,
                        }}
                      >
                        Video library
                      </a>
                    ) : null}
                    {session.recording_url ? (
                      <a
                        href={session.recording_url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
                        style={{
                          borderColor: DASHBOARD.borderStrong,
                          color: DASHBOARD.textSecondary,
                        }}
                      >
                        Audio
                      </a>
                    ) : null}
                    {(status === "failed" || status === "none") &&
                    (session.recording_url || session.replay_url) ? (
                      <button
                        type="button"
                        disabled={busyId === session.id}
                        onClick={() => void retry(session.id)}
                        className="rounded-lg px-2.5 py-1 text-[11px] font-semibold text-black disabled:opacity-50"
                        style={{ background: DASHBOARD.accent }}
                      >
                        {busyId === session.id ? "…" : "Generate notes"}
                      </button>
                    ) : null}
                  </div>
                </div>

                {session.transcript_summary && !open ? (
                  <p
                    className="mt-2 line-clamp-2 text-xs leading-relaxed"
                    style={{ color: DASHBOARD.textSecondary }}
                  >
                    {session.transcript_summary}
                  </p>
                ) : null}

                {open ? (
                  <div className="mt-3 space-y-3 border-t pt-3" style={{ borderColor: DASHBOARD.borderSubtle }}>
                    {session.transcript_error ? (
                      <p className="text-xs text-red-300">{session.transcript_error}</p>
                    ) : null}
                    {session.transcript_summary ? (
                      <div>
                        <p
                          className="text-[10px] font-bold uppercase tracking-wide"
                          style={{ color: DASHBOARD.textFaint }}
                        >
                          Summary
                        </p>
                        <p className="mt-1 text-sm leading-relaxed" style={{ color: DASHBOARD.text }}>
                          {session.transcript_summary}
                        </p>
                      </div>
                    ) : null}
                    {(session.transcript_key_points || []).length ? (
                      <div>
                        <p
                          className="text-[10px] font-bold uppercase tracking-wide"
                          style={{ color: DASHBOARD.textFaint }}
                        >
                          Key points
                        </p>
                        <ul className="mt-1 list-disc space-y-1 pl-4 text-sm" style={{ color: DASHBOARD.textSecondary }}>
                          {(session.transcript_key_points || []).map((point) => (
                            <li key={point}>{point}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {(session.transcript_action_items || []).length ? (
                      <div>
                        <p
                          className="text-[10px] font-bold uppercase tracking-wide"
                          style={{ color: DASHBOARD.textFaint }}
                        >
                          Action items
                        </p>
                        <ul className="mt-1 list-disc space-y-1 pl-4 text-sm" style={{ color: DASHBOARD.textSecondary }}>
                          {(session.transcript_action_items || []).map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {session.transcript_clean ? (
                      <div>
                        <p
                          className="text-[10px] font-bold uppercase tracking-wide"
                          style={{ color: DASHBOARD.textFaint }}
                        >
                          Cleaned transcript
                        </p>
                        <p
                          className="mt-1 max-h-56 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed"
                          style={{ color: DASHBOARD.textSecondary }}
                        >
                          {session.transcript_clean}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

function formatAttendanceTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || seconds < 0) return "—";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m <= 0) return `${s}s`;
  return `${m}m ${s}s`;
}

function CoachLiveAttendancePanel({
  sessionId,
  live,
}: {
  sessionId: string;
  live: boolean;
}) {
  const [attendees, setAttendees] = useState<CoachLiveAttendee[]>([]);
  const [watchingNow, setWatchingNow] = useState(0);
  const [audienceCount, setAudienceCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const payload = await fetchCoachLiveAttendees(sessionId);
      setAttendees(payload.attendees ?? []);
      setWatchingNow(payload.watching_now ?? 0);
      setAudienceCount(payload.audience_count ?? 0);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load attendance.");
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
    if (!live) return;
    const id = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(id);
  }, [load, live]);

  const audienceRows = attendees.filter((a) => a.role === "audience");

  return (
    <div
      className="flex min-h-[220px] flex-col rounded-2xl border"
      style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
    >
      <div
        className="flex items-center justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: DASHBOARD.borderSubtle }}
      >
        <div>
          <p className="text-[13px] font-bold" style={{ color: DASHBOARD.text }}>
            Attendance
          </p>
          <p className="text-[11px]" style={{ color: DASHBOARD.textMuted }}>
            {watchingNow} watching now · {audienceCount} unique joins
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
          style={{ borderColor: DASHBOARD.borderStrong, color: DASHBOARD.textSecondary }}
        >
          Refresh
        </button>
      </div>
      {error ? (
        <p className="px-4 py-3 text-[12px] text-red-300">{error}</p>
      ) : null}
      <div className="max-h-[280px] flex-1 overflow-y-auto px-2 py-2">
        {audienceRows.length === 0 ? (
          <p className="px-2 py-6 text-center text-[12px]" style={{ color: DASHBOARD.textMuted }}>
            No viewers yet. Join/leave times appear here as people enter the live.
          </p>
        ) : (
          <ul className="space-y-1">
            {audienceRows.map((row) => (
              <li
                key={String(row.id ?? `${row.user_id ?? row.guest_id}-${row.joined_at}`)}
                className="flex items-start justify-between gap-2 rounded-xl px-2.5 py-2"
                style={{ background: DASHBOARD.elevated }}
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold" style={{ color: DASHBOARD.text }}>
                    {row.display_name}
                  </p>
                  <p className="text-[11px]" style={{ color: DASHBOARD.textMuted }}>
                    In {formatAttendanceTime(row.joined_at)}
                    {row.left_at
                      ? ` · Out ${formatAttendanceTime(row.left_at)}`
                      : " · still watching"}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p
                    className="text-[11px] font-bold uppercase tracking-wide"
                    style={{ color: row.watching ? DASHBOARD.accent : DASHBOARD.textMuted }}
                  >
                    {row.watching ? "Live" : "Left"}
                  </p>
                  <p className="text-[11px]" style={{ color: DASHBOARD.textMuted }}>
                    {formatDuration(row.duration_seconds)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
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
  const scrollRef = useRef<HTMLDivElement | null>(null);
  /** Stay pinned to latest unless the coach scrolls up to read history. */
  const stickToBottomRef = useRef(true);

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

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, loading]);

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
    stickToBottomRef.current = true;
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
        ref={scrollRef}
        onScroll={() => {
          const el = scrollRef.current;
          if (!el) return;
          const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          stickToBottomRef.current = distanceFromBottom < 80;
        }}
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
