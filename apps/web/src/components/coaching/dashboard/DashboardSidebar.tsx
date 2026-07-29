"use client";

import { useId, useState } from "react";
import { ChevronDown, X } from "lucide-react";

import { DASHBOARD, dash } from "./dashboardTheme";
import type { NavSection } from "./navConfig";
import {
  intentForView,
  type DashboardIntent,
  type DashboardView,
} from "./viewKeys";

export type DashboardSidebarProps = {
  coachName: string;
  view: DashboardView;
  sections: NavSection[];
  onNavigate: (view: DashboardView) => void;
  showClose?: boolean;
  onClose?: () => void;
};

export function DashboardSidebar({
  coachName,
  view,
  sections,
  onNavigate,
  showClose = false,
  onClose,
}: DashboardSidebarProps) {
  const activeIntent = intentForView(view);
  const navigationId = useId();
  const [manualExpansion, setManualExpansion] = useState<{
    view: DashboardView;
    intent: DashboardIntent | null;
  } | null>(null);
  const expandedIntent =
    manualExpansion?.view === view
      ? manualExpansion.intent
      : activeIntent === "hub"
        ? null
        : activeIntent;

  return (
    <div className={dash.sidebar}>
      <div className="flex items-start justify-between gap-2 px-4 pb-5 pt-5">
        <button
          type="button"
          onClick={() => onNavigate("today")}
          className="flex min-w-0 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70"
          aria-label="Open Coach Hub"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/vector-no-bg.png"
            alt=""
            className="h-8 w-8 shrink-0 rounded-[10px] bg-[#ff5a14]/10 p-1 object-contain"
          />
          <span className="min-w-0">
            <span className="block text-[16px] font-black tracking-[-0.02em] text-[#f5f5f4]">
              FitFo
            </span>
            <span
              className="block max-w-[170px] truncate text-[11px] font-medium text-[#b8b8c0]"
              title={coachName}
            >
              {coachName}
            </span>
          </span>
        </button>
        {showClose ? (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-lg border border-white/[0.1] bg-white/[0.04] p-2 text-[#b8b8c0] transition hover:bg-white/[0.08] hover:text-[#f5f5f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        ) : null}
      </div>

      <nav
        className="scrollarea flex flex-1 flex-col gap-2 overflow-y-auto px-3 pb-5"
        aria-label="Coach workspace"
      >
        <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#a0a0aa]">
          Workspaces
        </p>
        {sections.map((section) => {
          const sectionActive = section.id === activeIntent;
          const expanded = section.id !== "hub" && expandedIntent === section.id;
          const SectionIcon = section.icon;
          const panelId = `${navigationId}-${section.id}`;

          return (
            <section
              key={section.id}
              className={`overflow-hidden rounded-2xl border transition ${
                sectionActive
                  ? "border-[#ff5a14]/35 bg-[#ff5a14]/[0.07]"
                  : "border-transparent bg-transparent hover:border-white/[0.08] hover:bg-white/[0.025]"
              }`}
            >
              <div className="flex min-h-[58px] items-center">
                <button
                  type="button"
                  onClick={() => onNavigate(section.defaultView)}
                  aria-label={`Open ${section.label}`}
                  aria-current={
                    view === section.defaultView ? "page" : undefined
                  }
                  className="flex min-w-0 flex-1 items-center gap-3 self-stretch px-3 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#ff8a4c]/70"
                >
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                      sectionActive
                        ? "border-[#ff5a14]/30 bg-[#ff5a14]/15 text-[#ff8a4c]"
                        : "border-white/[0.08] bg-white/[0.04] text-[#b8b8c0]"
                    }`}
                  >
                    <SectionIcon size={19} strokeWidth={sectionActive ? 2.2 : 1.8} />
                  </span>
                  <span
                    className={`min-w-0 flex-1 truncate text-[13.5px] font-bold ${
                      sectionActive ? "text-[#f5f5f4]" : "text-[#d4d4d8]"
                    }`}
                  >
                    {section.label}
                  </span>
                </button>
                {section.id !== "hub" ? (
                  <button
                    type="button"
                    onClick={() =>
                      setManualExpansion({
                        view,
                        intent: expandedIntent === section.id ? null : section.id,
                      })
                    }
                    aria-label={`${expanded ? "Hide" : "Show"} ${section.label} links`}
                    aria-expanded={expanded}
                    aria-controls={panelId}
                    className="mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#a8a8b2] transition hover:bg-white/[0.06] hover:text-[#f5f5f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70"
                  >
                    <ChevronDown
                      size={16}
                      className={`transition-transform ${expanded ? "rotate-180" : ""}`}
                      aria-hidden
                    />
                  </button>
                ) : null}
              </div>

              {section.id !== "hub" && expanded ? (
                <div
                  id={panelId}
                  className="mx-3 mb-3 border-l border-white/[0.1] pl-3"
                >
                  {section.items.map((item) => {
                    const active =
                      view === item.key || (item.matchViews?.includes(view) ?? false);
                    const Icon = item.icon;
                    const count = item.count != null && item.count > 0 ? item.count : null;
                    const badgeStyle =
                      item.badgeTone === "danger"
                        ? { background: DASHBOARD.redBg, color: DASHBOARD.red }
                        : { background: DASHBOARD.accent, color: "#000" };
                    return (
                      <button
                        key={item.key}
                        type="button"
                        aria-label={count ? `${item.label}, ${count}` : item.label}
                        aria-current={active ? "page" : undefined}
                        onClick={() => onNavigate(item.key)}
                        className={`flex min-h-10 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60 ${
                          active
                            ? "bg-white/[0.08] font-bold text-[#f5f5f4]"
                            : "font-medium text-[#b8b8c0] hover:bg-white/[0.05] hover:text-[#f5f5f4]"
                        }`}
                      >
                        <Icon
                          size={16}
                          strokeWidth={active ? 2.1 : 1.75}
                          className="shrink-0"
                          style={{
                            color: active ? DASHBOARD.accentSoft : DASHBOARD.textFaint,
                          }}
                        />
                        <span className="flex-1 truncate text-left">{item.label}</span>
                        {count != null ? (
                          <span
                            className="inline-flex h-[19px] min-w-[19px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold"
                            style={badgeStyle}
                          >
                            {count}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </section>
          );
        })}
      </nav>

    </div>
  );
}
