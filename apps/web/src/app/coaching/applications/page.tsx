import type { Metadata } from "next";

import { CoachingShell } from "@/components/coaching/CoachingShell";

import { CoachApplicationWizardClient } from "./CoachApplicationWizardClient";

export const metadata: Metadata = {
  title: "Apply to coach on FitFo",
  description:
    "Apply to coach on FitFo. Create your coaching account, tell us about your audience, explore the live sandbox, and submit — we review every application by hand.",
  alternates: { canonical: "/coaching/applications" },
  robots: { index: true, follow: true },
  openGraph: {
    title: "Apply to coach on FitFo",
    description:
      "Four steps: account, application, live sandbox demo, submit — tell us about your audience and offer.",
    url: "/coaching/applications",
  },
};

export default function CoachApplicationsPage() {
  return (
    <>
      <CoachingShell />
      <main className="flex flex-1 flex-col">
        <section className="mx-auto w-full max-w-3xl px-5 pb-24 pt-10 sm:px-8 sm:pt-16">
          <p
            className="text-[10px] font-black uppercase tracking-[0.3em] text-primary"
            style={{ fontFamily: "var(--font-sans)" }}
          >
            FitFo for coaches
          </p>
          <h1
            className="mt-3 text-4xl font-bold leading-[1.02] tracking-[-0.03em] text-balance sm:text-5xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Apply to <span className="text-primary">coach on FitFo</span>
          </h1>
          <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-text-secondary text-pretty sm:text-base">
            Four steps — create your coaching account (or continue as guest), tell us about your
            offer, tour the live sandbox, then submit. We read every application and, if you&apos;re
            accepted, email you to schedule an introductory call.
          </p>

          <div className="mt-10">
            <CoachApplicationWizardClient />
          </div>
        </section>
      </main>
    </>
  );
}
