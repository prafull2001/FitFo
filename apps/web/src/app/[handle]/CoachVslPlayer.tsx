"use client";

import { useCallback, useRef, useState } from "react";

/**
 * Optional sales/VSL video on coach public pages.
 * Renders nothing when url is empty so pages stay unchanged without a video.
 * With a poster, shows a custom play overlay; after play, native controls take over.
 *
 * Portrait (`9/16`): phone stays portrait. Desktop shows a landscape thumbnail
 * until play, then expands to portrait so the video has no black bars.
 */
export function CoachVslPlayer({
  url,
  title = "Watch the video",
  poster,
  durationLabel,
  caption,
  aspectRatio = "16/9",
  className,
}: {
  url?: string | null;
  title?: string;
  poster?: string | null;
  durationLabel?: string | null;
  caption?: string | null;
  /** Frame ratio. Portrait intros use "9/16" to avoid pillarbox bars. */
  aspectRatio?: "16/9" | "9/16";
  className?: string;
}) {
  const src = (url || "").trim();
  const posterSrc = (poster || "").trim();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  const startPlayback = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    void el.play().then(() => setPlaying(true)).catch(() => {
      // Autoplay/play can fail without a gesture on some browsers; leave overlay up.
    });
  }, []);

  if (!src) return null;

  const showOverlay = Boolean(posterSrc) && !playing;
  const pillParts = [durationLabel?.trim(), caption?.trim()].filter(Boolean);
  const portrait = aspectRatio === "9/16";
  // Phone: always portrait. Desktop portrait sources: landscape thumb → portrait on play.
  const aspectCls = portrait
    ? playing
      ? "aspect-[9/16]"
      : "aspect-[9/16] lg:aspect-video"
    : "aspect-video";

  return (
    <div className={className ?? "mt-7"}>
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
        {title}
      </p>
      <div className="relative mt-3 overflow-hidden rounded-2xl border border-border-soft bg-black/40 shadow-[0_12px_40px_-24px_rgba(0,0,0,0.65)] transition-[aspect-ratio] duration-300">
        <video
          ref={videoRef}
          src={src}
          poster={posterSrc || undefined}
          controls={playing || !posterSrc}
          playsInline
          preload={posterSrc ? "none" : "metadata"}
          className={`${aspectCls} w-full bg-black object-cover transition-[aspect-ratio] duration-300`}
          onPlay={() => setPlaying(true)}
          onPause={() => {
            const el = videoRef.current;
            if (el && el.currentTime > 0 && !el.ended) {
              // Keep controls visible once started; only reset overlay at the end.
              return;
            }
            setPlaying(false);
          }}
          onEnded={() => setPlaying(false)}
        >
          Your browser does not support video playback.
        </video>

        {showOverlay ? (
          <button
            type="button"
            onClick={startPlayback}
            className="absolute inset-0 flex cursor-pointer items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
            aria-label={`Play video: ${caption?.trim() || title}`}
          >
            <span
              className="absolute inset-0 bg-cover bg-center lg:bg-[center_20%]"
              style={{ backgroundImage: `url(${posterSrc})` }}
              aria-hidden
            />
            <span className="absolute inset-0 bg-black/35" aria-hidden />

            <span className="relative z-10 grid h-16 w-16 place-items-center rounded-full bg-primary shadow-[0_10px_30px_-8px_rgba(255,90,20,0.85)] transition hover:scale-105 hover:bg-primary-bright sm:h-[72px] sm:w-[72px]">
              <svg
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="white"
                aria-hidden
                className="ml-1"
              >
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>

            {pillParts.length > 0 ? (
              <span className="absolute bottom-3 left-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-left backdrop-blur-sm">
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden
                  className="shrink-0 text-white/90"
                >
                  <path d="M8 5v14l11-7z" />
                </svg>
                {durationLabel?.trim() ? (
                  <span className="text-[12px] font-semibold tabular-nums text-white">
                    {durationLabel.trim()}
                  </span>
                ) : null}
                {caption?.trim() ? (
                  <span className="truncate text-[12px] font-medium text-white/85">
                    {caption.trim()}
                  </span>
                ) : null}
              </span>
            ) : null}
          </button>
        ) : null}
      </div>
    </div>
  );
}
