import type { Metadata } from "next";

import { JoinClient } from "./JoinClient";

/**
 * Joining: the intake, then the member app. Every CTA on the offer page lands
 * here with the offer it was tapped for, so the intake can say what the member
 * is joining.
 *
 * noindex is deliberate: this is a members surface, not a marketing page.
 */
export const metadata: Metadata = {
  title: "FitFo · Jacob & Nuno",
  description:
    "Your program, your check-ins, your nutrition and the members room, all in one place.",
  robots: { index: false, follow: false },
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ capture?: string }>;
}) {
  // Bare render for headless screenshot capture: no page padding, no centring.
  const bare = (await searchParams).capture === "1";
  if (bare) return <JoinClient />;
  return (
    <main className="flex min-h-screen flex-col items-center bg-bg px-4 py-8">
      <JoinClient />
    </main>
  );
}
