import type { Metadata } from "next";

import { TourPage } from "./TourPage";

/**
 * Landing for the two ways to train with Jacob & Nuno: VIP Community at $250
 * for 3 months (or $125/mo), and The Community at $30/mo. Both flow into the
 * member intake.
 *
 * noindex on purpose: this is an offer surface, not the marketing site.
 */
export const metadata: Metadata = {
  title: "FitFo · train with Jacob & Nuno",
  description:
    "Two ways in: VIP Community with Jacob and Nuno at $250 for 3 months instead of $375, or $125/mo. The Community is $30/mo. Coach-built programs that keep moving, and a room that keeps you accountable.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <TourPage />;
}
