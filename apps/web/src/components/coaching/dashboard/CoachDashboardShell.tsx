"use client";

import { useState, type CSSProperties, type ReactNode } from "react";

import { DashboardSidebar } from "./DashboardSidebar";
import { DashboardTopBar } from "./DashboardTopBar";
import { dash } from "./dashboardTheme";
import { VIEW_TITLES, type NavSection } from "./navConfig";
import type { DashboardView } from "./viewKeys";

export type CoachDashboardShellProps = {
  coachName: string;
  coachPhotoUrl?: string | null;
  view: DashboardView;
  sections: NavSection[];
  onNavigate: (view: DashboardView) => void;
  search: string;
  onSearchChange: (v: string) => void;
  onAddClient: () => void;
  onGenerateAccessCode?: () => void;
  notifications: ReactNode;
  profileMenu: ReactNode;
  onOpenProfileMenu: () => void;
  children: ReactNode;
  drawer?: ReactNode;
};

export function CoachDashboardShell({
  coachName,
  coachPhotoUrl,
  view,
  sections,
  onNavigate,
  search,
  onSearchChange,
  onAddClient,
  onGenerateAccessCode,
  notifications,
  profileMenu,
  onOpenProfileMenu,
  children,
  drawer,
}: CoachDashboardShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const handleNavigate = (next: DashboardView) => {
    onNavigate(next);
    setMobileNavOpen(false);
  };

  const title = VIEW_TITLES[view];

  return (
    <div
      className={`flex h-[100dvh] w-full overflow-hidden ${dash.page}`}
      style={{ "--accent": "#ff5a14" } as CSSProperties}
    >
      {/* Desktop sidebar */}
      <aside className="hidden md:block">
        <DashboardSidebar coachName={coachName} view={view} sections={sections} onNavigate={handleNavigate} />
      </aside>

      {/* Mobile drawer */}
      {mobileNavOpen ? (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMobileNavOpen(false)} />
          <div className="relative">
            <DashboardSidebar
              coachName={coachName}
              view={view}
              sections={sections}
              onNavigate={handleNavigate}
              showClose
              onClose={() => setMobileNavOpen(false)}
            />
          </div>
        </div>
      ) : null}

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <DashboardTopBar
          title={title}
          showClientSearch={view === "clients"}
          search={search}
          onSearchChange={onSearchChange}
          onAddClient={onAddClient}
          onGenerateAccessCode={onGenerateAccessCode}
          notifications={notifications}
          coachName={coachName}
          coachPhotoUrl={coachPhotoUrl}
          onOpenProfileMenu={onOpenProfileMenu}
          onMenuClick={() => setMobileNavOpen(true)}
        />

        {profileMenu}

        <div className="scrollarea flex-1 overflow-y-auto">{children}</div>
      </div>

      {drawer}
    </div>
  );
}
