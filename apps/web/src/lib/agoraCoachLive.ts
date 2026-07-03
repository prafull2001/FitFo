import { webLiveEncoderConfig, type LiveVideoQuality } from "@/lib/agoraLiveVideo";

type AgoraLocalTrack = import("agora-rtc-sdk-ng").ILocalTrack;
type AgoraCameraTrack = import("agora-rtc-sdk-ng").ICameraVideoTrack;
type AgoraRtc = typeof import("agora-rtc-sdk-ng").default;

let agoraPreload: Promise<AgoraRtc> | null = null;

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

export function formatCoachLiveMediaError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err ?? "unknown_error");
  if (/NotAllowedError|Permission denied|permission/i.test(raw)) {
    return new Error(
      "Camera and microphone access was blocked. Click the lock icon in your browser's address bar, allow Camera & Microphone for fitfo.app, then tap Open Studio again.",
    );
  }
  if (/NotFoundError|DevicesNotFoundError|device not found/i.test(raw)) {
    return new Error(
      "No camera or microphone was found. Plug in a camera or use a device with a built-in camera, then try again.",
    );
  }
  if (/NotReadableError|NOT_READABLE|Could not start video source/i.test(raw)) {
    return new Error(
      "Your camera couldn't start. Close other apps using it (Zoom, FaceTime, another FitFo tab), then tap Open Studio again.",
    );
  }
  return err instanceof Error ? err : new Error(raw);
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
    throw new Error("Camera access is not available in this browser.");
  }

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
    throw formatCoachLiveMediaError(err);
  }

  const audioMediaTrack = stream.getAudioTracks()[0];
  const videoMediaTrack = stream.getVideoTracks()[0];
  if (!audioMediaTrack || !videoMediaTrack) {
    stopStream(stream);
    throw new Error("Could not access camera or microphone.");
  }

  const AgoraRTC = await loadAgoraRtc();
  if (!AgoraRTC.checkSystemRequirements()) {
    stopStream(stream);
    throw new Error("This browser does not support Agora livestreaming.");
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
    return await buildTracks(quality);
  } catch (err) {
    if (quality === "hd") {
      try {
        return await buildTracks("standard");
      } catch (fallbackErr) {
        stopStream(stream);
        throw formatCoachLiveMediaError(fallbackErr);
      }
    }
    stopStream(stream);
    throw formatCoachLiveMediaError(err);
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
