import type { Metadata } from "next";
import { Suspense } from "react";

import { TwoOnOnePresale } from "@/components/coaching/TwoOnOnePresale";

export const metadata: Metadata = {
  title: "Coaching with Jacob & Nuno | Presale",
  description:
    "Two elite coaches. One mission: you. Join the presale to train with Jacob and Nuno and lock in founding-member access before launch.",
  robots: { index: false, follow: false },
};

export default function JacobAndNunoPresalePage() {
  return (
    <Suspense fallback={null}>
      <TwoOnOnePresale source="jacob-and-nuno" />
    </Suspense>
  );
}
