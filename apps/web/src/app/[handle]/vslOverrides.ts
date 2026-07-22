/**
 * Per-handle sales/VSL overrides for public coach pages.
 * Profile `vsl_video_url` wins when set; handle overrides fill gaps / demos.
 */
export type VslAspectRatio = "16/9" | "9/16";

export type VslOverride = {
  url: string;
  poster?: string;
  title?: string;
  durationLabel?: string;
  caption?: string;
  /** Defaults to landscape; set "9/16" for portrait intros. */
  aspectRatio?: VslAspectRatio;
};

const VSL_OVERRIDES: Record<string, VslOverride> = {
  jesse: {
    url: "/assets/jesse-intro.mp4",
    poster:
      "/assets/703317969_17888504346513543_4953569764027679397_n.jpg",
    title: "Watch Jesse's intro",
    durationLabel: "0:55",
    caption: "Why I built this program",
    aspectRatio: "9/16",
  },
};

export function vslOverrideFor(handle: string): VslOverride | null {
  const key = handle.trim().toLowerCase();
  return VSL_OVERRIDES[key] ?? null;
}

export type ResolvedVslProps = {
  vslVideoUrl: string | null;
  vslPoster: string | null;
  vslTitle: string | null;
  vslDurationLabel: string | null;
  vslCaption: string | null;
  vslAspectRatio: VslAspectRatio;
};

/** Resolve landing-page VSL props: profile URL, then handle override. */
export function resolveVslProps(
  handle: string,
  profileUrl?: string | null,
): ResolvedVslProps {
  const url = (profileUrl || "").trim() || null;
  if (url) {
    return {
      vslVideoUrl: url,
      vslPoster: null,
      vslTitle: null,
      vslDurationLabel: null,
      vslCaption: null,
      vslAspectRatio: "9/16",
    };
  }
  const override = vslOverrideFor(handle);
  if (override) {
    return {
      vslVideoUrl: override.url,
      vslPoster: override.poster ?? null,
      vslTitle: override.title ?? null,
      vslDurationLabel: override.durationLabel ?? null,
      vslCaption: override.caption ?? null,
      vslAspectRatio: override.aspectRatio ?? "16/9",
    };
  }
  return {
    vslVideoUrl: null,
    vslPoster: null,
    vslTitle: null,
    vslDurationLabel: null,
    vslCaption: null,
    vslAspectRatio: "16/9",
  };
}

/**
 * If jsonb lost `vsl_video_url` after upload, the file still lives at
 * coach-vsl/{coachId}/vsl.{mp4|mov|m4v}. Probe those public URLs (SSR).
 */
export async function recoverVslUrlFromStorage(
  coachId: string | null | undefined,
  hintUrl?: string | null,
): Promise<string | null> {
  const id = (coachId || "").trim();
  if (!id) return null;

  let origin = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/+$/, "");
  if (!origin && hintUrl) {
    const match = hintUrl.match(/^(https:\/\/[^/]+\.supabase\.co)/i);
    origin = match?.[1] || "";
  }
  if (!origin) return null;

  for (const ext of ["mp4", "mov", "m4v"] as const) {
    const url = `${origin}/storage/v1/object/public/coach-vsl/${id}/vsl.${ext}`;
    try {
      const res = await fetch(url, { method: "HEAD", cache: "no-store" });
      if (res.ok) return url;
    } catch {
      // try next extension
    }
  }
  return null;
}
