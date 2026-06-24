import Image from "next/image";
import {
  Activity,
  ArrowRight,
  BatteryCharging,
  BrainCircuit,
  Dumbbell,
  Gauge,
  HeartPulse,
  MessageSquareText,
  Repeat2,
} from "lucide-react";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";
import { HeroDemoVideo } from "@/components/site/HeroDemoVideo";
import { PhoneFrame } from "@/components/site/PhoneFrame";
import { Reveal } from "@/components/site/Reveal";
import { SeeTheAppLink } from "@/components/site/SeeTheAppLink";

import { LANDING_CONTENT_MAX } from "@/lib/landingLayout";
import { APP_STORE_URL } from "@/lib/siteUrls";

const IMG = {
  import: "/assets/IMG_4970.PNG",
  coach: "/assets/IMG_4969.PNG",
  session: "/assets/IMG_4967.PNG",
} as const;

const HERO_DEMO_MP4 = "/assets/my-workout-hero.mp4";
const HERO_DEMO_POSTER = "/assets/hero-poster.jpg";
const STRIP_LOGO = "/assets/logo.png";

/**
 * Combined reach across our creators:
 * Jacob 1.4M · Nirv 500k · Nuno 50k · Jesse 511k · Suraj 81k · Justin 120k
 */
const TEAM_COMBINED_FOLLOWERS = "2.7M+";

const TEAM = [
  {
    src: "/assets/team/jacob.jpg",
    name: "Jacob",
    instagram: "https://www.instagram.com/jacoboestreichercoaching/",
    tiktok: "https://www.tiktok.com/@jacoboestreichercoaching?lang=en",
  },
  {
    src: "/assets/team/nirv.png",
    name: "Nirv",
    instagram: "https://www.instagram.com/nirvdoesfitness/",
    tiktok: "https://www.tiktok.com/@nirvdoesfitness?lang=en",
  },
  {
    src: "/assets/team/nuno.png",
    name: "Nuno",
    instagram: "https://www.instagram.com/nunoliftz/",
    tiktok: "https://www.tiktok.com/@nunoliftz",
  },
  {
    src: "/assets/team/jesse.jpg",
    name: "Jesse",
    instagram: "https://www.instagram.com/jesse_wilson7/",
    tiktok: "https://www.tiktok.com/@jesse_wilson7?lang=en",
  },
  {
    src: "/assets/team/suraj.jpg",
    name: "Suraj",
    instagram: "https://www.instagram.com/surajravuri/",
    tiktok: "https://www.tiktok.com/@surajravuri?lang=en",
  },
  {
    src: "/assets/team/justin.jpeg",
    name: "Justin",
    instagram: "https://www.instagram.com/justinpf951/",
    tiktok: "https://www.tiktok.com/@justinpf951?lang=en",
  },
] as const;

export default function LandingPage() {
  return (
    <>
      <Nav />
      <main id="top" className="relative flex flex-1 flex-col">
        <Hero />
        <VisualStrip />
        <Coach />
        <Recovery />
        <Team />
      </main>
      <Reveal when="load" delay={920} variant="up" className="w-full shrink-0">
        <Footer />
      </Reveal>
    </>
  );
}

function Hero() {
  return (
    <section className="relative isolate overflow-hidden pb-12 pt-10 sm:pb-14 sm:pt-12 lg:pb-16 lg:pt-14">
      <div
        aria-hidden
        className="fitfo-hero-veil fitfo-hero-veil-enter pointer-events-none absolute inset-0 -z-10"
      />

      <div
        className={`mx-auto flex w-full flex-col items-center gap-7 px-4 sm:gap-8 sm:px-6 lg:flex-row lg:items-center lg:justify-center lg:gap-5 xl:gap-6 ${LANDING_CONTENT_MAX}`}
      >
        <div className="w-full lg:min-w-0 lg:flex-1 lg:max-w-[38rem]">
          <div
            className="animate-blur-fade-up glass-pill mb-4 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 sm:mb-5"
            style={{ animationDelay: "60ms" }}
          >
            <svg
              aria-hidden
              viewBox="0 0 384 512"
              className="h-3.5 w-3.5 shrink-0 text-white/70"
              fill="currentColor"
            >
              <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
            </svg>
            <span className="text-[13px] font-medium tracking-[-0.01em] text-white/75">
              Free to try on iPhone
            </span>
          </div>

          <h1
            className="animate-blur-fade-up text-[clamp(1.85rem,3.8vw,2.6rem)] font-semibold leading-[1.12] tracking-[-0.03em] text-white text-balance"
            style={{
              fontFamily: "var(--font-display)",
              animationDelay: "140ms",
            }}
          >
            Your favorite creator&apos;s workout,{" "}
            <span className="text-[var(--primary-bright)]">ready to train.</span>
          </h1>

          <div
            className="animate-blur-fade-up mt-4 max-w-2xl space-y-2 text-[15px] font-normal leading-relaxed text-white/82 sm:mt-5 sm:text-[16px]"
            style={{ animationDelay: "240ms" }}
          >
            <p>
              Turn fitness videos into gym-ready workouts with sets, reps, rest,
              and tracking.
            </p>
            <p className="hero-tagline relative mt-0.5 text-white">
              No typing. No guesswork. Just train.
            </p>
          </div>

          <div
            className="animate-blur-fade-up mt-8 flex flex-col gap-4 sm:mt-9 sm:flex-row sm:items-center sm:gap-5"
            style={{ animationDelay: "360ms" }}
          >
            <a
              href={APP_STORE_URL}
              target="_blank"
              rel="noreferrer"
              className="group glass-cta-primary inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-8 text-[15px] font-bold sm:w-auto sm:min-h-[52px] sm:px-9 sm:text-base"
            >
              Get Fitfo · App&nbsp;Store
              <ArrowRight
                className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-1"
                strokeWidth={2.5}
              />
            </a>
            <SeeTheAppLink className="hidden text-center text-[13px] font-medium text-white/50 underline-offset-4 transition-colors hover:text-white/85 hover:text-primary-bright hover:underline focus-visible:text-primary-bright focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-bright/50 focus-visible:ring-offset-2 focus-visible:ring-offset-black sm:inline sm:text-left" />
          </div>
        </div>

        <div className="relative flex w-full shrink-0 justify-center lg:w-auto lg:justify-end">
          <div
            className="animate-blur-fade-up relative"
            style={{ animationDelay: "200ms" }}
          >
            <div
              aria-hidden
              className="bg-orange-glow glow-breathe pointer-events-none absolute -inset-8 -z-10 scale-[1.06] opacity-90 sm:-inset-10"
            />
            <HeroDemoVideo
              poster={HERO_DEMO_POSTER}
              src={HERO_DEMO_MP4}
              label="Fitfo turning a TikTok workout into sets and reps"
            />
          </div>
        </div>
      </div>
    </section>
  );
}

const STRIP = [
  {
    img: IMG.import as string,
    label: "Share",
    sub: "one tap",
  },
  {
    img: IMG.coach as string,
    label: "Train",
    sub: "in the gym",
  },
  {
    img: IMG.session as string,
    label: "Log",
    sub: "every set",
  },
] as const;

function VisualStrip() {
  return (
    <section
      id="see"
      className="scroll-mt-20 border-t border-white/[0.06] bg-black/25 py-14 sm:py-16 lg:py-20"
    >
      <div className={`mx-auto ${LANDING_CONTENT_MAX} px-4 sm:px-6`}>
        <Reveal when="load" delay={380} variant="up">
          <div className="mx-auto mb-5 flex flex-col items-center sm:mb-6">
            <div className="relative">
              <div
                aria-hidden
                className="pointer-events-none absolute left-1/2 top-1/2 h-[4.5rem] w-[4.5rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--primary-bright)] opacity-[0.12] blur-2xl"
              />
              <div className="relative overflow-hidden rounded-full bg-gradient-to-b from-white/[0.09] to-transparent p-px shadow-[0_14px_36px_-20px_rgba(0,0,0,0.75)] ring-1 ring-white/[0.14]">
                <div className="relative overflow-hidden rounded-full bg-black/90">
                  <Image
                    src={STRIP_LOGO}
                    alt="Fitfo"
                    width={52}
                    height={52}
                    className="h-[52px] w-[52px] object-cover"
                  />
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
                  />
                </div>
              </div>
            </div>
          </div>
          <p className="text-center text-[11px] font-bold uppercase tracking-[0.34em] text-[var(--primary-bright)]">
            Why it feels unfair
          </p>
          <h2
            className="mx-auto mt-3 max-w-2xl text-center text-[clamp(1.35rem,3.5vw,1.875rem)] font-semibold leading-tight tracking-[-0.028em] text-white"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Stop watching.{" "}
            <span className="text-[var(--primary-bright)]">Start lifting.</span>
          </h2>
          <p className="mx-auto mt-3 max-w-md text-center text-[14px] text-white/60">
            No typing sets. No guesswork. Built for scrolling, made for squatting.
          </p>
        </Reveal>

        <div className="mt-12 grid grid-cols-1 gap-10 sm:grid-cols-3 sm:gap-6 lg:gap-10">
          {STRIP.map((item, i) => (
            <Reveal
              key={item.label}
              when="load"
              delay={480 + i * 92}
              variant="scale"
              className="flex flex-col items-center text-center"
            >
              <div className="relative mb-5">
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 -z-10 scale-125 rounded-full opacity-40 blur-3xl"
                  style={{
                    background:
                      "radial-gradient(circle at 50% 60%, rgba(255,106,44,0.35), transparent 65%)",
                  }}
                />
                <PhoneFrame
                  src={item.img}
                  alt=""
                  width={156}
                  float={i === 1 ? "slow" : true}
                  rotate={i === 0 ? -4 : i === 2 ? 4 : 0}
                />
              </div>
              <p
                className="text-xl font-bold tracking-[-0.03em] text-white"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {item.label}
              </p>
              <p className="mt-1 text-sm text-white/50">{item.sub}</p>
            </Reveal>
          ))}
        </div>

        <Reveal
          when="load"
          delay={780}
          className="mt-14 flex justify-center"
        >
          <a
            href={APP_STORE_URL}
            target="_blank"
            rel="noreferrer"
            className="group glass-cta-primary inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full px-8 text-[15px] font-bold sm:min-h-[50px]"
          >
            Download free
            <ArrowRight
              className="h-4 w-4 transition-transform group-hover:translate-x-1"
              strokeWidth={2.5}
            />
          </a>
        </Reveal>
      </div>
    </section>
  );
}

const COACH_FEATURES = [
  {
    icon: MessageSquareText,
    title: "Form cues",
    sub: "Dialed-in technique on every lift",
  },
  {
    icon: Dumbbell,
    title: "Weight guidance",
    sub: "Concrete starting loads, no guessing",
  },
  {
    icon: Repeat2,
    title: "Smart swaps",
    sub: "Easy substitutions for any equipment",
  },
  {
    icon: BrainCircuit,
    title: "Knows your plan",
    sub: "Trained on the workout you opened",
  },
] as const;

const COACH_CHIPS = ["Start weight", "Form cue", "Warm up"] as const;

function Coach() {
  return (
    <section
      id="coach"
      className="relative scroll-mt-20 overflow-hidden border-t border-white/[0.06] bg-black/[0.22] py-16 sm:py-20 lg:py-24"
    >
      <div
        aria-hidden
        className="glow-breathe pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[42rem] w-[42rem] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-[0.16] blur-[120px]"
        style={{
          background:
            "radial-gradient(circle, rgba(255,106,44,0.5), transparent 60%)",
        }}
      />

      <div className={`mx-auto ${LANDING_CONTENT_MAX} px-4 sm:px-6`}>
        <div className="grid items-center gap-14 lg:grid-cols-2 lg:gap-20">
          {/* Phones */}
          <Reveal
            when="viewport"
            variant="scale"
            className="order-2 lg:order-1"
          >
            <div className="relative mx-auto flex max-w-md justify-center">
              <div
                aria-hidden
                className="coach-ring-spin pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[24rem] w-[24rem] rounded-full border border-dashed border-[var(--primary-bright)]/20 sm:h-[28rem] sm:w-[28rem]"
              />
              <div className="relative pb-10 pl-6 sm:pb-0 sm:pl-0">
                <PhoneFrame
                  src="/assets/coach-chat.png"
                  alt="Fitfo AI coach answering a question during a workout"
                  width={232}
                  float="slow"
                  rotate={3}
                  glow
                />
                <div className="absolute -bottom-6 -left-8 hidden sm:block">
                  <PhoneFrame
                    src="/assets/coach-tip.png"
                    alt="Coach tip prompt during a working set"
                    width={150}
                    float
                    rotate={-7}
                  />
                </div>
              </div>
            </div>
          </Reveal>

          {/* Copy + animated chat */}
          <div className="order-1 lg:order-2">
            <Reveal when="viewport" variant="up">
              <h2
                className="text-[clamp(1.6rem,4vw,2.6rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-white"
                style={{ fontFamily: "var(--font-display)" }}
              >
                A coach that knows{" "}
                <span className="text-[var(--primary-bright)]">
                  your exact workout.
                </span>
              </h2>
              <p className="mt-5 max-w-md text-[15px] leading-relaxed text-white/70 sm:text-base">
                Tap the coach mid set for form cues, weight guidance, and smart
                swaps. It is trained on the workout you opened, so the answers
                actually fit what you are doing.
              </p>
            </Reveal>

            {/* Animated chat preview */}
            <Reveal when="viewport" variant="up" delay={120} className="mt-8">
              <div className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-4 backdrop-blur-sm sm:p-5">
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className="see-app-live-dot h-2 w-2 rounded-full bg-emerald-400"
                  />
                  <span className="text-xs font-semibold text-white/80">
                    Coach
                  </span>
                </div>

                <div className="mt-4 flex flex-col gap-3">
                  <div
                    className="coach-bubble-in max-w-[82%] self-end rounded-2xl rounded-br-md bg-[var(--primary)] px-4 py-2.5 text-[13px] font-medium text-white shadow-[0_12px_32px_-14px_rgba(255,106,44,0.65)]"
                    style={{ animationDelay: "200ms" }}
                  >
                    What weight should I start with on Bench?
                  </div>
                  <div
                    className="coach-bubble-in max-w-[88%] self-start rounded-2xl rounded-bl-md border border-white/10 bg-white/[0.05] px-4 py-2.5 text-[13px] leading-relaxed text-white/80"
                    style={{ animationDelay: "620ms" }}
                  >
                    Pick a load you can control for 9 clean reps. If unsure,
                    start near 50 to 60% of your 1RM and adjust from there.
                  </div>
                  <div
                    className="coach-bubble-in inline-flex w-fit items-center gap-1.5 self-start rounded-full border border-white/10 bg-white/[0.04] px-3 py-2"
                    style={{ animationDelay: "1040ms" }}
                  >
                    <span
                      className="coach-typing-dot h-1.5 w-1.5 rounded-full bg-white/60"
                      style={{ animationDelay: "0ms" }}
                    />
                    <span
                      className="coach-typing-dot h-1.5 w-1.5 rounded-full bg-white/60"
                      style={{ animationDelay: "160ms" }}
                    />
                    <span
                      className="coach-typing-dot h-1.5 w-1.5 rounded-full bg-white/60"
                      style={{ animationDelay: "320ms" }}
                    />
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  {COACH_CHIPS.map((chip, i) => (
                    <span
                      key={chip}
                      className="coach-chip-float rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-white/75"
                      style={{ animationDelay: `${i * 600}ms` }}
                    >
                      {chip}
                    </span>
                  ))}
                </div>
              </div>
            </Reveal>

            {/* Feature grid */}
            <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
              {COACH_FEATURES.map((feature, i) => (
                <Reveal
                  key={feature.title}
                  when="viewport"
                  variant="up"
                  delay={180 + i * 90}
                >
                  <div className="group flex h-full items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3.5 transition duration-300 hover:-translate-y-0.5 hover:border-[var(--primary-bright)]/35 hover:bg-white/[0.04]">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--primary)]/15 text-[var(--primary-bright)] transition duration-300 group-hover:scale-110">
                      <feature.icon className="h-4 w-4" strokeWidth={2} />
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-white">
                        {feature.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-white/55">
                        {feature.sub}
                      </p>
                    </div>
                  </div>
                </Reveal>
              ))}
            </div>

            <Reveal when="viewport" variant="up" delay={560} className="mt-9">
              <a
                href={APP_STORE_URL}
                target="_blank"
                rel="noreferrer"
                className="group glass-cta-primary inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full px-8 text-[15px] font-bold sm:min-h-[50px]"
              >
                Meet your coach
                <ArrowRight
                  className="h-4 w-4 transition-transform group-hover:translate-x-1"
                  strokeWidth={2.5}
                />
              </a>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}

const RECOVERY_FEATURES = [
  {
    icon: Activity,
    title: "Muscle heatmap",
    sub: "See which muscles are sore or ready",
  },
  {
    icon: Gauge,
    title: "Per-muscle readiness",
    sub: "All 11 muscle groups scored live",
  },
  {
    icon: HeartPulse,
    title: "Auto from your sets",
    sub: "Calculated from the sets you log",
  },
  {
    icon: BatteryCharging,
    title: "Train the right thing",
    sub: "Hit ready muscles, skip the sore",
  },
] as const;

const RECOVERY_STATES = [
  { label: "Highly Fatigued", color: "#ef4444" },
  { label: "Recovering", color: "#f59e0b" },
  { label: "Trainable", color: "#84cc16" },
  { label: "Ready", color: "#22c55e" },
] as const;

function Recovery() {
  return (
    <section
      id="recovery"
      className="relative scroll-mt-20 overflow-hidden border-t border-white/[0.06] py-16 sm:py-20 lg:py-24"
    >
      <div
        aria-hidden
        className="glow-breathe pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[42rem] w-[42rem] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-[0.14] blur-[120px]"
        style={{
          background:
            "radial-gradient(circle, rgba(34,197,94,0.45), transparent 60%)",
        }}
      />

      <div className={`mx-auto ${LANDING_CONTENT_MAX} px-4 sm:px-6`}>
        <div className="grid items-center gap-14 lg:grid-cols-2 lg:gap-20">
          {/* Copy + readiness preview */}
          <div className="order-1">
            <Reveal when="viewport" variant="up">
              <h2
                className="text-[clamp(1.6rem,4vw,2.6rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-white"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Know exactly{" "}
                <span className="text-emerald-400">what&apos;s ready</span> to
                train.
              </h2>
              <p className="mt-5 max-w-md text-[15px] leading-relaxed text-white/70 sm:text-base">
                Fitfo turns every set you log into a live recovery map. See which
                muscles are fried, which are bouncing back, and which are ready
                to push, so no session is wasted.
              </p>
            </Reveal>

            {/* Animated readiness meter */}
            <Reveal when="viewport" variant="up" delay={120} className="mt-8">
              <div className="rounded-3xl border border-white/[0.08] bg-white/[0.03] p-4 backdrop-blur-sm sm:p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white/80">
                    Today
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
                    <span
                      aria-hidden
                      className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                    />
                    11 / 11 ready
                  </span>
                </div>

                <div className="mt-4 flex flex-col gap-3">
                  {[
                    { name: "Chest", pct: 100 },
                    { name: "Back", pct: 82 },
                    { name: "Legs", pct: 64 },
                    { name: "Shoulders", pct: 38 },
                  ].map((m, i) => (
                    <div key={m.name} className="flex items-center gap-3">
                      <span className="w-20 shrink-0 text-xs font-medium text-white/60">
                        {m.name}
                      </span>
                      <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                        <span
                          className="recovery-bar-fill absolute inset-y-0 left-0 rounded-full"
                          style={{
                            ["--recovery-target" as string]: `${m.pct}%`,
                            background:
                              m.pct >= 80
                                ? "linear-gradient(90deg,#84cc16,#22c55e)"
                                : m.pct >= 55
                                  ? "linear-gradient(90deg,#f59e0b,#84cc16)"
                                  : "linear-gradient(90deg,#ef4444,#f59e0b)",
                            animationDelay: `${200 + i * 140}ms`,
                          }}
                        />
                      </span>
                    </div>
                  ))}
                </div>

                <div className="mt-5 flex flex-wrap gap-x-4 gap-y-2">
                  {RECOVERY_STATES.map((state) => (
                    <span
                      key={state.label}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white/55"
                    >
                      <span
                        aria-hidden
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: state.color }}
                      />
                      {state.label}
                    </span>
                  ))}
                </div>
              </div>
            </Reveal>

            {/* Feature grid */}
            <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
              {RECOVERY_FEATURES.map((feature, i) => (
                <Reveal
                  key={feature.title}
                  when="viewport"
                  variant="up"
                  delay={180 + i * 90}
                >
                  <div className="group flex h-full items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3.5 transition duration-300 hover:-translate-y-0.5 hover:border-emerald-400/35 hover:bg-white/[0.04]">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-400/15 text-emerald-300 transition duration-300 group-hover:scale-110">
                      <feature.icon className="h-4 w-4" strokeWidth={2} />
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-white">
                        {feature.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-white/55">
                        {feature.sub}
                      </p>
                    </div>
                  </div>
                </Reveal>
              ))}
            </div>

            <Reveal when="viewport" variant="up" delay={560} className="mt-9">
              <a
                href={APP_STORE_URL}
                target="_blank"
                rel="noreferrer"
                className="group glass-cta-primary inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full px-8 text-[15px] font-bold sm:min-h-[50px]"
              >
                Track your recovery
                <ArrowRight
                  className="h-4 w-4 transition-transform group-hover:translate-x-1"
                  strokeWidth={2.5}
                />
              </a>
            </Reveal>
          </div>

          {/* Phone */}
          <Reveal
            when="viewport"
            variant="scale"
            className="order-2"
          >
            <div className="relative mx-auto flex max-w-md justify-center">
              <div
                aria-hidden
                className="coach-ring-spin pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[24rem] w-[24rem] rounded-full border border-dashed border-emerald-400/20 sm:h-[28rem] sm:w-[28rem]"
              />
              <PhoneFrame
                src="/assets/recovery.png"
                alt="Fitfo recovery map showing per-muscle readiness"
                width={244}
                float="slow"
                rotate={-3}
                glow
              />
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

function Team() {
  return (
    <section
      id="team"
      className="scroll-mt-20 border-t border-white/[0.06] bg-black/[0.18] py-14 sm:py-16 lg:py-20"
    >
      <div className={`mx-auto ${LANDING_CONTENT_MAX} px-4 sm:px-6`}>
        <Reveal when="load" delay={660} variant="up">
          <h2
            className="mx-auto max-w-xl px-2 text-center text-[clamp(1.05rem,3.4vw,1.35rem)] font-semibold leading-snug tracking-[-0.035em] text-white sm:max-w-none"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Used by your{" "}
            <span className="text-[var(--primary-bright)] drop-shadow-[0_0_32px_rgba(255,106,44,0.35)]">
              favorite fitness influencers
            </span>
          </h2>
          <p className="mx-auto mt-4 max-w-md text-center text-[15px] leading-relaxed text-white/65">
            Backed by{" "}
            <span className="font-semibold text-[var(--primary-bright)]">
              {TEAM_COMBINED_FOLLOWERS}
            </span>{" "}
            combined followers across our creators
          </p>
        </Reveal>
        <div className="mx-auto mt-12 grid max-w-2xl grid-cols-1 gap-12 sm:max-w-none sm:grid-cols-3 sm:gap-10">
          {TEAM.map((member, i) => (
            <Reveal
              key={member.name}
              when="load"
              delay={730 + i * 90}
              variant="up"
              className="flex flex-col items-center text-center"
            >
              <div className="relative mb-4">
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 -z-10 scale-110 rounded-full opacity-35 blur-2xl"
                  style={{
                    background:
                      "radial-gradient(circle at 50% 50%, rgba(255,106,44,0.32), transparent 70%)",
                  }}
                />
                <Image
                  src={member.src}
                  alt=""
                  width={160}
                  height={160}
                  className="h-40 w-40 rounded-full border border-white/[0.1] object-cover shadow-[0_12px_40px_rgba(0,0,0,0.45)]"
                />
              </div>
              <p
                className="text-lg font-semibold tracking-[-0.02em] text-white"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {member.name}
              </p>
              <div className="mt-3 flex items-center justify-center gap-3">
                <a
                  href={member.instagram}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${member.name} on Instagram`}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-white/75 transition hover:border-[var(--primary-bright)]/40 hover:bg-white/[0.1] hover:text-white"
                >
                  <InstagramIcon className="h-4 w-4" />
                </a>
                <a
                  href={member.tiktok}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${member.name} on TikTok`}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-white/75 transition hover:border-[var(--primary-bright)]/40 hover:bg-white/[0.1] hover:text-white"
                >
                  <TikTokIcon className="h-4 w-4" />
                </a>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
    >
      <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
    </svg>
  );
}

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      className={className}
      viewBox="0 0 24 24"
      fill="currentColor"
    >
      <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.89-2.89 2.89 2.89 0 012.89-2.89c.28 0 .54.04.79.1V9.01a6.27 6.27 0 00-.79-.05 6.34 6.34 0 00-6.34 6.34 6.34 6.34 0 006.34 6.34 6.34 6.34 0 006.33-6.34V8.69a8.18 8.18 0 004.78 1.52V6.76a4.85 4.85 0 01-1.01-.07z" />
    </svg>
  );
}
