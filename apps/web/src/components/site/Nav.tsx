"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";

import { NavMenu, type NavMenuLink } from "@/components/site/NavMenu";
import { LANDING_CONTENT_MAX } from "@/lib/landingLayout";
import { SITE_LOGO_SRC } from "@/lib/siteUrls";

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
          className={`logo-mark-wrap group flex shrink-0 items-center transition-all duration-300 ease-out hover:opacity-95 ${
            scrolled ? "pointer-events-none opacity-0" : "opacity-100"
          }`}
        >
          <span className="logo-mark relative inline-flex h-10 w-10 items-center justify-center sm:h-12 sm:w-12 md:h-13 md:w-13">
            <Image
              src={SITE_LOGO_SRC}
              alt=""
              width={104}
              height={104}
              className="h-full w-full object-contain"
              priority
            />
          </span>
        </Link>

        {/* Centered logo — fades in on scroll */}
        <Link
          href="/#top"
          aria-label="Fitfo home"
          aria-hidden={!scrolled}
          tabIndex={scrolled ? 0 : -1}
          className={`logo-mark-wrap group absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center transition-all duration-300 ease-out ${
            scrolled ? "scale-100 opacity-100" : "pointer-events-none scale-90 opacity-0"
          }`}
        >
          <span className="logo-mark relative inline-flex h-10 w-10 items-center justify-center sm:h-11 sm:w-11 md:h-12 md:w-12">
            <Image
              src={SITE_LOGO_SRC}
              alt=""
              width={104}
              height={104}
              className="h-full w-full object-contain"
              priority
            />
          </span>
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
