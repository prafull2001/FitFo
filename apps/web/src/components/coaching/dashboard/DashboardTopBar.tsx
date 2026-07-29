"use client";

import type { ReactNode, Ref } from "react";
import { Menu } from "lucide-react";

import { dash } from "./dashboardTheme";

export type DashboardTopBarProps = {
  title: string;
  category: string;
  notifications: ReactNode;
  coachName: string;
  coachPhotoUrl?: string | null;
  onOpenProfileMenu: () => void;
  profileMenuOpen?: boolean;
  onMenuClick?: () => void;
  mobileNavOpen?: boolean;
  menuButtonRef?: Ref<HTMLButtonElement>;
};

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function DashboardTopBar({
  title,
  category,
  notifications,
  coachName,
  coachPhotoUrl,
  onOpenProfileMenu,
  profileMenuOpen = false,
  onMenuClick,
  mobileNavOpen = false,
  menuButtonRef,
}: DashboardTopBarProps) {
  return (
    <header className={dash.topBar}>
      {onMenuClick ? (
        <button
          ref={menuButtonRef}
          type="button"
          onClick={onMenuClick}
          className="-ml-1 rounded-lg border border-white/[0.1] bg-white/[0.035] p-2 text-[#b8b8c0] transition hover:bg-white/[0.08] hover:text-[#f5f5f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70 xl:hidden"
          aria-label="Open menu"
          aria-controls="coach-mobile-navigation"
          aria-expanded={mobileNavOpen}
        >
          <Menu size={20} />
        </button>
      ) : null}
      <div className="min-w-0">
        <p className="truncate text-[10px] font-bold uppercase tracking-[0.14em] text-[#a8a8b2]">
          {category}
        </p>
        <h1 className="m-0 mt-0.5 truncate text-[16px] font-bold tracking-[-0.015em] text-[#f5f5f4]">
          {title}
        </h1>
      </div>
      <div className="ml-auto flex items-center gap-3">
        {notifications}
        <button
          type="button"
          onClick={onOpenProfileMenu}
          className="flex h-10 items-center gap-[9px] rounded-full border border-white/[0.1] bg-[#151517] py-0 pl-1 pr-3 transition hover:border-white/[0.18] hover:bg-[#1d1d20] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70"
          aria-haspopup="dialog"
          aria-expanded={profileMenuOpen}
          aria-label={`Open settings for ${coachName}`}
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#ff5a14] text-[11px] font-bold text-black">
            {coachPhotoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={coachPhotoUrl}
                alt=""
                className="h-full w-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              initialsFrom(coachName)
            )}
          </span>
          <span className="hidden text-[13px] font-medium text-[#f5f5f4] sm:block">{coachName}</span>
        </button>
      </div>
    </header>
  );
}
