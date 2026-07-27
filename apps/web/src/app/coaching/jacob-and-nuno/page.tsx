import type { Metadata } from "next";
import { Suspense } from "react";

import { TwoOnOnePresale } from "@/components/coaching/TwoOnOnePresale";
import { SITE_URL } from "@/lib/siteUrls";

const OG_PATH = "/og/coaching-jacob-and-nuno.png";
const TITLE = "2:1 Coaching with Jacob & Nuno";
const DESCRIPTION =
  "Two elite coaches rebuild your body around your results. Custom training, nutrition, and weekly accountability. Your first week is free — then from $29.99/mo. Cancel anytime.";

export const metadata: Metadata = {
  title: "Coaching with Jacob & Nuno",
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
        alt: "Jacob and Nuno, 2:1 Coaching on FitFo",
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
