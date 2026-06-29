import type { VideoEncoderConfiguration } from "agora-rtc-sdk-ng";

export type LiveVideoQuality = "standard" | "hd";

/** Portrait live presets — coach broadcasts to mobile viewers (9:16). */
const LIVE_VIDEO_PRESETS = {
  standard: {
    width: 540,
    height: 960,
    frameRate: 30,
    bitrateMin: 1000,
    bitrateMax: 1400,
  },
  hd: {
    width: 720,
    height: 1280,
    frameRate: 30,
    bitrateMin: 1800,
    bitrateMax: 2500,
  },
} as const satisfies Record<LiveVideoQuality, VideoEncoderConfiguration>;

export function webLiveEncoderConfig(quality: LiveVideoQuality): VideoEncoderConfiguration {
  return LIVE_VIDEO_PRESETS[quality];
}
