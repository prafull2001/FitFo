"use client";

import { useEffect, useState } from "react";

import { fetchPresaleStats } from "@/lib/coachingApi";

export type PresaleSpotCounterProps = {
  handle: string;
  coachFirstName?: string;
  initialCount?: number | null;
  initialCap?: number | null;
  className?: string;
};

export function PresaleSpotCounter({
  handle,
  coachFirstName,
  initialCount = null,
  initialCap = null,
  className = "",
}: PresaleSpotCounterProps) {
  const [count, setCount] = useState<number | null>(initialCount);
  const [cap, setCap] = useState<number | null>(initialCap);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const stats = await fetchPresaleStats(handle);
        if (!cancelled) {
          setCount(stats.count);
          setCap(stats.cap);
        }
      } catch {
        /* keep SSR seed */
      }
    };
    void refresh();
    const id = window.setInterval(() => void refresh(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [handle]);

  if (count == null || cap == null || count <= 0) {
    return (
      <div
        className={`inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3.5 py-1.5 ${className}`}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full bg-primary"
          style={{ boxShadow: "0 0 10px rgba(255,90,20,.75)" }}
        />
        <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
          Now enrolling
        </span>
      </div>
    );
  }

  const pct = cap > 0 ? Math.min(100, Math.round((count / cap) * 100)) : 0;
  const spotsLeft = Math.max(0, cap - count);
  const name = coachFirstName?.trim();

  return (
    <div
      className={`rounded-2xl border border-primary/25 bg-linear-to-br from-primary/10 to-transparent px-4 py-3.5 ${className}`}
    >
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary">
            Spots reserved
          </p>
          <p
            className="mt-1 text-[28px] font-bold leading-none tracking-[-0.03em] tabular-nums text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {count.toLocaleString("en-US")}
            <span className="text-[18px] font-semibold text-text-muted">/{cap.toLocaleString("en-US")}</span>
          </p>
        </div>
        <p className="pb-0.5 text-right text-[12px] leading-snug text-text-secondary">
          {spotsLeft > 0 ? (
            <>
              <span className="font-semibold text-text-primary">{spotsLeft}</span> left
            </>
          ) : (
            <span className="font-semibold text-primary">Full</span>
          )}
        </p>
      </div>

      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/8">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-700 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>

      {name ? (
        <p className="mt-2.5 text-[12px] leading-relaxed text-text-muted">
          {count} {count === 1 ? "person has" : "people have"} reserved with {name}.
        </p>
      ) : null}
    </div>
  );
}
