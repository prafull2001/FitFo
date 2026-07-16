import type { Metadata } from "next";
import { Suspense } from "react";

import RedeemAppLanding from "./RedeemAppLanding";

import { APP_STORE_ID, SITE_URL } from "@/lib/siteUrls";

const CANONICAL = `${SITE_URL}/app/redeem`;

export const metadata: Metadata = {
  title: "Claim your Fitfo access",
  description:
    "Open the Fitfo app to claim your coaching access code after payment.",
  robots: { index: false, follow: true },
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: "Claim your Fitfo access",
    description:
      "Open the Fitfo app to claim your coaching access code after payment.",
    url: CANONICAL,
    siteName: "Fitfo",
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "Claim your Fitfo access",
    description:
      "Open the Fitfo app to claim your coaching access code after payment.",
  },
  other: {
    "apple-itunes-app": `app-id=${APP_STORE_ID}, app-argument=${CANONICAL}`,
  },
};

export default function RedeemAppPage() {
  return (
    <Suspense fallback={null}>
      <RedeemAppLanding />
    </Suspense>
  );
}
