"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { NavMenu, type NavMenuLink } from "@/components/site/NavMenu";
import { SiteFullLogo } from "@/components/site/SiteFullLogo";
import { LANDING_CONTENT_MAX } from "@/lib/landingLayout";

const NAV_LINKS: readonly NavMenuLink[] = [
  { label: "For coaches", href: "/coaching" },
  { label: "Status", href: "/status" },
  { label: "Help", href: "/support" },
];

export function Nav() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={`sticky top-0 z-40 animate-blur-fade-up transition-[background-color,backdrop-filter] duration-300 ease-out ${
        scrolled
          ? "bg-black/55 backdrop-blur-xl supports-backdrop-filter:backdrop-saturate-150"
          : "bg-transparent"
      }`}
    >
      <div
        className={`relative mx-auto flex min-h-14 w-full ${LANDING_CONTENT_MAX} items-center justify-between gap-4 px-4 py-2 sm:min-h-16 sm:px-6 md:min-h-17 md:py-2.5`}
      >
        {/* Left logo — fades out on scroll */}
        <Link
          href="/#top"
          aria-label="Fitfo home"
          className={`group flex shrink-0 items-center transition-all duration-300 ease-out hover:opacity-95 ${
            scrolled ? "pointer-events-none opacity-0" : "opacity-100"
          }`}
        >
          <SiteFullLogo
            className="h-9 w-auto object-contain sm:h-10 md:h-11"
            priority
          />
        </Link>

        {/* Centered logo — fades in on scroll */}
        <Link
          href="/#top"
          aria-label="Fitfo home"
          aria-hidden={!scrolled}
          tabIndex={scrolled ? 0 : -1}
          className={`group absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center transition-all duration-300 ease-out ${
            scrolled ? "scale-100 opacity-100" : "pointer-events-none scale-90 opacity-0"
          }`}
        >
          <SiteFullLogo className="h-8 w-auto object-contain sm:h-9 md:h-10" priority />
        </Link>

        {/* 3-line menu trigger — opens the nav modal; hidden once scrolled */}
        <div
          className={`transition-all duration-300 ease-out ${
            scrolled ? "pointer-events-none opacity-0" : "opacity-100"
          }`}
          aria-hidden={scrolled}
        >
          <NavMenu links={NAV_LINKS} />
        </div>
      </div>
    </header>
  );
}
