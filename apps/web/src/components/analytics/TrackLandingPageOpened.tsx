"use client";

import { useEffect, useRef } from "react";

import {
  trackLandingPageOpened,
  type CreatorContext,
} from "@/lib/analytics";

export function TrackLandingPageOpened({
  page,
  props,
}: {
  page: Parameters<typeof trackLandingPageOpened>[0];
  props?: CreatorContext & Record<string, unknown>;
}) {
  const fired = useRef(false);
  useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    trackLandingPageOpened(page, props ?? {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
