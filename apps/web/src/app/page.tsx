import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { CreatorBoard } from "@/components/site/CreatorBoard";
import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";
import { Reveal } from "@/components/site/Reveal";
import { SeeTheAppLink } from "@/components/site/SeeTheAppLink";

import { LANDING_CONTENT_MAX } from "@/lib/landingLayout";
import { APP_STORE_URL } from "@/lib/siteUrls";

export default function LandingPage() {
  return (
    <>
      <Nav />
      <main id="top" className="relative flex flex-1 flex-col">
        <Hero />
        <CreatorBoard />
      </main>
      <Reveal when="load" delay={720} variant="up" className="w-full shrink-0">
        <Footer />
      </Reveal>
    </>
  );
}
function Hero() {
  return (
    <section className="relative isolate overflow-hidden pb-20 pt-12 sm:pb-24 sm:pt-16 lg:pb-28 lg:pt-20">
      <div
        aria-hidden
        className="fitfo-hero-veil fitfo-hero-veil-enter pointer-events-none absolute inset-0 -z-10"
      />

      <div className={`mx-auto w-full px-4 sm:px-6 ${LANDING_CONTENT_MAX}`}>
        <div className="mx-auto max-w-3xl text-center">
          <h1
            className="animate-blur-fade-up text-[clamp(2.1rem,5.2vw,3.4rem)] font-semibold leading-[1.08] tracking-[-0.03em] text-white text-balance"
            style={{ fontFamily: "var(--font-display)", animationDelay: "60ms" }}
          >
            Training from your favorite fitness creators,{" "}
            <span className="text-primary-bright">built for you.</span>
          </h1>

          <p
            className="animate-blur-fade-up mx-auto mt-5 max-w-xl text-[16px] leading-relaxed text-white/75 sm:text-[17px]"
            style={{ animationDelay: "160ms" }}
          >
            FitFo turns creator content into real workouts, personalized plans,
            and coaching you can actually follow in the gym.
          </p>

          <div
            className="animate-blur-fade-up mt-9 flex flex-col items-center justify-center gap-4 sm:flex-row"
            style={{ animationDelay: "260ms" }}
          >
            <a
              href={APP_STORE_URL}
              target="_blank"
              rel="noreferrer"
              className="group inline-flex min-h-[50px] w-full items-center justify-center gap-2.5 rounded-full border border-white/25 bg-transparent px-9 text-[15px] font-medium text-white transition-colors duration-200 hover:border-white/45 hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:w-auto sm:min-h-[54px] sm:text-base"
            >
              <AppleLogo className="h-[18px] w-[18px] shrink-0" />
              Join Fitfo
            </a>
            <Link
              href="/coaching"
              className="group glass-cta-secondary inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full px-9 text-[15px] font-semibold sm:w-auto sm:min-h-[54px] sm:text-base"
            >
              For coaches
              <ArrowRight
                className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1"
                strokeWidth={2.5}
              />
            </Link>
          </div>

          <div
            className="animate-blur-fade-up mt-6 flex justify-center"
            style={{ animationDelay: "340ms" }}
          >
            <SeeTheAppLink className="glass-pill rounded-full px-3.5 py-2 text-[13px] font-medium text-white/70 transition-colors hover:bg-white/8 hover:text-white/90 focus-visible:text-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-bright/50 focus-visible:ring-offset-2 focus-visible:ring-offset-black" />
          </div>
        </div>
      </div>
    </section>
  );
}

function AppleLogo({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 384 512" className={className} fill="currentColor">
      <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
    </svg>
  );
}

