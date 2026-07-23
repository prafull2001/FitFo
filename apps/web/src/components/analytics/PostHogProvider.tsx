"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import posthog from "posthog-js";

/**
 * Initializes PostHog once on the client and captures SPA pageviews on route
 * change. No-ops cleanly when `NEXT_PUBLIC_POSTHOG_KEY` is unset (local dev /
 * previews), so analytics is opt-in by environment.
 *
 * Funnel events themselves are fired from the relevant components via
 * `track()` in `@/lib/analytics` — this provider only handles init + pageviews.
 */

let initialized = false;

function ensureInit(): boolean {
  if (initialized) return true;
  if (typeof window === "undefined") return false;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) return false;
  posthog.init(key, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com",
    // We capture pageviews manually below (Next App Router client nav doesn't
    // trigger full page loads), and pageleave for accurate bounce/time-on-page.
    capture_pageview: false,
    capture_pageleave: true,
    autocapture: true,
    person_profiles: "identified_only",
  });
  initialized = true;
  return true;
}

function PageviewTracker() {
  const pathname = usePathname();
  useEffect(() => {
    if (!ensureInit()) return;
    if (!pathname) return;
    posthog.capture("$pageview");
  }, [pathname]);
  return null;
}

export function PostHogProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    ensureInit();
  }, []);
  return (
    <>
      {children}
      <PageviewTracker />
    </>
  );
}
