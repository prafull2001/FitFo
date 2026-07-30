import type { Metadata } from "next";

import { CoachDashboardSandbox } from "@/components/coaching/CoachDashboardSandbox";

export const metadata: Metadata = {
  title: "Coach dashboard demo — FitFo",
  description:
    "A sandboxed, simulated tour of the FitFo coach dashboard — see revenue, clients, messages, and payouts before you apply. No account needed.",
  alternates: { canonical: "/coaching/applications/sandbox" },
  robots: { index: false, follow: false },
};

export default function CoachApplicationsSandboxPage() {
  return <CoachDashboardSandbox />;
}
