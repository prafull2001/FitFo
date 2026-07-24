"use client";

import { useEffect, useMemo, useState } from "react";

import { AddToCalendarPrompt } from "@/components/coaching/AddToCalendarPrompt";
import {
  buildLiveCalendarLinks,
  hasSeenLiveCalendarPrompt,
  markLiveCalendarPromptSeen,
} from "@/lib/liveCalendarLinks";
import {
  formatFirstCallSchedule,
  getCountdownParts,
  getFirstPublicCallAt,
  type PublicLiveSlug,
} from "@/lib/publicLiveApi";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function CountdownUnit({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-[4.25rem] flex-col items-center gap-1.5">
      <div className="w-full rounded-2xl border border-white/10 bg-black/40 px-3 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
        <p className="text-center text-[clamp(1.75rem,6vw,2.5rem)] font-bold tabular-nums leading-none tracking-tight text-white">
          {value}
        </p>
      </div>
      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">
        {label}
      </p>
    </div>
  );
}

export function PublicLiveLaunchCountdown({
  slug,
  coachTitle,
}: {
  slug: PublicLiveSlug;
  coachTitle: string;
}) {
  const target = useMemo(() => getFirstPublicCallAt(), []);
  const [now, setNow] = useState(() => new Date());
  const [calendarPromptOpen, setCalendarPromptOpen] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const calendarLinks = useMemo(() => {
    if (!target) return null;
    return buildLiveCalendarLinks({
      startsAt: target,
      title: `${coachTitle} — FitFo live call`,
      details: "Join free on FitFo when the room opens.",
      location: "FitFo app",
      uidSeed: `public-live-${slug}`,
    });
  }, [coachTitle, slug, target]);

  const calendarPromptSeed = `public-live:${slug}:${target?.toISOString() ?? "none"}`;

  const maybeOpenCalendarPrompt = () => {
    if (!calendarLinks || !target || hasSeenLiveCalendarPrompt(calendarPromptSeed)) return;
    markLiveCalendarPromptSeen(calendarPromptSeed);
    setCalendarPromptOpen(true);
  };

  if (!target) return null;

  const parts = getCountdownParts(target, now);
  const hasStarted = parts.totalMs <= 0;
  const scheduleLabel = formatFirstCallSchedule(target);
  const showDays = parts.days > 0;

  return (
    <>
      <div
        className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[radial-gradient(ellipse_at_center,rgba(255,90,20,0.16),transparent_58%),linear-gradient(180deg,#0a0a0a_0%,#000_100%)] px-6 py-10 text-center"
        onPointerDown={maybeOpenCalendarPrompt}
      >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(255,106,34,0.12),transparent_45%)]" />

      <div className="relative z-10 flex w-full max-w-md flex-col items-center gap-5">
        <span className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-primary-bright">
          <span className="h-2 w-2 animate-pulse rounded-full bg-primary" />
          Launch day
        </span>

        {hasStarted ? (
          <>
            <div className="space-y-2">
              <p className="text-[clamp(1.35rem,4.5vw,1.85rem)] font-bold leading-tight tracking-tight text-white">
                Going live soon
              </p>
              <p className="text-sm leading-relaxed text-text-secondary">
                {coachTitle}&apos;s first call is starting. This page will connect
                automatically when the room opens.
              </p>
            </div>
            <div className="flex items-center gap-2 rounded-full border border-red-500/30 bg-red-500/10 px-4 py-2">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-400" />
              <span className="text-xs font-bold uppercase tracking-wide text-red-200">
                Stand by
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-2">
              <p className="text-[clamp(1.35rem,4.5vw,1.85rem)] font-bold leading-tight tracking-tight text-white">
                First live call starts in
              </p>
              <p className="text-sm leading-relaxed text-text-secondary">
                {slug === "jacob-and-nuno"
                  ? "Jacob & Nuno are opening the room for launch day."
                  : `${coachTitle} opens the room for launch day.`}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-4">
              {showDays ? (
                <CountdownUnit label="Days" value={pad(parts.days)} />
              ) : null}
              <CountdownUnit label="Hours" value={pad(parts.hours)} />
              <CountdownUnit label="Min" value={pad(parts.minutes)} />
              <CountdownUnit label="Sec" value={pad(parts.seconds)} />
            </div>

            <p className="max-w-sm text-xs leading-relaxed text-text-muted">
              {scheduleLabel}
              {" · "}
              Keep this page open. You&apos;ll join free when we go live.
            </p>
          </>
        )}
      </div>
    </div>
      {calendarLinks ? (
        <AddToCalendarPrompt
          open={calendarPromptOpen}
          onClose={() => setCalendarPromptOpen(false)}
          whenLabel={scheduleLabel}
          links={calendarLinks}
          subtitle="Save the launch-day call to your calendar."
        />
      ) : null}
    </>
  );
}
