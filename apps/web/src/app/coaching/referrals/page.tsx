import type { Metadata } from "next";

import { ReferralDashboard } from "@/components/coaching/ReferralDashboard";

export const metadata: Metadata = {
  title: "Referral earnings · FitFo Coaching",
  description:
    "Create trackable coaching referral links and see how much ARR each post drives — plus your 70% cut.",
  robots: { index: false, follow: false },
};

export default function CoachingReferralsPage() {
  return (
    <main className="min-h-screen bg-bg">
      <ReferralDashboard />
    </main>
  );
}
