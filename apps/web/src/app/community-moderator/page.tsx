import type { Metadata } from "next";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";

import { CommunityModeratorForm } from "./CommunityModeratorForm";

export const metadata: Metadata = {
  title: "Apply to moderate FitFo communities",
  description:
    "Apply to help moderate creator communities on FitFo. Share your background, experience, and how you'd handle real moderation scenarios.",
  alternates: { canonical: "/community-moderator" },
  robots: { index: true, follow: true },
};

export default function CommunityModeratorPage() {
  return (
    <>
      <Nav />
      <main className="flex flex-1 flex-col">
        <section className="mx-auto w-full max-w-3xl px-5 pb-24 pt-16 sm:px-8 sm:pt-24">
          <p
            className="text-[10px] font-black uppercase tracking-[0.3em] text-[var(--primary-bright)]"
            style={{ fontFamily: "var(--font-sans)" }}
          >
            Community moderation
          </p>
          <h1
            className="mt-3 text-4xl font-bold leading-[1.02] tracking-[-0.03em] text-balance sm:text-5xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Help us keep FitFo communities{" "}
            <span className="text-[var(--primary)]">safe & useful</span>
          </h1>
          <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-[var(--text-secondary)] text-pretty sm:text-base">
            We&apos;re looking for trusted people to help moderate creator
            communities — remove spam, de-escalate conflict, and protect members.
            Fill out the application below. We review every submission before
            granting access.
          </p>

          <div className="mt-10">
            <CommunityModeratorForm />
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
