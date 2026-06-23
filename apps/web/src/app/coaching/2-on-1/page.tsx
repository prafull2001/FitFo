import type { Metadata } from "next";

import { TwoOnOnePresale } from "@/components/coaching/TwoOnOnePresale";

export const metadata: Metadata = {
  title: "2:1 Coaching — Presale",
  description:
    "Two elite coaches. One mission: you. Join the presale for FitFo 2:1 Coaching and lock in founding-member access before launch.",
  robots: { index: false, follow: false },
};

export default function TwoOnOnePresalePage() {
  return <TwoOnOnePresale />;
}
