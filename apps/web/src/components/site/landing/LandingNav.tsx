"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

import { NavMenu, type NavMenuLink } from "@/components/site/NavMenu";
import { SiteFullLogo } from "@/components/site/SiteFullLogo";

const SHELL = "mx-auto w-full max-w-[1180px] px-4 sm:px-6 md:px-8";

type NavDropdownItem = {
  label: string;
  href: string;
  external?: boolean;
};

const COACHING_ITEMS: NavDropdownItem[] = [
  { label: "For coaches", href: "/coaching" },
  { label: "Apply to coach", href: "/coaching/applications" },
  { label: "Join with code", href: "/coaching/join" },
  { label: "Coach dashboard", href: "/coaching/dashboard" },
];

const HELP_ITEMS: NavDropdownItem[] = [
  { label: "Help center", href: "/support" },
  { label: "FAQ", href: "/support#faq" },
  { label: "System status", href: "/status" },
  { label: "Contact support", href: "mailto:support@fitfo.app", external: true },
];

const MOBILE_MENU_LINKS: readonly NavMenuLink[] = [
  ...COACHING_ITEMS,
  ...HELP_ITEMS,
];

function NavDropdown({
  items,
  label,
}: {
  items: NavDropdownItem[];
  label: string;
}) {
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
        onFocus={openMenu}
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-sm font-medium outline-none transition ${
          open
            ? "bg-white/6 text-[#f5f2ef]"
            : "text-[#a39b94] hover:text-[#f5f2ef]"
        }`}
      >
        {label}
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
        aria-label={label}
        aria-hidden={!open}
        className={`absolute right-0 top-[calc(100%+10px)] z-50 min-w-[210px] origin-top-right rounded-2xl border border-white/10 bg-[#141210]/95 p-1.5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.65)] backdrop-blur-xl transition-[opacity,transform,visibility] duration-200 ease-out ${
          open
            ? "pointer-events-auto visible translate-y-0 scale-100 opacity-100"
            : "pointer-events-none invisible -translate-y-1.5 scale-[0.98] opacity-0"
        }`}
      >
        {items.map((item) =>
          item.external ? (
            <a
              key={item.href}
              role="menuitem"
              tabIndex={open ? 0 : -1}
              href={item.href}
              target="_blank"
              rel="noreferrer"
              onClick={() => closeMenu()}
              className="block rounded-xl px-3 py-2.5 text-[13.5px] font-medium text-[#a39b94] no-underline transition hover:bg-white/6 hover:text-[#f5f2ef]"
            >
              {item.label}
            </a>
          ) : (
            <Link
              key={item.href}
              role="menuitem"
              tabIndex={open ? 0 : -1}
              href={item.href}
              onClick={() => closeMenu()}
              className="block rounded-xl px-3 py-2.5 text-[13.5px] font-medium text-[#a39b94] no-underline transition hover:bg-white/6 hover:text-[#f5f2ef]"
            >
              {item.label}
            </Link>
          ),
        )}
      </div>
    </div>
  );
}

export function LandingNav() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 border-b transition-[background-color,border-color,backdrop-filter] duration-300 ${
        scrolled
          ? "border-white/8 bg-[#0b0a09]/88 backdrop-blur-xl"
          : "border-transparent bg-transparent"
      }`}
    >
      <div className={`${SHELL} flex h-14 items-center gap-3 sm:h-[72px] sm:gap-6`}>
        <Link href="/#top" className="inline-flex shrink-0 no-underline" aria-label="FitFo home">
          <SiteFullLogo className="h-9 w-auto object-contain sm:h-11 md:h-12" priority />
        </Link>

        <div className="ml-auto flex items-center gap-2 sm:gap-4 md:gap-6">
          {/* Desktop dropdowns — too cramped on phone */}
          <nav className="hidden items-center gap-5 md:flex md:gap-6">
            <NavDropdown items={COACHING_ITEMS} label="Coaching" />
            <NavDropdown items={HELP_ITEMS} label="Help" />
          </nav>

          <Link
            href="/coaching/dashboard"
            className="inline-flex shrink-0 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-[13px] font-medium text-[#f5f2ef] no-underline transition hover:border-white/30 hover:bg-white/8 sm:px-4 sm:py-2 sm:text-sm"
          >
            Sign in
          </Link>

          <div className="md:hidden">
            <NavMenu links={MOBILE_MENU_LINKS} />
          </div>
        </div>
      </div>
    </header>
  );
}
