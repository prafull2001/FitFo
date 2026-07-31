import type { Metadata } from "next";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";

import { CancelationForm } from "./CancelationForm";

export const metadata: Metadata = {
  title: "Cancel your subscription",
  description:
    "Cancel your Fitfo subscription or coaching. Tell us what you want to cancel and we'll take care of the rest.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/cancelation" },
};

export default function CancelationPage() {
  return (
    <>
      <Nav />
      <main className="flex flex-1 flex-col">
        <section className="mx-auto w-full max-w-2xl px-5 pb-24 pt-16 sm:px-8 sm:pt-24">
          <p
            className="text-[10px] font-black uppercase tracking-[0.3em] text-[var(--primary-bright)]"
            style={{ fontFamily: "var(--font-sans)" }}
          >
            Cancelation
          </p>
          <h1
            className="mt-3 text-4xl font-bold leading-[1.02] tracking-[-0.03em] text-balance sm:text-5xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Sorry to see you <span className="text-[var(--primary)]">go</span>.
          </h1>
          <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-[var(--text-secondary)] text-pretty sm:text-base">
            Fill this out and we&apos;ll cancel it for you. You won&apos;t be
            charged again, and we&apos;ll confirm by email or text once
            it&apos;s done. No bank details needed. Cancelling coaching? Use{" "}
            <a
              href="/coaching/cancel"
              className="font-semibold text-[var(--primary-bright)] underline underline-offset-2"
            >
              fitfo.app/coaching/cancel
            </a>
            .
          </p>

          <div className="mt-10">
            <CancelationForm />
          </div>

          <p className="mt-10 text-sm text-[var(--text-muted)]">
            Prefer email? Reach us directly at{" "}
            <a
              href="mailto:support@fitfo.app"
              className="text-[var(--primary-bright)] underline underline-offset-2"
            >
              support@fitfo.app
            </a>{" "}
            and we&apos;ll handle it within a business day.
          </p>
        </section>
      </main>
      <Footer />
    </>
  );
}
