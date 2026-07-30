"use client";

import { Suspense } from "react";

import { CoachApplicationWizard } from "./CoachApplicationWizard";

export function CoachApplicationWizardClient() {
  return (
    <Suspense
      fallback={
        <div className="rounded-2xl border border-[var(--border-soft)] bg-[var(--surface)] px-6 py-10 text-center text-sm text-[var(--text-muted)]">
          Loading…
        </div>
      }
    >
      <CoachApplicationWizard />
    </Suspense>
  );
}
