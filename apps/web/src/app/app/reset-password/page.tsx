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
        <main className="mx-auto flex min-h-[50dvh] max-w-md items-center justify-center px-6 py-16 text-text-muted">
          Loading…
        </main>
      }
    >
      <ResetPasswordClient />
    </Suspense>
  );
}
