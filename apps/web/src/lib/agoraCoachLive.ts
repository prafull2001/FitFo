import { webLiveEncoderConfig, type LiveVideoQuality } from "@/lib/agoraLiveVideo";

type AgoraLocalTrack = import("agora-rtc-sdk-ng").ILocalTrack;
type AgoraCameraTrack = import("agora-rtc-sdk-ng").ICameraVideoTrack;

export type CoachLiveLocalTracks = {
  audioTrack: AgoraLocalTrack;
  videoTrack: AgoraCameraTrack;
  quality: LiveVideoQuality;
};

export function formatCoachLiveMediaError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err ?? "unknown_error");
  if (/NotAllowedError|Permission denied|permission/i.test(raw)) {
    return new Error(
      "Camera and microphone access was blocked. Allow Camera & Microphone for this site in your browser, then tap Open Studio again.",
    );
  }
  if (/NotFoundError|DevicesNotFoundError|device not found/i.test(raw)) {
    return new Error(
      "No camera or microphone was found. Plug in a camera or use a device with a built-in camera, then try again.",
    );
  }
  if (/NotReadableError|NOT_READABLE|Could not start video source/i.test(raw)) {
    return new Error(
      "Your camera couldn't start. Close other apps using it (Zoom, FaceTime, another browser tab), then tap Open Studio again.",
    );
  }
  return err instanceof Error ? err : new Error(raw);
}

/** Request camera + mic immediately on the user's click — before any API calls. */
export async function acquireCoachLiveTracks(
  quality: LiveVideoQuality,
): Promise<CoachLiveLocalTracks> {
  const AgoraRTC = (await import("agora-rtc-sdk-ng")).default;
  if (!AgoraRTC.checkSystemRequirements()) {
    throw new Error("This browser does not support Agora livestreaming.");
  }

  const tryQuality = async (q: LiveVideoQuality) => {
    const [audioTrack, videoTrack] = await AgoraRTC.createMicrophoneAndCameraTracks(
      {},
      { encoderConfig: webLiveEncoderConfig(q) },
    );
    return { audioTrack, videoTrack: videoTrack as AgoraCameraTrack, quality: q };
  };

  try {
    return await tryQuality(quality);
  } catch (err) {
    if (quality === "hd") {
      try {
        return await tryQuality("standard");
      } catch (fallbackErr) {
        throw formatCoachLiveMediaError(fallbackErr);
      }
    }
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
