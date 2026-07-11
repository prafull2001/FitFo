"use client";

/**
 * Optional sales/VSL video on coach public pages.
 * Renders nothing when url is empty so pages stay unchanged without a video.
 */
export function CoachVslPlayer({
  url,
  title = "Watch the video",
}: {
  url?: string | null;
  title?: string;
}) {
  const src = (url || "").trim();
  if (!src) return null;

  return (
    <div className="mt-7">
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
        {title}
      </p>
      <div className="mt-3 overflow-hidden rounded-2xl border border-border-soft bg-black/40 shadow-[0_12px_40px_-24px_rgba(0,0,0,0.65)]">
        <video
          src={src}
          controls
          playsInline
          preload="metadata"
          className="aspect-video w-full bg-black object-contain"
        >
          Your browser does not support video playback.
        </video>
      </div>
    </div>
  );
}
