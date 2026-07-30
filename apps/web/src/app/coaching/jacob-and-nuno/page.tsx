import type { Metadata } from "next";
import { Suspense } from "react";

import { TwoOnOnePresale } from "@/components/coaching/TwoOnOnePresale";
import { SITE_URL } from "@/lib/siteUrls";

const OG_PATH = "/og/coaching-jacob-and-nuno.png";
const TITLE = "JN Coaching | Private 2-on-1 Coaching";
const DESCRIPTION =
  "Build the body you actually want. Private 2-on-1 coaching with Jacob and Nuno. Apply for coaching — start with a free trial. Cancel anytime.";

export const metadata: Metadata = {
  title: "JN Coaching | Private 2-on-1 Coaching",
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
        alt: "JN Coaching — Private 2-on-1 Coaching",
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

export default function JacobAndNunoCoachingPage() {
  return (
    <Suspense fallback={null}>
      <TwoOnOnePresale source="jacob-and-nuno" />
    </Suspense>
  );
}
