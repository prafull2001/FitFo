import type { Metadata } from "next";

import { TourPage } from "./TourPage";

/**
 * Landing for the ways to train with Jacob & Nuno. Names and prices match the
 * live storefront exactly: Community at $30/mo, 2:1 Coaching at $100/mo, and
 * Bundled 2:1 Coaching at $250 every 3 months against a $300 regular price.
 * All three flow into the member intake.
 *
 * noindex on purpose: this is an offer surface, not the marketing site.
 */
export const metadata: Metadata = {
  title: "FitFo · train with Jacob & Nuno",
  description:
    "2:1 Coaching with Jacob and Nuno at $250 for a bundled 3 months instead of $300, or $100/mo. Community is $30/mo. Coach-built programs that keep moving, and a room that keeps you accountable.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <TourPage />;
}
