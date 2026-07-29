"use client";

import type { DashboardView } from "./viewKeys";
import { DASHBOARD } from "./dashboardTheme";

type SectionTabKey = Extract<DashboardView, "clients" | "checkins" | "plans">;

type SectionTab = {
  key: SectionTabKey;
  label: string;
  count: number;
  tone: "accent" | "danger";
};

export interface ClientsSectionTabsProps {
  view: DashboardView;
  clientsAtRisk: number;
  missingDailyLogs: number;
  plansNeedingReview: number;
  onNavigate: (view: DashboardView) => void;
}

/** Sub-tab bar that merges Clients, Check-ins, and Plans into one section. */
export function ClientsSectionTabs({
  view,
  clientsAtRisk,
  missingDailyLogs,
  plansNeedingReview,
  onNavigate,
}: ClientsSectionTabsProps) {
  const tabs: SectionTab[] = [
    { key: "clients", label: "Clients", count: clientsAtRisk, tone: "danger" },
    { key: "checkins", label: "Check-ins", count: missingDailyLogs, tone: "accent" },
    { key: "plans", label: "Plans", count: plansNeedingReview, tone: "accent" },
  ];

  return (
    <div
      className="sticky top-0 z-20 mb-4 flex items-center gap-1 border-b bg-[#070708]/95 pt-1 backdrop-blur-md"
      style={{ borderColor: DASHBOARD.border }}
    >
      {tabs.map((tab) => {
        const active = view === tab.key;
        const badge = tab.count > 0 ? tab.count : null;
        const badgeStyle =
          tab.tone === "danger"
            ? { background: DASHBOARD.redBg, color: DASHBOARD.red }
            : { background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft };
        return (
          <button
            key={tab.key}
            type="button"
            onClick={() => onNavigate(tab.key)}
            aria-current={active ? "page" : undefined}
            className="relative flex items-center gap-1.5 px-3 pb-2.5 pt-1 text-[13.5px] font-semibold transition"
            style={{ color: active ? DASHBOARD.text : DASHBOARD.textMuted }}
          >
            {tab.label}
            {badge != null ? (
              <span
                className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums"
                style={badgeStyle}
              >
                {badge}
              </span>
            ) : null}
            {active ? (
              <span
                className="absolute inset-x-0 -bottom-px h-0.5 rounded-full"
                style={{ background: DASHBOARD.accent }}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
