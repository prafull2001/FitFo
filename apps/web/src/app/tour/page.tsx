import type { Metadata } from "next";

import { TourPage } from "./TourPage";

/**
 * Demo funnel landing: the two ways to train with Jacob & Nuno (1:1 coaching
 * and the $30 community tier), flowing into a fake checkout and then the /demo
 * quiz + app. Built to be screen-shared to prospects and partners.
 *
 * noindex on purpose — this is a walkthrough surface, not a marketing page.
 */
export const metadata: Metadata = {
  title: "FitFo — train with Jacob & Nuno",
  description:
    "Two ways in: 1:1 coaching or the $30/mo community. Adaptive programming, meal swaps, and a room that keeps you accountable.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <TourPage />;
}
