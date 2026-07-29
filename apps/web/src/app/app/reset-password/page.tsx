import type { Metadata } from "next";
import { Suspense } from "react";

import ResetPasswordClient from "./ResetPasswordClient";

import { SITE_URL } from "@/lib/siteUrls";

const CANONICAL = `${SITE_URL}/app/reset-password`;

export const metadata: Metadata = {
  title: "Reset password · FitFo",
  description: "Reset your FitFo account password.",
  robots: { index: false, follow: false },
  alternates: { canonical: CANONICAL },
};

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-dvh items-center justify-center bg-[#070608] px-6 text-text-muted">
          Loading…
        </main>
      }
    >
      <ResetPasswordClient />
    </Suspense>
  );
}
