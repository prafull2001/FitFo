import type { Metadata } from "next";

import { DemoApp } from "@/components/demo/DemoApp";

/**
 * Public, unauthenticated walkthrough of the FitFo client app.
 *
 * noindex is deliberate: this page is for links sent to prospects, and should
 * never compete with the real marketing pages in search results.
 */
export const metadata: Metadata = {
  title: "FitFo community app — live demo",
  description:
    "Walk through the FitFo community-tier app: the daily checklist, community rooms, challenges, and member profile.",
  robots: { index: false, follow: false },
};

export default function DemoPage() {
  return (
    <main className="flex min-h-screen flex-col items-center gap-8 bg-bg px-4 py-10">
      <header className="max-w-xl text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border-soft bg-surface px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-text-secondary">
          <span className="h-1.5 w-1.5 rounded-full bg-primary" />
          Live demo
        </span>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-text-primary sm:text-4xl">
          This is what your members see
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-text-secondary">
          The FitFo community tier, live. Run the daily checklist, drop a message in the
          Wins chat, and open the member profile. No signup, nothing to install.
        </p>
      </header>

      <DemoApp />
    </main>
  );
}
