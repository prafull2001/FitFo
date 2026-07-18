/**
 * Browser-side capture for coach live sessions.
 *
 * - Audio recorder → Whisper / LLM notes (mic only, small file)
 * - Stream recorder → Video library (camera + mic, saved as replay_url)
 */

type AgoraLocalTrack = import("agora-rtc-sdk-ng").ILocalTrack;

function pickAudioMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

function pickVideoMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

export type LiveCallRecorder = {
  start: () => void;
  stop: () => Promise<Blob | null>;
  isRecording: () => boolean;
};

function createRecorderFromStream(
  stream: MediaStream,
  mimeType: string | undefined,
): LiveCallRecorder | null {
  if (typeof MediaRecorder === "undefined") return null;

  let recorder: MediaRecorder;
  try {
    recorder = mimeType
      ? new MediaRecorder(stream, { mimeType })
      : new MediaRecorder(stream);
  } catch {
    return null;
  }

  const chunks: BlobPart[] = [];
  let recording = false;
  let stopResolve: ((blob: Blob | null) => void) | null = null;

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  recorder.onstop = () => {
    recording = false;
    const type = recorder.mimeType || mimeType || "application/octet-stream";
    const blob = chunks.length ? new Blob(chunks, { type }) : null;
    chunks.length = 0;
    stopResolve?.(blob);
    stopResolve = null;
  };

  return {
    start() {
      if (recording || recorder.state === "recording") return;
      chunks.length = 0;
      recording = true;
      try {
        // Timeslice keeps memory flatter on long lives.
        recorder.start(4000);
      } catch {
        recording = false;
      }
    },
    stop() {
      if (!recording && recorder.state !== "recording") {
        return Promise.resolve(null);
      }
      return new Promise<Blob | null>((resolve) => {
        stopResolve = resolve;
        try {
          if (recorder.state === "recording") recorder.stop();
          else {
            recording = false;
            resolve(null);
            stopResolve = null;
          }
        } catch {
          recording = false;
          resolve(null);
          stopResolve = null;
        }
      });
    },
    isRecording() {
      return recording || recorder.state === "recording";
    },
  };
}

/** Mic-only capture for post-call notes (Whisper). */
export function createLiveCallRecorder(
  tracks: AgoraLocalTrack[],
): LiveCallRecorder | null {
  if (typeof MediaStream === "undefined") return null;
  const audioTrack = tracks.find((t) => t.trackMediaType === "audio");
  if (!audioTrack) return null;

  let mediaTrack: MediaStreamTrack;
  try {
    mediaTrack = audioTrack.getMediaStreamTrack();
  } catch {
    return null;
  }

  return createRecorderFromStream(
    new MediaStream([mediaTrack]),
    pickAudioMimeType(),
  );
}

/**
 * Camera + mic capture for the member Video library (replay_url).
 * Returns null when camera isn't publishing (audio-only lives stay notes-only).
 */
export function createLiveStreamRecorder(
  tracks: AgoraLocalTrack[],
): LiveCallRecorder | null {
  if (typeof MediaStream === "undefined") return null;

  const audioTrack = tracks.find((t) => t.trackMediaType === "audio");
  const videoTrack = tracks.find((t) => t.trackMediaType === "video");
  if (!videoTrack) return null;

  const mediaTracks: MediaStreamTrack[] = [];
  try {
    mediaTracks.push(videoTrack.getMediaStreamTrack());
    if (audioTrack) mediaTracks.push(audioTrack.getMediaStreamTrack());
  } catch {
    return null;
  }

  return createRecorderFromStream(
    new MediaStream(mediaTracks),
    pickVideoMimeType(),
  );
}

export function recordingFilename(mimeType: string): string {
  if (mimeType.includes("mp4") || mimeType.includes("m4a")) return "live-recording.m4a";
  return "live-recording.webm";
}

export function streamReplayFilename(mimeType: string): string {
  if (mimeType.includes("mp4")) return "live-replay.mp4";
  return "live-replay.webm";
}
