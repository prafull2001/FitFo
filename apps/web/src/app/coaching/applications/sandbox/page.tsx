import type { Metadata } from "next";

import SandboxClient from "./SandboxClient";

export const metadata: Metadata = {
  title: "Coach dashboard demo — FitFo",
  description:
    "A sandboxed, simulated tour of the FitFo coach dashboard — see revenue, clients, messages, and payouts before you apply.",
  alternates: { canonical: "/coaching/applications/sandbox" },
  robots: { index: false, follow: false },
};

export default function CoachApplicationsSandboxPage() {
  return <SandboxClient />;
}
