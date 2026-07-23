"use client";

import { X } from "lucide-react";

import { DASHBOARD, dash } from "./dashboardTheme";
import type { NavSection } from "./navConfig";
import type { DashboardView } from "./viewKeys";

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
  return (
    <div className={dash.sidebar}>
      <div className="flex items-center justify-between gap-2 px-[18px] pt-5 pb-[18px]">
        <div className="flex min-w-0 items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/vector-no-bg.png" alt="" className="h-6 w-6 shrink-0 object-contain opacity-95" />
          <span
            className="truncate text-[15px] font-bold tracking-[-0.01em] text-[#f5f5f4]"
            title={coachName}
          >
            {coachName}
          </span>
        </div>
        {showClose ? (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-md p-1.5 text-[#71717a] hover:text-[#f5f5f4]"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        ) : null}
      </div>

      <nav className="scrollarea flex flex-1 flex-col gap-5 overflow-y-auto px-3 pb-5">
        {sections.map((section) => (
          <div key={section.id} className="flex flex-col gap-0.5">
            {section.label ? <p className={`mb-1 ${dash.sectionLabel}`}>{section.label}</p> : null}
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
                  className={`flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2.5 text-[14px] transition ${
                    active ? dash.navActive : dash.navIdle
                  }`}
                >
                  <Icon
                    size={18}
                    strokeWidth={active ? 2 : 1.75}
                    className="shrink-0"
                    style={{ color: active ? DASHBOARD.accent : DASHBOARD.textMuted }}
                  />
                  <span className="flex-1 truncate text-left">{item.label}</span>
                  {count != null ? (
                    <span
                      className="inline-flex h-[19px] min-w-[19px] items-center justify-center rounded-[9px] px-1.5 text-[11px] font-bold"
                      style={badgeStyle}
                    >
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );
}
