"use client";

import type { ReactNode } from "react";
import { Suspense, useCallback, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import {
  AdminPageHeader,
  ADMIN_PAGE_MAIN_WIDE_CLASS,
} from "@/components/admin/AdminPageHeader";
import { BOARD_TABS, BoardToolbar } from "@/components/admin/board/BoardChrome";
import { SkeletonBlock } from "@/components/admin/board/primitives";
import { ChurnSection } from "@/components/admin/board/sections/ChurnSection";
import { DataHubSection } from "@/components/admin/board/sections/DataHubSection";
import { CoachingSection } from "@/components/admin/board/sections/CoachingSection";
import { CommunitySection } from "@/components/admin/board/sections/CommunitySection";
import { DailySection } from "@/components/admin/board/sections/DailySection";
import { EngagementSection } from "@/components/admin/board/sections/EngagementSection";
import { ExecutiveSection } from "@/components/admin/board/sections/ExecutiveSection";
import { GrowthSection } from "@/components/admin/board/sections/GrowthSection";
import { MonetizationSection } from "@/components/admin/board/sections/MonetizationSection";
import { ReliabilitySection } from "@/components/admin/board/sections/ReliabilitySection";
import { RetentionSection } from "@/components/admin/board/sections/RetentionSection";
import { ScreensSection } from "@/components/admin/board/sections/ScreensSection";

/** Every section takes the same prop, so the registry can stay a plain map. */
const SECTION_COMPONENTS: Record<string, (props: { days: number }) => ReactNode> = {
  daily: DailySection,
  hub: () => <DataHubSection />,
  executive: ExecutiveSection,
  growth: GrowthSection,
  retention: RetentionSection,
  churn: ChurnSection,
  screens: ScreensSection,
  engagement: EngagementSection,
  monetization: MonetizationSection,
  coaching: CoachingSection,
  community: CommunitySection,
  reliability: ReliabilitySection,
};

const VALID_DAYS = new Set([7, 30, 90, 180, 365, 0]);

function BoardContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // "daily" is the default because it is the surface the team opens every
  // morning; the investor read-through starts one tab over at "executive".
  const rawTab = searchParams.get("s") ?? "daily";
  const activeSlug = SECTION_COMPONENTS[rawTab] ? rawTab : "daily";
  const showAll = searchParams.get("all") === "1";
  const parsedDays = Number(searchParams.get("d"));
  const days = VALID_DAYS.has(parsedDays) ? parsedDays : 30;

  // URL is the single source of truth for board state, so any view a developer
  // or investor is looking at is a link they can paste to someone else.
  const setParams = useCallback(
    (next: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(next)) {
        if (value === null) params.delete(key);
        else params.set(key, value);
      }
      router.replace(`?${params.toString()}`, { scroll: false });
    },
    [router, searchParams],
  );

  const visible = useMemo(
    () => (showAll ? BOARD_TABS : BOARD_TABS.filter((tab) => tab.slug === activeSlug)),
    [showAll, activeSlug],
  );

  return (
    <>
      <BoardToolbar
        activeSlug={activeSlug}
        onSelect={(slug) => setParams({ s: slug, all: null })}
        days={days}
        onDaysChange={(next) => setParams({ d: String(next) })}
        showAll={showAll}
        onToggleShowAll={() => setParams({ all: showAll ? null : "1" })}
      />

      <div className="space-y-8">
        {visible.map((tab) => {
          const Section = SECTION_COMPONENTS[tab.slug];
          return <Section key={`${tab.slug}-${days}`} days={days} />;
        })}
      </div>

      <p className="mt-10 border-t border-border-soft pt-6 text-xs leading-relaxed text-text-muted">
        Every number on this page is computed from FitFo&apos;s own Postgres tables at
        request time — no cached snapshots, no sampling. Where a metric can only be
        measured from the day its instrumentation shipped, the card says so rather than
        implying a longer history. Sections that read
        <span className="mx-1 font-semibold">not available yet</span>
        are waiting on a SQL migration, not broken.
      </p>
    </>
  );
}

export default function AdminBoardPage() {
  return (
    <main className={ADMIN_PAGE_MAIN_WIDE_CLASS}>
      <AdminPageHeader
        title="Data"
        description="One page for the whole company — board metrics, coaching ops, PostHog, and per-user lookups. Each metric shows its prior-period delta and definition."
      />
      <div className="mt-8">
        <Suspense fallback={<SkeletonBlock rows={6} />}>
          <BoardContent />
        </Suspense>
      </div>
    </main>
  );
}
