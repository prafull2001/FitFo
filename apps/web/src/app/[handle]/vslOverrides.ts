/**
 * Per-handle sales/VSL overrides for public coach pages.
 * Profile `vsl_video_url` still wins when no override is set.
 */
export type VslOverride = {
  url: string;
  poster?: string;
  title?: string;
  durationLabel?: string;
  caption?: string;
};

const VSL_OVERRIDES: Record<string, VslOverride> = {
  jesse: {
    url: "/assets/jesse-intro.mp4",
    poster:
      "/assets/703317969_17888504346513543_4953569764027679397_n.jpg",
    title: "Watch Jesse's intro",
    durationLabel: "0:55",
    caption: "Why I built this program",
  },
};

export function vslOverrideFor(handle: string): VslOverride | null {
  const key = handle.trim().toLowerCase();
  return VSL_OVERRIDES[key] ?? null;
}

/** Resolve landing-page VSL props: handle override first, then profile URL. */
export function resolveVslProps(
  handle: string,
  profileUrl?: string | null,
): {
  vslVideoUrl: string | null;
  vslPoster: string | null;
  vslTitle: string | null;
  vslDurationLabel: string | null;
  vslCaption: string | null;
} {
  const override = vslOverrideFor(handle);
  if (override) {
    return {
      vslVideoUrl: override.url,
      vslPoster: override.poster ?? null,
      vslTitle: override.title ?? null,
      vslDurationLabel: override.durationLabel ?? null,
      vslCaption: override.caption ?? null,
    };
  }
  const url = (profileUrl || "").trim() || null;
  return {
    vslVideoUrl: url,
    vslPoster: null,
    vslTitle: null,
    vslDurationLabel: null,
    vslCaption: null,
  };
}
