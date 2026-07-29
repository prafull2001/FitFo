"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { DashboardSidebar } from "./DashboardSidebar";
import { DashboardTopBar } from "./DashboardTopBar";
import { DASHBOARD, dash } from "./dashboardTheme";
import { VIEW_CATEGORIES, VIEW_TITLES, type NavSection } from "./navConfig";
import type { DashboardView } from "./viewKeys";

export type CoachDashboardShellProps = {
  coachName: string;
  coachPhotoUrl?: string | null;
  view: DashboardView;
  sections: NavSection[];
  onNavigate: (view: DashboardView) => void;
  notifications: ReactNode;
  profileMenu: ReactNode;
  profileMenuOpen?: boolean;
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
  notifications,
  profileMenu,
  profileMenuOpen = false,
  onOpenProfileMenu,
  children,
  drawer,
}: CoachDashboardShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileNavRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const closeMobileNav = useCallback(() => {
    setMobileNavOpen(false);
  }, []);

  const handleNavigate = (next: DashboardView) => {
    onNavigate(next);
    closeMobileNav();
  };

  const title = VIEW_TITLES[view];
  const category = VIEW_CATEGORIES[view];

  useEffect(() => {
    if (!mobileNavOpen) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const menuButton = menuButtonRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const drawer = mobileNavRef.current;
    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const first =
      drawer?.querySelector<HTMLElement>('[aria-label="Close menu"]') ??
      drawer?.querySelector<HTMLElement>(focusableSelector);
    first?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMobileNav();
        return;
      }
      if (event.key !== "Tab" || !drawer) return;

      const focusable = Array.from(
        drawer.querySelectorAll<HTMLElement>(focusableSelector),
      ).filter((element) => !element.hasAttribute("disabled"));
      if (focusable.length === 0) return;
      const firstElement = focusable[0];
      const lastElement = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      (previouslyFocused ?? menuButton)?.focus();
    };
  }, [closeMobileNav, mobileNavOpen]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const desktopQuery = window.matchMedia("(min-width: 1280px)");
    const onDesktopChange = (event: MediaQueryListEvent) => {
      if (event.matches) closeMobileNav();
    };
    desktopQuery.addEventListener("change", onDesktopChange);
    return () => desktopQuery.removeEventListener("change", onDesktopChange);
  }, [closeMobileNav, mobileNavOpen]);

  return (
    <div
      className={`flex h-[100dvh] w-full overflow-hidden ${dash.page}`}
      style={
        {
          "--accent": DASHBOARD.accent,
          "--border-soft": DASHBOARD.borderSubtle,
          "--surface": DASHBOARD.card,
          "--surface-muted": DASHBOARD.elevated,
          "--text-secondary": DASHBOARD.textSecondary,
          "--text-muted": DASHBOARD.textMuted,
        } as CSSProperties
      }
    >
      {/* Desktop sidebar */}
      <aside className="hidden xl:block">
        <DashboardSidebar coachName={coachName} view={view} sections={sections} onNavigate={handleNavigate} />
      </aside>

      {/* Mobile drawer */}
      {mobileNavOpen ? (
        <div className="fixed inset-0 z-[80] flex xl:hidden">
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-[2px]"
            onMouseDown={closeMobileNav}
            aria-hidden
          />
          <div
            ref={mobileNavRef}
            id="coach-mobile-navigation"
            className="relative h-full shadow-2xl shadow-black/50"
            role="dialog"
            aria-modal="true"
            aria-label="Coach workspace navigation"
          >
            <DashboardSidebar
              coachName={coachName}
              view={view}
              sections={sections}
              onNavigate={handleNavigate}
              showClose
              onClose={closeMobileNav}
            />
          </div>
        </div>
      ) : null}

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <DashboardTopBar
          title={title}
          category={category}
          notifications={notifications}
          coachName={coachName}
          coachPhotoUrl={coachPhotoUrl}
          onOpenProfileMenu={onOpenProfileMenu}
          profileMenuOpen={profileMenuOpen}
          onMenuClick={() => setMobileNavOpen(true)}
          mobileNavOpen={mobileNavOpen}
          menuButtonRef={menuButtonRef}
        />

        {profileMenu}

        <div
          className={`scrollarea flex-1 ${
            view === "inbox" || view === "landing" ? "min-h-0 overflow-hidden" : "overflow-y-auto"
          }`}
        >
          {children}
        </div>
      </div>

      {drawer}
    </div>
  );
}
