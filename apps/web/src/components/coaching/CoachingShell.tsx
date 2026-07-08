"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { SITE_LOGO_SRC } from "@/lib/siteUrls";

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
            <Link
              href="/support"
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:bg-surface-muted hover:text-text-primary sm:text-sm"
            >
              Help
            </Link>
          )}
          {!onDashboard ? (
            <>
              <Link
                href="/coaching/apply"
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:bg-surface-muted hover:text-text-primary sm:text-sm"
              >
                Apply
              </Link>
              <Link
                href="/coaching/dashboard"
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:bg-surface-muted hover:text-text-primary sm:text-sm"
              >
                Sign in
              </Link>
              <Link
                href="/coaching/apply"
                className="rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-black transition hover:bg-primary-bright sm:px-4 sm:text-sm"
              >
                Get started
              </Link>
            </>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
