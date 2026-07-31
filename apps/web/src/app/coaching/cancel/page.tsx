import type { Metadata } from "next";

import { CoachingShell } from "@/components/coaching/CoachingShell";

import { CancelInterviewForm } from "./CancelInterviewForm";

export const metadata: Metadata = {
  title: "Cancel coaching",
  description:
    "Cancel your FitFo coaching and tell us what was confusing. No bank details needed.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/coaching/cancel" },
};

export default function CoachingCancelPage() {
  return (
    <>
      <CoachingShell />
      <main className="flex flex-1 flex-col">
        <section className="mx-auto w-full max-w-3xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
          <p className="text-[10px] font-black uppercase tracking-[0.3em] text-primary">
            Coaching · Cancellation
          </p>
          <h1 className="mt-3 font-display text-3xl font-bold text-text-primary sm:text-4xl">
            Cancel your coaching
          </h1>

          <div className="mt-5 space-y-3 text-text-secondary">
            <p>
              Canceling coaching requires a full exit interview so we understand
              exactly why you&apos;re leaving. Complete every question below —
              then we&apos;ll cancel your subscription (access continues until the
              end of your paid period).
            </p>
            <p className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-sm">
              You will <span className="font-semibold text-text-primary">not</span>{" "}
              be charged again, and you do{" "}
              <span className="font-semibold text-text-primary">not</span> need to
              send any bank details. Every field is mandatory — there is no skip
              and no cancel shortcut without this form.
            </p>
          </div>

          <div className="mt-8">
            <CancelInterviewForm />
          </div>
        </section>
      </main>
    </>
  );
}
