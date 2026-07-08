import type { Metadata } from "next";

import { CoachingShell } from "@/components/coaching/CoachingShell";

import { CoachPartnerForm } from "./CoachPartnerForm";

export const metadata: Metadata = {
  title: "Apply — Bring your community to FitFo",
  description:
    "Fitness creators and coaches: apply to launch your community on FitFo. Programs, payments, and operations — you bring the audience.",
  alternates: { canonical: "/coaching/apply" },
  robots: { index: true, follow: true },
  openGraph: {
    title: "Bring your community to FitFo",
    description:
      "Apply to launch your fitness community on FitFo — programs, payments, and the app layer handled for you.",
    url: "/coaching/apply",
  },
};

export default function CoachApplyPage() {
  return (
    <>
      <CoachingShell />
      <main className="flex flex-1 flex-col">
        <section className="mx-auto w-full max-w-3xl px-5 pb-24 pt-10 sm:px-8 sm:pt-16">
          <p
            className="text-[10px] font-black uppercase tracking-[0.3em] text-primary"
            style={{ fontFamily: "var(--font-sans)" }}
          >
            FitFo for creators
          </p>
          <h1
            className="mt-3 text-4xl font-bold leading-[1.02] tracking-[-0.03em] text-balance sm:text-5xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Bring your community to{" "}
            <span className="text-primary">FitFo</span>
          </h1>
          <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-text-secondary text-pretty sm:text-base">
            You already have the audience. FitFo gives you the app, structured
            programs, payments, and operations — so you can monetize without
            building from scratch. Apply below and we&apos;ll review your fit.
          </p>

          <ul className="mt-6 grid gap-3 sm:grid-cols-3">
            {[
              "Turn your content into programs",
              "Sell without building an app",
              "Launch with your brand on FitFo",
            ].map((item) => (
              <li
                key={item}
                className="rounded-2xl border border-border-soft bg-surface/60 px-4 py-3 text-sm text-text-secondary"
              >
                {item}
              </li>
            ))}
          </ul>

          <div className="mt-10">
            <CoachPartnerForm />
          </div>
        </section>
      </main>
    </>
  );
}
