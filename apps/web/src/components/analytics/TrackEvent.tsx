"use client";

import { useEffect, useRef } from "react";

import { track, type AnalyticsEvent, type CreatorContext } from "@/lib/analytics";

/**
 * Fires a funnel event exactly once on mount. Lets a server component (e.g. the
 * storefront / success pages) emit a client-side event without becoming a
 * client component itself — just drop `<TrackEvent .../>` into the tree.
 */
export function TrackEvent({
  event,
  props,
}: {
  event: AnalyticsEvent;
  props?: CreatorContext & Record<string, unknown>;
}) {
  const fired = useRef(false);
  useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    track(event, props ?? {});
    // Fire-once on mount; intentionally not re-running on prop identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
