import type { Metadata } from "next";

import { ReferralDashboard } from "@/components/coaching/ReferralDashboard";

export const metadata: Metadata = {
  title: "Referral earnings · FitFo Coaching",
  description:
    "Create trackable coaching referral links. Earn $20 per paid conversion during beta — export CSV to get paid.",
  robots: { index: false, follow: false },
};

export default function CoachingReferralsPage() {
  return (
    <main className="min-h-screen bg-bg">
      <ReferralDashboard />
    </main>
  );
}
