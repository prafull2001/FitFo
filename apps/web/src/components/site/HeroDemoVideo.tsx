"use client";

import type { CSSProperties } from "react";
import { useEffect, useRef } from "react";

/** Cropped hero export dimensions — container matches so nothing letterboxes. */
const HERO_VIDEO_W = 1170;
const HERO_VIDEO_H = 2532;
const PHONE_WIDTH = 280;

interface HeroDemoVideoProps {
  poster: string;
  src: string;
  label: string;
}

/**
 * Full-screen iOS recording shown as the phone itself. No nested PhoneFrame
 * bezel — the clip already includes the status bar and app chrome.
 */
export function HeroDemoVideo({ poster, src, label }: HeroDemoVideoProps) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

    const apply = () => {
      if (reduce.matches) {
        el.pause();
      } else {
        el.muted = true;
        void el.play().catch(() => {
          /* autoplay blocked */
        });
      }
    };

    apply();
    reduce.addEventListener("change", apply);
    return () => reduce.removeEventListener("change", apply);
  }, []);

  return (
    <div
      className="float relative mx-auto"
      style={
        {
          width: PHONE_WIDTH,
          maxWidth: "88vw",
          "--float-rotate": "-3deg",
        } as CSSProperties
      }
    >
      <div
        className="relative overflow-hidden rounded-[44px] border border-white/12 shadow-[0_28px_80px_-24px_rgba(0,0,0,0.75),0_12px_36px_-16px_rgba(0,0,0,0.45)]"
        style={{ aspectRatio: `${HERO_VIDEO_W} / ${HERO_VIDEO_H}` }}
      >
        <video
          ref={ref}
          aria-label={label}
          className="absolute inset-0 h-full w-full object-cover"
          muted
          loop
          playsInline
          preload="metadata"
          poster={poster}
        >
          <source src={src} type="video/mp4" />
        </video>
      </div>
    </div>
  );
}
