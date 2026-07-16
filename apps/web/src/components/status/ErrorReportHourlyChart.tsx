"use client";

import { useEffect, useMemo, useRef } from "react";

import type { ErrorHourBucket } from "@/lib/publicStatus";

function formatHourLabel(value: string) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    timeZoneName: "short",
  });
}

export function ErrorReportHourlyChart({
  buckets,
  totals,
}: {
  buckets: ErrorHourBucket[];
  totals: { last_hour: number; last_24h: number; last_7d: number };
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const maxCount = useMemo(
    () => Math.max(1, ...buckets.map((bucket) => bucket.count)),
    [buckets],
  );

  const recent = buckets;

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const scrollToNewest = () => {
      scroller.scrollLeft = scroller.scrollWidth - scroller.clientWidth;
    };
    scrollToNewest();
    const frame = requestAnimationFrame(scrollToNewest);
    return () => cancelAnimationFrame(frame);
  }, [buckets]);

  return (
    <section className="mt-10">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h3 className="text-sm font-bold uppercase tracking-[0.2em] text-[var(--text-muted)]">
            Error reports
          </h3>
          <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-[var(--text-secondary)]">
            Hourly count of app error reports from users who tapped notify support.
            Scroll the timeline to see earlier hours.
          </p>
        </div>
        <div className="flex flex-wrap gap-3 text-[12px] text-[var(--text-muted)]">
          <span>
            Last hour:{" "}
            <strong className="text-[var(--text-primary)]">{totals.last_hour}</strong>
          </span>
          <span>
            24h:{" "}
            <strong className="text-[var(--text-primary)]">{totals.last_24h}</strong>
          </span>
          <span>
            7d:{" "}
            <strong className="text-[var(--text-primary)]">{totals.last_7d}</strong>
          </span>
        </div>
      </div>

      <div
        ref={scrollerRef}
        className="mt-5 overflow-x-auto rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] px-4 py-5 sm:px-6"
        aria-label="Hourly error report timeline"
      >
        <div className="flex min-w-max items-end gap-2 pb-2">
          {recent.map((bucket) => {
            const heightPct = Math.max(8, Math.round((bucket.count / maxCount) * 100));
            const active = bucket.count > 0;
            return (
              <div
                key={bucket.hour_start}
                className="group flex w-8 flex-col items-center justify-end"
                title={`${formatHourLabel(bucket.hour_start)} — ${bucket.count} report${bucket.count === 1 ? "" : "s"}`}
              >
                <span className="mb-1 text-[10px] font-semibold tabular-nums text-[var(--text-muted)] opacity-0 transition group-hover:opacity-100">
                  {bucket.count || ""}
                </span>
                <div
                  className={`w-full rounded-t-md transition ${
                    active ? "bg-[var(--primary)]" : "bg-white/10"
                  }`}
                  style={{ height: `${heightPct}px`, minHeight: "8px", maxHeight: "120px" }}
                />
                <span className="mt-2 origin-top-left -rotate-45 whitespace-nowrap text-[9px] text-[var(--text-muted)]">
                  {new Date(bucket.hour_start).toLocaleString("en-US", {
                    month: "numeric",
                    day: "numeric",
                    hour: "numeric",
                  })}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <p className="mt-3 text-[12px] text-[var(--text-muted)]">
        Scroll horizontally to move through the last 7 days of hourly buckets (UTC).
      </p>
    </section>
  );
}
