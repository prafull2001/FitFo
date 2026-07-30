"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

import { SITE_LOGO_SRC } from "@/lib/siteUrls";

const MENU_ITEMS = [
  { label: "Help", href: "/support" },
  { label: "Apply", href: "/coaching/applications" },
  { label: "Sign in", href: "/coaching/dashboard" },
] as const;

function AccountMenu() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current != null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const openMenu = () => {
    clearCloseTimer();
    setOpen(true);
  };

  const closeMenu = (delayMs = 0) => {
    clearCloseTimer();
    if (delayMs <= 0) {
      setOpen(false);
      return;
    }
    closeTimerRef.current = setTimeout(() => {
      setOpen(false);
      closeTimerRef.current = null;
    }, delayMs);
  };

  useEffect(() => {
    return () => clearCloseTimer();
  }, []);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        closeMenu();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative"
      onMouseEnter={openMenu}
      onMouseLeave={() => closeMenu(140)}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => (open ? closeMenu() : openMenu())}
        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium outline-none transition sm:text-sm ${
          open
            ? "bg-surface-muted text-text-primary"
            : "text-text-secondary hover:bg-surface-muted hover:text-text-primary"
        }`}
      >
        More
        <ChevronDown
          aria-hidden
          className={`h-3.5 w-3.5 transition-transform duration-200 ease-out ${
            open ? "rotate-180" : ""
          }`}
          strokeWidth={2.2}
        />
      </button>

      <div
        role="menu"
        aria-label="More"
        aria-hidden={!open}
        className={`absolute right-0 top-[calc(100%+8px)] z-50 min-w-[160px] origin-top-right rounded-xl border border-border-soft bg-bg p-1.5 shadow-lg transition-[opacity,transform,visibility] duration-200 ease-out ${
          open
            ? "pointer-events-auto visible translate-y-0 scale-100 opacity-100"
            : "pointer-events-none invisible -translate-y-1.5 scale-[0.98] opacity-0"
        }`}
      >
        {MENU_ITEMS.map((item) => (
          <Link
            key={item.href}
            role="menuitem"
            tabIndex={open ? 0 : -1}
            href={item.href}
            onClick={() => closeMenu()}
            className="block rounded-lg px-3 py-2 text-sm font-medium text-text-secondary no-underline transition hover:bg-surface-muted hover:text-text-primary"
          >
            {item.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

/** Coach-portal chrome only — no consumer home, admin, or public sign-in links. */
export function CoachingShell() {
  const pathname = usePathname();
  const onDashboard = pathname.startsWith("/coaching/dashboard");

  return (
    <header className="sticky top-0 z-50 shrink-0 border-b border-border-soft bg-bg/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-8">
        <Link
          href="/coaching"
          aria-label="FitFo coaching home"
          className="flex shrink-0 items-center gap-2.5 transition-opacity hover:opacity-90"
        >
          <Image
            src={SITE_LOGO_SRC}
            alt=""
            width={32}
            height={32}
            className="h-8 w-8 object-contain"
          />
          <span className="flex flex-col leading-none">
            <span
              className="text-sm font-bold text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              FitFo
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
              Coaching
            </span>
          </span>
        </Link>

        <nav className="flex items-center gap-2 sm:gap-3">
          {onDashboard ? (
            <Link
              href="/coaching"
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:bg-surface-muted hover:text-text-primary sm:text-sm"
            >
              Coach home
            </Link>
          ) : (
            <>
              <AccountMenu />
              <Link
                href="/coaching/join"
                className="rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-black transition hover:bg-primary-bright sm:px-4 sm:text-sm"
              >
                Get started
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
