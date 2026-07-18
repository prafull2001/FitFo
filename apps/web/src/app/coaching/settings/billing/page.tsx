import type { Metadata } from "next";

import { CoachPayoutsPanel } from "@/components/coaching/CoachPayoutsPanel";

export const metadata: Metadata = {
  title: "Payouts · FitFo Coaching",
  robots: { index: false, follow: false },
};

// Stripe Express onboarding returns here (?stripe=return|refresh) — the panel
// re-syncs Connect status on load.
export default function CoachingBillingSettingsPage() {
  return (
    <main className="min-h-screen bg-bg">
      <CoachPayoutsPanel />
    </main>
  );
}
