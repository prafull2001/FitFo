import type { Metadata } from "next";

import { CoachLanding } from "@/components/coaching/CoachLanding";
import { CoachingShell } from "@/components/coaching/CoachingShell";

export const metadata: Metadata = {
  title: "Coaching",
  description:
    "Fitfo is the business layer for fitness creators. App, programs, payments, and operations while their community drives sales.",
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
