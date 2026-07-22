import type { Metadata } from "next";

import { DemoAppClient } from "./DemoAppClient";

/**
 * The member app. Reached after joining: intake first, then the daily
 * checklist, training, nutrition, community and profile.
 *
 * noindex is deliberate: this is a members surface, not a marketing page.
 */
export const metadata: Metadata = {
  title: "FitFo · Jacob & Nuno",
  description:
    "Your program, your check-ins, your nutrition and the members room, all in one place.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return (
    <main className="flex min-h-screen flex-col items-center bg-bg px-4 py-8">
      <DemoAppClient />
    </main>
  );
}
