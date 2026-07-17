/**
 * Browser-side audio capture for coach live sessions.
 * Records the local Agora mic track so we can upload → Whisper → LLM notes.
 */

type AgoraLocalTrack = import("agora-rtc-sdk-ng").ILocalTrack;

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

export type LiveCallRecorder = {
  start: () => void;
  stop: () => Promise<Blob | null>;
  isRecording: () => boolean;
};

export function createLiveCallRecorder(
  tracks: AgoraLocalTrack[],
): LiveCallRecorder | null {
  if (typeof MediaRecorder === "undefined" || typeof MediaStream === "undefined") {
    return null;
  }
  const audioTrack = tracks.find((t) => t.trackMediaType === "audio");
  if (!audioTrack) return null;

  let mediaTrack: MediaStreamTrack;
  try {
    mediaTrack = audioTrack.getMediaStreamTrack();
  } catch {
    return null;
  }

  const mimeType = pickMimeType();
  const stream = new MediaStream([mediaTrack]);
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
    const type = recorder.mimeType || mimeType || "audio/webm";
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

export function recordingFilename(mimeType: string): string {
  if (mimeType.includes("mp4") || mimeType.includes("m4a")) return "live-recording.m4a";
  return "live-recording.webm";
}
