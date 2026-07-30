import type { Metadata } from "next";
import Link from "next/link";

import { CoachingShell } from "@/components/coaching/CoachingShell";

import { CoachApplicationForm } from "./CoachApplicationForm";

export const metadata: Metadata = {
  title: "Apply to coach on FitFo",
  description:
    "Apply to coach on FitFo. Tell us about your audience, your offer, and how you'd bring clients to the platform — we review every application.",
  alternates: { canonical: "/coaching/applications" },
  robots: { index: true, follow: true },
  openGraph: {
    title: "Apply to coach on FitFo",
    description:
      "Apply to coach on FitFo — tell us about your audience, your offer, and how you'd bring clients to the platform.",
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
            Tell us about your audience, what you&apos;d offer, and how many
            clients you could bring. We read every application and reply by
            email — approved coaches get the app, programs, payments, and
            operations handled for them.
          </p>

          <ul className="mt-6 grid gap-3 sm:grid-cols-3">
            {[
              "Coach under your own brand",
              "Get paid without building an app",
              "We review every application by hand",
            ].map((item) => (
              <li
                key={item}
                className="rounded-2xl border border-border-soft bg-surface/60 px-4 py-3 text-sm text-text-secondary"
              >
                {item}
              </li>
            ))}
          </ul>

          <Link
            href="/coaching/applications/sandbox"
            className="mt-6 flex flex-col gap-1 rounded-2xl border border-border-soft bg-surface/60 px-5 py-4 transition hover:border-primary hover:bg-surface"
          >
            <span className="text-[15px] font-semibold text-text-primary">
              Take a look inside the coach dashboard →
            </span>
            <span className="text-sm text-text-secondary">
              Explore a sandbox demo before you apply — no account needed.
            </span>
          </Link>

          <div className="mt-10">
            <CoachApplicationForm />
          </div>
        </section>
      </main>
    </>
  );
}
