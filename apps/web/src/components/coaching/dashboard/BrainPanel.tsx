"use client";

import { Brain } from "lucide-react";

import { CreatorBrainPanel } from "../CreatorBrainPanel";
import { DASHBOARD } from "./dashboardTheme";

/**
 * Thin wrapper around {@link CreatorBrainPanel} for the redesigned dashboard.
 * The Brain nav item is already hidden when the feature flag is off (see
 * `navConfig.buildNavSections`); this guards direct navigation to a stale
 * `?view=brain` link after the flag flips off mid-session.
 */
export function BrainPanel({ enabled = true }: { enabled?: boolean }) {
  if (!enabled) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-3 px-8 py-20 text-center">
        <span
          className="flex h-12 w-12 items-center justify-center rounded-full"
          style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
        >
          <Brain size={22} />
        </span>
        <p className="text-[15px] font-bold" style={{ color: DASHBOARD.text }}>
          Creator Brain isn&apos;t enabled for this account yet.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1360px] pb-16">
      <CreatorBrainPanel />
    </div>
  );
}
