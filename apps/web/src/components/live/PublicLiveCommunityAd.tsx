"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { fetch2on1PresaleStats } from "@/lib/coachingApi";
import { APP_STORE_URL, OPEN_APP_WEB_PATH, PLAY_STORE_URL } from "@/lib/siteUrls";

const COMMUNITY_PATH = "/coaching/jacob-and-nuno";

const PERKS = [
  "Train inside Jacob & Nuno's community",
  "Workouts, progress tracking & live coaching drops",
  "Free to download — Pro is optional",
] as const;

export function PublicLiveCommunityAd({
  initialMemberCount = null,
}: {
  initialMemberCount?: number | null;
}) {
  const [memberCount, setMemberCount] = useState<number | null>(initialMemberCount);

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
    <section className="overflow-hidden rounded-3xl border border-primary/25 bg-gradient-to-br from-primary/[0.14] via-surface to-surface shadow-[0_20px_60px_rgba(255,90,20,0.12)] md:sticky md:top-8">
      <div className="border-b border-primary/15 px-5 py-4">
        {memberCount != null && memberCount > 0 ? (
          <div className="inline-flex items-baseline gap-2 rounded-full border border-amber-400/35 bg-amber-500/10 px-3 py-1.5">
            <span className="text-lg font-bold tabular-nums tracking-tight text-text-primary">
              {memberCount.toLocaleString("en-US")}
            </span>
            <span className="pb-px text-[10px] font-bold uppercase tracking-[0.14em] text-text-muted">
              people in already
            </span>
          </div>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-primary-bright">
            <span className="h-2 w-2 animate-pulse rounded-full bg-primary" />
            Community growing fast
          </span>
        )}

        <h2 className="mt-4 text-[clamp(1.35rem,4.5vw,1.75rem)] font-bold leading-tight tracking-tight text-text-primary">
          Download FitFo. Join Jacob &amp; Nuno.
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-text-secondary">
          Watch free here. Then get the app to train with their community, follow
          the program, and show up to the next live.
        </p>
      </div>

      <div className="space-y-3 px-5 py-4">
        <ul className="space-y-2.5">
          {PERKS.map((perk) => (
            <li key={perk} className="flex items-start gap-2.5 text-sm text-text-secondary">
              <span
                aria-hidden
                className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/20 text-[11px] font-bold text-primary-bright"
              >
                ✓
              </span>
              <span>{perk}</span>
            </li>
          ))}
        </ul>

        <div className="rounded-2xl border border-primary/30 bg-primary/10 px-4 py-3 text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-primary-bright">
            Free to start
          </p>
          <p className="mt-1 text-base font-bold text-text-primary">
            Log workouts on the free plan
          </p>
          <p className="mt-1 text-xs text-text-muted">
            Upgrade to Pro anytime for imports and AI coaching.
          </p>
        </div>

        <div className="flex flex-col gap-2.5 pt-1">
          <a
            href={APP_STORE_URL}
            className="w-full rounded-2xl bg-primary px-5 py-3.5 text-center text-base font-bold text-black transition hover:bg-primary-bright"
          >
            Download FitFo free
          </a>
          {PLAY_STORE_URL ? (
            <a
              href={PLAY_STORE_URL}
              className="w-full rounded-2xl border border-border-soft bg-surface-muted px-5 py-3 text-center text-sm font-semibold text-text-primary transition hover:border-primary/35"
            >
              Get it on Google Play
            </a>
          ) : null}
          <Link
            href={COMMUNITY_PATH}
            className="w-full rounded-2xl border border-primary/35 bg-surface-muted px-5 py-3 text-center text-sm font-semibold text-primary-soft-text transition hover:border-primary/55 hover:text-primary-bright"
          >
            Join Jacob &amp; Nuno&apos;s community →
          </Link>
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
