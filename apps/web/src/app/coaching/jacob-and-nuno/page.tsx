import type { Metadata } from "next";
import { Suspense } from "react";

import { TwoOnOnePresale } from "@/components/coaching/TwoOnOnePresale";
import { fetch2on1PresaleStatsServer } from "@/lib/coachingApi";
import { SITE_URL } from "@/lib/siteUrls";

const OG_PATH = "/og/coaching-jacob-and-nuno.png";
const TITLE = "2:1 Coaching with Jacob & Nuno";
const DESCRIPTION =
  "Two elite coaches. One mission: you. Join the founding presale — custom training, weekly accountability, $0 charged today.";

export const metadata: Metadata = {
  title: "Coaching with Jacob & Nuno | Presale",
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE_URL}/coaching/jacob-and-nuno`,
    siteName: "Fitfo",
    type: "website",
    locale: "en_US",
    images: [
      {
        url: OG_PATH,
        width: 1200,
        height: 630,
        alt: "Jacob and Nuno — 2:1 Coaching presale on FitFo",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [OG_PATH],
  },
};

export default async function JacobAndNunoPresalePage() {
  const initialStats = await fetch2on1PresaleStatsServer();

  return (
    <Suspense fallback={null}>
      <TwoOnOnePresale source="jacob-and-nuno" initialStats={initialStats} />
    </Suspense>
  );
}
