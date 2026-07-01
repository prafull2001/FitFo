"use client";

import { type MouseEvent, useCallback, useRef } from "react";

const TARGET_ID = "creators";
const STRIP_HIT_CLASS = "see-strip-hit";
const ARROW_HIT_CLASS = "see-app-link-arrow-hit";

const LIVE_COUNT_LABEL = "20k+";

interface SeeTheAppLinkProps {
  className?: string;
}

/** Hero CTA → smooth scroll + strip pulse on `#creators`. Live dot + count replace “See the app ↓”. */
export function SeeTheAppLink({ className }: SeeTheAppLinkProps) {
  const rnHitRef = useRef<HTMLSpanElement | null>(null);
  const stripClearRef = useRef<number | undefined>(undefined);
  const rnHitClearRef = useRef<number | undefined>(undefined);

  const onClick = useCallback((e: MouseEvent<HTMLAnchorElement>) => {
    const el =
      typeof document !== "undefined" ? document.getElementById(TARGET_ID) : null;
    const motionOk =
      typeof window !== "undefined" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!el || !motionOk) return;

    e.preventDefault();

    el.classList.remove(STRIP_HIT_CLASS);
    void el.offsetWidth;
    el.classList.add(STRIP_HIT_CLASS);
    window.clearTimeout(stripClearRef.current);
    stripClearRef.current = window.setTimeout(() => {
      stripClearRef.current = undefined;
      el.classList.remove(STRIP_HIT_CLASS);
    }, 1200);

    const rn = rnHitRef.current;
    if (rn) {
      rn.classList.remove(ARROW_HIT_CLASS);
      void rn.offsetWidth;
      rn.classList.add(ARROW_HIT_CLASS);
      window.clearTimeout(rnHitClearRef.current);
      rnHitClearRef.current = window.setTimeout(() => {
        rnHitClearRef.current = undefined;
        rn.classList.remove(ARROW_HIT_CLASS);
      }, 680);
    }

    queueMicrotask(() => {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, []);

  return (
    <a
      href={`#${TARGET_ID}`}
      onClick={onClick}
      className={`inline-flex max-w-[100%] items-center gap-[0.42rem] underline-offset-4 ${className ?? ""}`}
      title="20k+ right now: scroll to meet our creators"
      aria-label="Live: over 20k people lifting right now. Jump to our creator board."
    >
      <span className="relative inline-flex h-2 w-2 shrink-0 items-center justify-center">
        <span
          aria-hidden
          className="see-app-live-dot absolute inset-0 rounded-full bg-emerald-400"
        />
      </span>
      <span className="tabular-nums whitespace-nowrap">
        <span className="font-semibold text-white/78">{LIVE_COUNT_LABEL}</span>
      </span>
      <span
        ref={rnHitRef}
        aria-hidden
        className="shrink-0 text-[13px] font-semibold lowercase tracking-[0.04em] text-white/52"
      >
        rn
      </span>
    </a>
  );
}
