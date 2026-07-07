import type { Metadata } from "next";
import { Suspense } from "react";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";

import { ExerciseSuggestionForm } from "./ExerciseSuggestionForm";

export const metadata: Metadata = {
  title: "Suggest an exercise",
  description:
    "Know an exercise Fitfo is missing? Tell us about it and we'll consider adding it to the library.",
  alternates: { canonical: "/exercise-suggestion" },
};

export default function ExerciseSuggestionPage() {
  return (
    <>
      <Nav />
      <main className="flex flex-1 flex-col">
        <section className="mx-auto w-full max-w-3xl px-5 pb-24 pt-16 sm:px-8 sm:pt-24">
          <p
            className="text-[10px] font-black uppercase tracking-[0.3em] text-[var(--primary-bright)]"
            style={{ fontFamily: "var(--font-sans)" }}
          >
            Exercise suggestion
          </p>
          <h1
            className="mt-3 text-4xl font-bold leading-[1.02] tracking-[-0.03em] text-balance sm:text-5xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Know a move we&apos;re{" "}
            <span className="text-[var(--primary)]">missing</span>?
          </h1>
          <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-[var(--text-secondary)] text-pretty sm:text-base">
            Help us add it to the Fitfo library. Only the name is required — the
            more detail you share (muscles, equipment, steps, benefits), the
            faster we can review and publish it.
          </p>

          <div className="mt-10">
            <Suspense
              fallback={
                <div className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-8 text-sm text-[var(--text-secondary)]">
                  Loading form…
                </div>
              }
            >
              <ExerciseSuggestionForm />
            </Suspense>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
