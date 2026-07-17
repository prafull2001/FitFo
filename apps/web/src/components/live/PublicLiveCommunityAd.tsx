"use client";

import { useEffect, useState } from "react";

import { fetch2on1PresaleStats } from "@/lib/coachingApi";
import { APP_STORE_URL, OPEN_APP_WEB_PATH, PLAY_STORE_URL } from "@/lib/siteUrls";

const DEFAULT_COMMUNITY_PATH = "/coaching/jacob-and-nuno";

const PERKS = [
  "Train inside Jacob & Nuno's community",
  "Workouts, progress tracking & live coaching drops",
  "Free to download — Pro is optional",
] as const;

export function PublicLiveCommunityAd({
  communityPath = DEFAULT_COMMUNITY_PATH,
  initialMemberCount = null,
}: {
  communityPath?: string | null;
  initialMemberCount?: number | null;
}) {
  const [memberCount, setMemberCount] = useState<number | null>(initialMemberCount);
  const joinHref = (communityPath || "").trim() || DEFAULT_COMMUNITY_PATH;

  useEffect(() => {
    let cancelled = false;
    void fetch2on1PresaleStats()
      .then((stats) => {
        if (!cancelled) setMemberCount(stats.count);
      })
      .catch(() => {
        /* keep SSR count */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="overflow-hidden rounded-xl border border-primary/25 bg-surface md:sticky md:top-8">
      <div className="border-b border-primary/15 px-5 py-4">
        {memberCount != null && memberCount > 0 ? (
          <div className="inline-flex items-baseline gap-2 rounded border border-amber-400/35 bg-amber-500/10 px-3 py-1.5">
            <span className="text-lg font-bold tabular-nums tracking-tight text-text-primary">
              {memberCount.toLocaleString("en-US")}
            </span>
            <span className="pb-px text-[10px] font-bold uppercase tracking-[0.14em] text-text-muted">
              people in already
            </span>
          </div>
        ) : (
          <span className="inline-flex items-center gap-2 rounded border border-primary/35 bg-primary/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-primary-bright">
            <span className="h-2 w-2 animate-pulse rounded-full bg-primary" />
            Community growing fast
          </span>
        )}

        <h2 className="mt-4 text-[clamp(1.35rem,4.5vw,1.75rem)] font-bold leading-tight tracking-tight text-text-primary">
          Ready to join?
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-text-secondary">
          Watch free here. Open checkout in a new tab — this stream keeps playing.
        </p>
      </div>

      <div className="space-y-3 px-5 py-4">
        <ul className="space-y-2.5">
          {PERKS.map((perk) => (
            <li key={perk} className="flex items-start gap-2.5 text-sm text-text-secondary">
              <span
                aria-hidden
                className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded bg-primary/20 text-[11px] font-bold text-primary-bright"
              >
                ✓
              </span>
              <span>{perk}</span>
            </li>
          ))}
        </ul>

        <div className="flex flex-col gap-2.5 pt-1">
          <a
            href={joinHref}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full rounded-lg bg-primary px-5 py-3.5 text-center text-base font-bold text-black transition hover:bg-primary-bright"
          >
            Join now
          </a>
          <a
            href={APP_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full rounded-lg border border-border-soft bg-surface-muted px-5 py-3 text-center text-sm font-semibold text-text-primary transition hover:border-primary/35"
          >
            Download FitFo free
          </a>
          {PLAY_STORE_URL ? (
            <a
              href={PLAY_STORE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full rounded-lg border border-border-soft bg-surface-muted px-5 py-3 text-center text-sm font-semibold text-text-primary transition hover:border-primary/35"
            >
              Get it on Google Play
            </a>
          ) : null}
          <a
            href={OPEN_APP_WEB_PATH}
            className="text-center text-xs font-medium text-text-muted transition hover:text-text-secondary"
          >
            Already have the app? Open FitFo
          </a>
        </div>
      </div>
    </section>
  );
}
