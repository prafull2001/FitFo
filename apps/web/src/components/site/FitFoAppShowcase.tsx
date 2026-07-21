"use client";

import { useEffect, useRef, useState } from "react";

import { PhoneFrame } from "@/components/site/PhoneFrame";

export const FITFO_APP_SHOTS = [
  {
    src: "/assets/app/01-coach-profile.png",
    alt: "Coach profile in FitFo",
    label: "Your coach",
  },
  {
    src: "/assets/app/02-hub.png",
    alt: "Member hub with today’s plan and macros",
    label: "Your hub",
  },
  {
    src: "/assets/app/03-training-plan.png",
    alt: "Training plan week view",
    label: "Training plan",
  },
  {
    src: "/assets/app/04-finish-workout.png",
    alt: "Finish workout screen",
    label: "Log workouts",
  },
  {
    src: "/assets/app/05-coach-chat.png",
    alt: "Direct chat with your coach",
    label: "Coach chat",
  },
  {
    src: "/assets/app/06-check-in.png",
    alt: "Weekly check-in",
    label: "Check-ins",
  },
  {
    src: "/assets/app/07-community.png",
    alt: "Community room",
    label: "Community",
  },
  {
    src: "/assets/app/08-nutrition.png",
    alt: "Nutrition and meal logging",
    label: "Nutrition",
  },
] as const;

type FitFoAppShowcaseProps = {
  /** Phone frame width in px. */
  width?: number;
  className?: string;
  /** Caption style for dark marketing pages vs the main landing. */
  tone?: "marketing" | "landing";
  /** Soft ambient float on the phone frame. */
  float?: boolean | "slow";
  /** Force the orange glow (defaults on for marketing). */
  glow?: boolean;
  /** Hide caption + dots for tighter hero compositions. */
  compact?: boolean;
};

/**
 * Rotating phone showcase of real FitFo member screens — shared by the main
 * landing and coaching presale / marketing pages.
 */
export function FitFoAppShowcase({
  width = 280,
  className = "",
  tone = "marketing",
  float = false,
  glow,
  compact = false,
}: FitFoAppShowcaseProps) {
  const [idx, setIdx] = useState(0);
  const holdUntil = useRef(0);
  const shot = FITFO_APP_SHOTS[idx] ?? FITFO_APP_SHOTS[0];

  useEffect(() => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    const id = window.setInterval(() => {
      if (Date.now() < holdUntil.current || document.hidden) return;
      setIdx((i) => (i + 1) % FITFO_APP_SHOTS.length);
    }, 3500);
    return () => window.clearInterval(id);
  }, []);

  const go = (i: number) => {
    holdUntil.current = Date.now() + 10_000;
    setIdx(i);
  };

  const captionClass =
    tone === "landing"
      ? "mt-5 text-center text-[14px] font-medium text-[#a39b94]"
      : "mt-5 text-center text-[14px] font-medium text-[#d4d4d8]";

  return (
    <div className={`mx-auto flex max-w-[360px] flex-col items-center ${className}`}>
      <PhoneFrame
        key={shot.src}
        src={shot.src}
        alt={shot.alt}
        width={width}
        glow={glow ?? tone === "marketing"}
        float={float}
        priority={idx === 0}
      />
      {compact ? null : (
        <>
          <p className={captionClass}>{shot.label}</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2" aria-label="App screens">
            {FITFO_APP_SHOTS.map((row, i) => (
              <button
                key={row.src}
                type="button"
                aria-label={row.label}
                aria-current={i === idx ? "true" : undefined}
                onClick={() => go(i)}
                className={`h-2 w-2 rounded-full transition ${
                  i === idx
                    ? "bg-[#ff6a2c]"
                    : tone === "landing"
                      ? "bg-white/15 hover:bg-white/30"
                      : "bg-white/20 hover:bg-white/35"
                }`}
              />
            ))}
          </div>
        </>
      )}
      {compact ? (
        <div className="mt-4 flex flex-wrap justify-center gap-1.5" aria-label="App screens">
          {FITFO_APP_SHOTS.map((row, i) => (
            <button
              key={row.src}
              type="button"
              aria-label={row.label}
              aria-current={i === idx ? "true" : undefined}
              onClick={() => go(i)}
              className={`h-1.5 rounded-full transition-all ${
                i === idx
                  ? "w-5 bg-[#ff6a2c]"
                  : "w-1.5 bg-white/20 hover:bg-white/35"
              }`}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
