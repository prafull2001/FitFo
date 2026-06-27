import type { Metadata } from "next";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";

import { CancelInterviewForm } from "./CancelInterviewForm";

export const metadata: Metadata = {
  title: "Cancel coaching",
  description:
    "Cancel your FitFo coaching and tell us what was confusing. No bank details needed.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/cancel" },
};

export default function CancelPage() {
  return (
    <>
      <Nav />
      <main className="flex flex-1 flex-col">
        <section className="mx-auto w-full max-w-3xl px-5 pb-24 pt-20 sm:px-8 sm:pt-28">
          <p className="text-[10px] font-black uppercase tracking-[0.3em] text-[var(--primary-bright)]">
            Cancellation
          </p>
          <h1 className="mt-3 font-display text-3xl font-bold text-text-primary sm:text-4xl">
            Cancel your coaching
          </h1>

          <div className="mt-5 space-y-3 text-text-secondary">
            <p>
              Sorry for any confusion — we&apos;ll make this clean. Fill in your
              details below and we&apos;ll cancel your coaching and follow up once
              it&apos;s confirmed.
            </p>
            <p className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-sm">
              You will <span className="font-semibold text-text-primary">not</span>{" "}
              be charged again, and you do{" "}
              <span className="font-semibold text-text-primary">not</span> need to
              send any bank details.
            </p>
          </div>

          <div className="mt-8">
            <CancelInterviewForm />
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
