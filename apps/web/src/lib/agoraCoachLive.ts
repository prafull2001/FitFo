import posthog from "posthog-js";

import { webLiveEncoderConfig, type LiveVideoQuality } from "@/lib/agoraLiveVideo";

type AgoraLocalTrack = import("agora-rtc-sdk-ng").ILocalTrack;
type AgoraCameraTrack = import("agora-rtc-sdk-ng").ICameraVideoTrack;
type AgoraRtc = typeof import("agora-rtc-sdk-ng").default;

let agoraPreload: Promise<AgoraRtc> | null = null;

export type CoachLiveSetupStage =
  | "camera"
  | "preview"
  | "room"
  | "connecting";

export type CoachLiveMediaErrorKind =
  | "permission_denied"
  | "device_not_found"
  | "device_in_use"
  | "timeout"
  | "browser_unsupported"
  | "agora_join_failed"
  | "unknown";

export type CoachLiveSetupErrorInfo = {
  kind: CoachLiveMediaErrorKind;
  stage: CoachLiveSetupStage | "init";
  title: string;
  steps: string[];
  summary: string;
  rawMessage: string;
  debugCode: string;
};

export class CoachLiveSetupError extends Error {
  readonly info: CoachLiveSetupErrorInfo;

  constructor(info: CoachLiveSetupErrorInfo) {
    super(info.summary);
    this.name = "CoachLiveSetupError";
    this.info = info;
  }
}

const STAGE_LABELS: Record<CoachLiveSetupStage, string> = {
  camera: "Waiting for camera access…",
  preview: "Camera connected — opening studio…",
  room: "Creating live room…",
  connecting: "Connecting you to the stream…",
};

export function coachLiveSetupStageLabel(stage: CoachLiveSetupStage | null): string {
  if (!stage) return "";
  return STAGE_LABELS[stage];
}

/** Warm the Agora bundle while the coach is on Calls so the click handler stays fast. */
export function preloadAgoraRtc(): void {
  if (typeof window === "undefined") return;
  agoraPreload ??= import("agora-rtc-sdk-ng").then((mod) => mod.default);
}

async function loadAgoraRtc(): Promise<AgoraRtc> {
  preloadAgoraRtc();
  if (!agoraPreload) {
    throw new Error("Agora livestreaming is unavailable in this environment.");
  }
  return agoraPreload;
}

export type CoachLiveLocalTracks = {
  audioTrack: AgoraLocalTrack;
  videoTrack: AgoraCameraTrack;
  quality: LiveVideoQuality;
};

function classifyMediaFailure(
  raw: string,
  stage: CoachLiveSetupStage | "init",
): CoachLiveSetupErrorInfo {
  const base = { stage, rawMessage: raw };

  if (/NotAllowedError|Permission denied|permission/i.test(raw)) {
    return {
      ...base,
      kind: "permission_denied",
      title: "Camera access blocked",
      summary:
        "Your browser blocked camera or microphone access. Allow both for fitfo.app, then try again.",
      debugCode: "camera_permission_denied",
      steps: [
        "Click the lock or camera icon in your browser's address bar (next to fitfo.app).",
        "Set Camera and Microphone to Allow.",
        "Tap End without opening if the room says Live now, then tap Open Studio again.",
        "If no prompt appears, check Windows Settings → Privacy → Camera and allow Chrome.",
      ],
    };
  }

  if (/NotFoundError|DevicesNotFoundError|device not found|Requested device not found/i.test(raw)) {
    return {
      ...base,
      kind: "device_not_found",
      title: "No camera found",
      summary: "We couldn't find a camera or microphone on this device.",
      debugCode: "camera_device_not_found",
      steps: [
        "Plug in a webcam or use a laptop/phone with a built-in camera.",
        "Make sure no external monitor is set as the only \"camera\" in system settings.",
        "Refresh the page and tap Open Studio again.",
      ],
    };
  }

  if (/NotReadableError|NOT_READABLE|Could not start video source|TrackStartError/i.test(raw)) {
    return {
      ...base,
      kind: "device_in_use",
      title: "Camera is busy",
      summary: "Another app is using your camera, so FitFo can't open it.",
      debugCode: "camera_device_in_use",
      steps: [
        "Quit Zoom, FaceTime, Teams, OBS, or any app that might use the camera.",
        "Close other Chrome tabs on fitfo.app that might be on the Calls page.",
        "Tap End without opening to reset the live room.",
        "Wait 5 seconds, then tap Open Studio again and allow camera access.",
      ],
    };
  }

  if (/timeout|timed out/i.test(raw)) {
    return {
      ...base,
      kind: "timeout",
      title: "Camera setup timed out",
      summary: "Camera setup took too long.",
      debugCode: "camera_setup_timeout",
      steps: [
        "Tap End without opening to reset the live room.",
        "Refresh the page.",
        "Tap Open Studio and allow camera access when prompted.",
      ],
    };
  }

  if (/checkSystemRequirements|not support|Agora livestreaming is unavailable/i.test(raw)) {
    return {
      ...base,
      kind: "browser_unsupported",
      title: "Browser not supported",
      summary: "This browser can't run FitFo livestreaming.",
      debugCode: "browser_unsupported",
      steps: [
        "Use the latest Chrome or Edge on desktop.",
        "Avoid in-app browsers (Instagram, Facebook) — open fitfo.app/coaching/dashboard in Chrome.",
      ],
    };
  }

  if (/join|publish|token|channel/i.test(raw)) {
    return {
      ...base,
      kind: "agora_join_failed",
      title: "Couldn't connect to the stream",
      summary: "Your camera worked, but we couldn't connect to the live room.",
      debugCode: "agora_join_failed",
      steps: [
        "Tap End without opening, wait a few seconds, then tap Open Studio again.",
        "Check your Wi‑Fi connection and disable VPN if you're using one.",
        "If it keeps failing, text support with code: agora_join_failed",
      ],
    };
  }

  return {
    ...base,
    kind: "unknown",
    title: "Couldn't start live",
    summary: "Something went wrong while opening the studio.",
    debugCode: "coach_live_unknown",
    steps: [
      "Tap End without opening to reset the live room.",
      "Refresh the page and tap Open Studio again.",
      "If it keeps failing, text support with code: coach_live_unknown",
    ],
  };
}

export function toCoachLiveSetupError(
  err: unknown,
  stage: CoachLiveSetupStage | "init" = "init",
): CoachLiveSetupError {
  if (err instanceof CoachLiveSetupError) return err;
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "object" && err && "message" in err
        ? String((err as { message: unknown }).message)
        : String(err ?? "unknown_error");
  return new CoachLiveSetupError(classifyMediaFailure(raw, stage));
}

/** @deprecated use toCoachLiveSetupError — kept for callers expecting Error.message only */
export function formatCoachLiveMediaError(err: unknown): Error {
  return toCoachLiveSetupError(err);
}

export function logCoachLiveSetup(
  level: "info" | "warn" | "error",
  event: string,
  props: Record<string, unknown> = {},
): void {
  const payload = {
    ...props,
    event,
    surface: "coach_dashboard_calls",
    ts: new Date().toISOString(),
    href: typeof window !== "undefined" ? window.location.href : undefined,
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
  };

  const line = `[coach-live] ${event}`;
  if (level === "error") console.error(line, payload);
  else if (level === "warn") console.warn(line, payload);
  else console.info(line, payload);

  if (typeof window === "undefined") return;
  try {
    if (posthog.__loaded) {
      posthog.capture(`coach_live_${event}`, payload);
    }
  } catch {
    /* analytics must never break live setup */
  }
}

function stopStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Request camera + mic on the user's click.
 * Uses native getUserMedia first (reliable browser permission prompt), then
 * wraps tracks for Agora — avoids opening the camera twice on Windows.
 */
export async function acquireCoachLiveTracks(
  quality: LiveVideoQuality,
): Promise<CoachLiveLocalTracks> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw toCoachLiveSetupError(
      new Error("Camera access is not available in this browser."),
      "camera",
    );
  }

  logCoachLiveSetup("info", "camera_request_started", { quality });

  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
      },
      video: {
        facingMode: "user",
      },
    });
  } catch (err) {
    logCoachLiveSetup("error", "camera_request_failed", {
      quality,
      error: err instanceof Error ? err.message : String(err),
      errorName: err instanceof DOMException ? err.name : undefined,
    });
    throw toCoachLiveSetupError(err, "camera");
  }

  const audioMediaTrack = stream.getAudioTracks()[0];
  const videoMediaTrack = stream.getVideoTracks()[0];
  if (!audioMediaTrack || !videoMediaTrack) {
    stopStream(stream);
    throw toCoachLiveSetupError(new Error("Could not access camera or microphone."), "camera");
  }

  logCoachLiveSetup("info", "camera_request_granted", {
    quality,
    videoLabel: videoMediaTrack.label || undefined,
    audioLabel: audioMediaTrack.label || undefined,
  });

  const AgoraRTC = await loadAgoraRtc();
  if (!AgoraRTC.checkSystemRequirements()) {
    stopStream(stream);
    throw toCoachLiveSetupError(
      new Error("This browser does not support Agora livestreaming."),
      "preview",
    );
  }

  const buildTracks = async (q: LiveVideoQuality) => {
    const audioTrack = AgoraRTC.createCustomAudioTrack({
      mediaStreamTrack: audioMediaTrack,
    });
    const videoTrack = AgoraRTC.createCustomVideoTrack({
      mediaStreamTrack: videoMediaTrack,
    }) as AgoraCameraTrack;
    await videoTrack.setEncoderConfiguration(webLiveEncoderConfig(q));
    return { audioTrack, videoTrack, quality: q };
  };

  try {
    const built = await buildTracks(quality);
    logCoachLiveSetup("info", "agora_tracks_ready", { quality: built.quality });
    return built;
  } catch (err) {
    if (quality === "hd") {
      logCoachLiveSetup("warn", "hd_fallback_to_standard", {
        error: err instanceof Error ? err.message : String(err),
      });
      try {
        return await buildTracks("standard");
      } catch (fallbackErr) {
        stopStream(stream);
        logCoachLiveSetup("error", "agora_tracks_failed", {
          error: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
        });
        throw toCoachLiveSetupError(fallbackErr, "preview");
      }
    }
    stopStream(stream);
    logCoachLiveSetup("error", "agora_tracks_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    throw toCoachLiveSetupError(err, "preview");
  }
}

export function playCoachLivePreview(
  videoTrack: AgoraCameraTrack,
  container: HTMLElement | null,
): void {
  if (!container) return;
  container.innerHTML = "";
  videoTrack.play(container);
}
