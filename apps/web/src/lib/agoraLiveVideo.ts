import type { VideoEncoderConfiguration } from "agora-rtc-sdk-ng";

export type LiveVideoQuality = "standard" | "hd";

/**
 * Web coach dashboard — laptop webcams are landscape.
 * Portrait 9:16 presets (540×960 / 720×1280) often fail on Windows with
 * NotReadableError: Could not start video source.
 * Mobile viewers still receive the stream; Agora scales to their player.
 */
const WEB_COACH_ENCODER_PRESETS = {
  standard: {
    width: 640,
    height: 480,
    frameRate: 24,
    bitrateMin: 800,
    bitrateMax: 1200,
  },
  hd: {
    width: 1280,
    height: 720,
    frameRate: 30,
    bitrateMin: 1500,
    bitrateMax: 2200,
  },
} as const satisfies Record<LiveVideoQuality, VideoEncoderConfiguration>;

export function webLiveEncoderConfig(quality: LiveVideoQuality): VideoEncoderConfiguration {
  return WEB_COACH_ENCODER_PRESETS[quality];
}

export function webLiveCameraConstraints(quality: LiveVideoQuality): MediaTrackConstraints {
  const preset = WEB_COACH_ENCODER_PRESETS[quality];
  return {
    facingMode: "user",
    width: { ideal: preset.width },
    height: { ideal: preset.height },
    frameRate: { ideal: preset.frameRate, max: 30 },
  };
}
