"use client";

import type { ReactNode } from "react";
import { KeyRound, Menu, Search } from "lucide-react";

import { dash } from "./dashboardTheme";

export type DashboardTopBarProps = {
  title: string;
  showClientSearch?: boolean;
  search?: string;
  onSearchChange?: (value: string) => void;
  onAddClient?: () => void;
  onGenerateAccessCode?: () => void;
  notifications: ReactNode;
  coachName: string;
  coachPhotoUrl?: string | null;
  onOpenProfileMenu: () => void;
  onMenuClick?: () => void;
};

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function DashboardTopBar({
  title,
  showClientSearch = false,
  search = "",
  onSearchChange,
  onAddClient,
  onGenerateAccessCode,
  notifications,
  coachName,
  coachPhotoUrl,
  onOpenProfileMenu,
  onMenuClick,
}: DashboardTopBarProps) {
  return (
    <header className={dash.topBar}>
      {onMenuClick ? (
        <button
          type="button"
          onClick={onMenuClick}
          className="-ml-1 rounded-md p-1.5 text-[#a1a1aa] hover:text-[#f5f5f4] md:hidden"
          aria-label="Open menu"
        >
          <Menu size={20} />
        </button>
      ) : null}
      <h1
        className={`m-0 truncate text-[16px] font-bold tracking-[-0.01em] text-[#f5f5f4] ${title ? "" : "sr-only"}`}
      >
        {title || "Today"}
      </h1>
      <div className="ml-auto flex items-center gap-3">
        {showClientSearch ? (
          <>
            <div className="flex h-[34px] items-center gap-2 rounded-[9px] border border-white/[0.08] bg-[#151517] px-3">
              <Search size={15} className="shrink-0 text-[#71717a]" />
              <input
                value={search}
                onChange={(e) => onSearchChange?.(e.target.value)}
                placeholder="Search clients"
                className="w-[140px] bg-transparent text-[13px] text-[#f5f5f4] outline-none placeholder:text-[#71717a] sm:w-[190px]"
              />
            </div>
            {onGenerateAccessCode ? (
              <button
                type="button"
                onClick={onGenerateAccessCode}
                className={`${dash.btnGhost} hidden sm:inline-flex gap-1.5`}
              >
                <KeyRound size={14} />
                Access code
              </button>
            ) : null}
            <button
              type="button"
              onClick={onAddClient}
              className={`${dash.btnAccent} hidden sm:inline-flex`}
            >
              Add client
            </button>
          </>
        ) : null}
        {notifications}
        <button
          type="button"
          onClick={onOpenProfileMenu}
          className="flex h-[34px] items-center gap-[9px] rounded-full border border-white/[0.08] bg-[#151517] py-0 pl-1 pr-3"
          aria-haspopup="dialog"
        >
          <span className="flex h-[26px] w-[26px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#ff5a14] text-[11px] font-bold text-black">
            {coachPhotoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={coachPhotoUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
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
