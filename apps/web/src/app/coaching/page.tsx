import type { Metadata } from "next";

import { CoachLanding } from "@/components/coaching/CoachLanding";
import { CoachingShell } from "@/components/coaching/CoachingShell";

export const metadata: Metadata = {
  title: "Coaching",
  description: "FitFo coaching dashboard for trainers and online coaches.",
  robots: { index: false, follow: false },
};

export default function CoachingPage() {
  return (
    <>
      <CoachingShell />
      <CoachLanding />
    </>
  );
}
