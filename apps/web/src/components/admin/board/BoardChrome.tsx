"use client";

import type { LucideIcon } from "lucide-react";
import {
  Activity,
  BarChart3,
  CalendarClock,
  Gauge,
  HeartPulse,
  LayoutDashboard,
  LineChart,
  Repeat,
  ShieldAlert,
  Sparkles,
  UserMinus,
  Users2,
  Wallet,
} from "lucide-react";

export interface BoardTab {
  slug: string;
  label: string;
  icon: LucideIcon;
  /** One line on what question this section answers. */
  blurb: string;
}

/**
 * The board's table of contents. Order is deliberate: it reads top-down as a
 * story — how big are we, where do people come from, do they stay, why do they
 * leave, what do they touch, how deep do they go, do they pay, does coaching
 * work, is it social, and is it up.
 */
export const BOARD_TABS: BoardTab[] = [
  {
    slug: "daily",
    label: "Daily",
    icon: CalendarClock,
    blurb: "Yesterday in one row: sales by provider, users, churn, joins.",
  },
  {
    slug: "hub",
    label: "Data hub",
    icon: BarChart3,
    blurb: "PostHog, per-user dumps, product pulse, and revenue shortcuts.",
  },
  {
    slug: "executive",
    label: "Executive",
    icon: Sparkles,
    blurb: "The nine numbers that describe the company.",
  },
  {
    slug: "growth",
    label: "Growth",
    icon: LineChart,
    blurb: "Signups, activation, and where users come from.",
  },
  {
    slug: "retention",
    label: "Retention",
    icon: Repeat,
    blurb: "Cohort curves — who is still here weeks later.",
  },
  {
    slug: "churn",
    label: "Churn",
    icon: UserMinus,
    blurb: "Why people leave, and who is about to.",
  },
  {
    slug: "screens",
    label: "Screens",
    icon: LayoutDashboard,
    blurb: "Page-by-page usage and every dead end.",
  },
  {
    slug: "engagement",
    label: "Engagement",
    icon: Activity,
    blurb: "Depth of use: workouts, volume, streaks.",
  },
  {
    slug: "monetization",
    label: "Money",
    icon: Wallet,
    blurb: "MRR, trials, plan mix, refunds, GMV.",
  },
  {
    slug: "coaching",
    label: "Coaching",
    icon: HeartPulse,
    blurb: "Per-coach delivery quality and economics.",
  },
  {
    slug: "community",
    label: "Community",
    icon: Users2,
    blurb: "Feed, friends, challenges, moderation load.",
  },
  {
    slug: "reliability",
    label: "Reliability",
    icon: ShieldAlert,
    blurb: "Crashes, API health, and the dev punchlist.",
  },
];

export const BOARD_WINDOW_OPTIONS = [
  { days: 7, label: "7d" },
  { days: 30, label: "30d" },
  { days: 90, label: "90d" },
  { days: 180, label: "6mo" },
  { days: 365, label: "1y" },
  { days: 0, label: "All" },
] as const;

export function BoardToolbar({
  activeSlug,
  onSelect,
  days,
  onDaysChange,
  showAll,
  onToggleShowAll,
}: {
  activeSlug: string;
  onSelect: (slug: string) => void;
  days: number;
  onDaysChange: (days: number) => void;
  showAll: boolean;
  onToggleShowAll: () => void;
}) {
  return (
    <div className="sticky top-0 z-30 -mx-4 mb-8 border-b border-border bg-bg/95 px-4 pt-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-10 lg:px-10">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
        <div className="flex items-center gap-1 rounded-lg border border-border bg-surface/60 p-0.5">
          {BOARD_WINDOW_OPTIONS.map((option) => (
            <button
              key={option.days}
              type="button"
              onClick={() => onDaysChange(option.days)}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold tabular-nums transition ${
                days === option.days
                  ? "bg-primary text-black"
                  : "text-text-muted hover:text-text-primary"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleShowAll}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
              showAll
                ? "border-primary/50 bg-primary-soft text-primary-soft-text"
                : "border-border text-text-muted hover:text-text-primary"
            }`}
            title="Mount every section at once — the read-through / investor view."
          >
            <Gauge className="h-3.5 w-3.5" />
            {showAll ? "Full read-through" : "Show everything"}
          </button>
        </div>
      </div>

      <nav className="-mb-px flex gap-0.5 overflow-x-auto pb-px" aria-label="Board sections">
        {BOARD_TABS.map((tab) => {
          const active = !showAll && tab.slug === activeSlug;
          return (
            <button
              key={tab.slug}
              type="button"
              onClick={() => onSelect(tab.slug)}
              title={tab.blurb}
              className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm transition ${
                active
                  ? "border-primary font-semibold text-text-primary"
                  : "border-transparent text-text-muted hover:text-text-primary"
              }`}
            >
              <tab.icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
