import type { Metadata } from "next";

import { CoachSignup } from "@/components/coaching/CoachSignup";

export const metadata: Metadata = {
  title: "Become a FitFo coach",
  robots: { index: false, follow: false },
};

export default function CoachJoinPage() {
  return <CoachSignup />;
}
