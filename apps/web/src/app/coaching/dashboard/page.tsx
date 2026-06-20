import type { Metadata } from "next";

import { CoachDashboard } from "@/components/coaching/CoachDashboard";

export const metadata: Metadata = {
  title: "Coach dashboard",
  robots: { index: false, follow: false },
};

export default function CoachDashboardPage() {
  return <CoachDashboard />;
}
