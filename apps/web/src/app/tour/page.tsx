import type { Metadata } from "next";

import { TourPage } from "./TourPage";

/**
 * Landing for the two ways to train with Jacob & Nuno: 2:1 coaching and the
 * $30 community tier, flowing into checkout and then the member intake.
 *
 * noindex on purpose: this is a walkthrough surface, not a marketing page.
 */
export const metadata: Metadata = {
  title: "FitFo — train with Jacob & Nuno",
  description:
    "Two ways in: 2:1 coaching with Jacob and Nuno, or the $30/mo community. Coach-built programs, meal plans, and a room that keeps you accountable.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <TourPage />;
}
