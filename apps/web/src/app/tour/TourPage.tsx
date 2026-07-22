"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { InstagramIcon } from "@/app/[handle]/coachBrand";
import { FitFoAppShowcase } from "@/components/site/FitFoAppShowcase";
import { MEAL_PLAN_PRICE } from "@/lib/demoProgram";
import { SITE_LOGO_SRC } from "@/lib/siteUrls";

/**
 * Visual copy of the live Jacob & Nuno storefront
 * (components/coaching/CoachMarketingLanding), with every prop resolved to
 * fixed values and one extra section for the $30 community tier.
 *
 * Deliberately a COPY rather than a shared component: the live storefront keeps
 * its real checkout, analytics and API calls untouched. This page makes zero
 * network calls and every button hands straight into setup.
 */

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

const COMMUNITY_NAME = "Jacob & Nuno";
const FIRST_MARK = "Jacob";
const MOTTO = "We’re going to get you jacked.";
const IG_HANDLE = "@jacoboestreichercoaching";
const IG_URL = "https://instagram.com/jacoboestreichercoaching";
const NUNO_IG_HANDLE = "@nunoliftz";
const NUNO_IG_URL = "https://instagram.com/nunoliftz";
const PRICE_LABEL = "$125";
const PRICE_SUFFIX = "/mo";
const CTA_LABEL = `Join now ${PRICE_LABEL}`;
const THEN_LINE = `Then ${PRICE_LABEL}${PRICE_SUFFIX}. Cancel anytime.`;
const COMMUNITY_PRICE_LABEL = "$30";

const DUO_PHOTOS = [
  { name: "Jacob", photoUrl: "/assets/team/jacob1.jpeg" },
  { name: "Nuno", photoUrl: "/assets/team/nuno1.jpeg" },
] as const;

const HERO_PHOTO = DUO_PHOTOS[0].photoUrl;

const WEEK = [
  {
    day: "Day 1",
    title: "Start in minutes",
    body: `Join, open FitFo. ${COMMUNITY_NAME} locks in your first plan.`,
  },
  {
    day: "Train days",
    title: "Sessions that fit",
    body: "Built around the days you can train. Life gets busy. Next week bends.",
  },
  {
    day: "Check-ins",
    title: `${COMMUNITY_NAME} stays on it`,
    body: "Log weight, sessions, how you feel. They review it and adjust next week.",
  },
  {
    day: "Weekly",
    title: "Plan vs reality",
    body: `${COMMUNITY_NAME} reviews what you logged and adjusts.`,
  },
] as const;

const DOCS = [
  {
    title: "Onboarding",
    body: `${COMMUNITY_NAME} reviews your schedule, gear, and goal, then approves the plan.`,
  },
  {
    title: "Training",
    body: "Sessions match your days and equipment. Bad week? The plan bends.",
  },
  {
    title: "Check-ins",
    body: `Quick updates. ${COMMUNITY_NAME} reviews what you logged on your check-in.`,
  },
  {
    title: "Nutrition",
    body: `Targets from what you logged. ${COMMUNITY_NAME} approves every change.`,
  },
  {
    title: "Community",
    body: `${COMMUNITY_NAME} posts and replies as themselves.`,
  },
  {
    title: "Membership",
    body: "Join today, then monthly. Cancel anytime. Lives in FitFo.",
  },
] as const;

const RECORD_BULLETS = [
  `${COMMUNITY_NAME} reads your intake and approves your plan.`,
  `Rough week? ${COMMUNITY_NAME} adjusts next week’s plan.`,
  "Weekly adjustments from what you logged.",
] as const;

const PRICING_INCLUDES = [
  `Plan approved by ${COMMUNITY_NAME}`,
  "Weekly training + nutrition reviews",
  "Weekly check-ins reviewed by your coaches",
  "Form feedback and plan changes",
  "Community in FitFo",
] as const;

const COMMUNITY_INCLUDES = [
  "A program built from your intake, adjusted by Jacob and Nuno from your check-ins",
  "Full training and nutrition tracking in the same app",
  "The members room, where Jacob and Nuno post and reply",
  `2:1 at ${PRICE_LABEL}${PRICE_SUFFIX} adds Jacob and Nuno personally on your week`,
] as const;

const FAQS = [
  {
    q: "Who builds my plan?",
    a: `${COMMUNITY_NAME}. They approve your plan and review your check-ins each week.`,
  },
  {
    q: "What am I charged?",
    a: `${PRICE_LABEL} a month for 2:1, or ${COMMUNITY_PRICE_LABEL} a month for the community. Cancel anytime.`,
  },
  {
    q: "Do I need a gym?",
    a: "No. Built from your equipment, schedule, and level.",
  },
  {
    q: "How is this different from an app?",
    a: `${COMMUNITY_NAME} reviews what you actually did each week. The plan bends around your life.`,
  },
  {
    q: "What happens after I join?",
    a: "Answer a few questions, open FitFo, and you’re in.",
  },
] as const;

function useInView<T extends HTMLElement = HTMLElement>() {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      const id = requestAnimationFrame(() => setInView(true));
      return () => cancelAnimationFrame(id);
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            setInView(true);
            io.disconnect();
            break;
          }
        }
      },
      { threshold: 0.18, rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return { ref, inView };
}

function Reveal({
  children,
  delay = 0,
  className,
  style,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const { ref, inView } = useInView<HTMLDivElement>();
  return (
    <div
      ref={ref}
      className={`fo-reveal${inView ? " is-in" : ""}${className ? ` ${className}` : ""}`}
      style={{ transitionDelay: `${delay}s`, ...style }}
    >
      {children}
    </div>
  );
}

function Eyebrow({ children, center }: { children: ReactNode; center?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-[#ff8a4c] ${
        center ? "justify-center" : ""
      }`}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff6a2c]" />
      {children}
    </span>
  );
}

function CtaButton({
  onClick,
  children,
  className = "",
  size = "md",
}: {
  onClick: () => void;
  children: ReactNode;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center justify-center rounded-full bg-[#ff5a14] font-semibold text-white transition hover:brightness-110 ${
        size === "sm" ? "h-9 px-4 text-[13px]" : "h-12 px-6 text-[15px]"
      } ${className}`}
      style={{ boxShadow: "0 14px 36px -14px rgba(255,90,20,.85)" }}
    >
      {children}
    </button>
  );
}

export function TourPage() {
  const router = useRouter();
  const joinNow = useCallback(() => router.push("/demo"), [router]);

  return (
    <div className="relative min-h-screen w-full bg-[#070608] text-[#f5f5f4]">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#070608]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1100px] items-center justify-between px-5 py-3.5 sm:px-8">
          <Link href="/" className="flex items-center gap-2.5 no-underline">
            <Image
              src={SITE_LOGO_SRC}
              alt=""
              width={26}
              height={26}
              className="h-[26px] w-[26px] object-contain"
            />
            <span className="text-[15px] font-bold tracking-[-0.01em]">
              <span className="text-[#ff6a2c]">{COMMUNITY_NAME}</span>{" "}
              <span className="text-[#f5f5f4]">Coaching</span>
            </span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-3">
            <a
              href="#community"
              className="rounded-full px-2.5 py-1.5 text-[13px] font-semibold text-[#a1a1aa] no-underline transition hover:text-[#f5f5f4] sm:px-3"
            >
              Community {COMMUNITY_PRICE_LABEL}
            </a>
            <CtaButton onClick={joinNow} size="sm">
              {CTA_LABEL}
            </CtaButton>
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 70% 50% at 20% 0%, rgba(255,90,20,.22), transparent 60%), radial-gradient(ellipse 50% 40% at 90% 20%, rgba(255,120,40,.1), transparent 55%)",
          }}
        />
        <div className="relative mx-auto grid max-w-[1100px] gap-10 px-5 pb-16 pt-10 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-14 lg:pt-16">
          <div>
            <div className="flex flex-col items-start gap-2.5">
              <Eyebrow>{COMMUNITY_NAME}</Eyebrow>
            </div>
            <h1
              className="mt-4 text-[clamp(2rem,4.6vw,3.4rem)] font-bold leading-[1.08] tracking-[-0.03em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              {COMMUNITY_NAME} on your plan,{" "}
              <em className="not-italic text-[#ff6a2c]">for {PRICE_LABEL} to start</em>.
            </h1>
            <p className="mt-4 max-w-[520px] text-[15.5px] leading-relaxed text-[#a1a1aa]">
              {MOTTO}
            </p>
            <div className="mt-7 flex flex-col items-start gap-2.5">
              <CtaButton onClick={joinNow}>{CTA_LABEL} →</CtaButton>
              <p className="text-[13px] text-[#71717a]">
                {THEN_LINE}{" "}
                <a
                  href="#community"
                  className="font-semibold text-[#ff8a4c] underline-offset-4 hover:underline"
                >
                  Or start in the community for {COMMUNITY_PRICE_LABEL}
                  {PRICE_SUFFIX}
                </a>
                .
              </p>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-5">
              <a
                href={IG_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#ff8a4c] hover:underline"
              >
                <InstagramIcon size={16} />
                {IG_HANDLE}
              </a>
              <a
                href={NUNO_IG_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#ff8a4c] hover:underline"
              >
                <InstagramIcon size={16} />
                {NUNO_IG_HANDLE}
              </a>
            </div>
          </div>

          <div
            id="vslFrame"
            className="relative mx-auto aspect-[9/16] w-full max-w-[320px] overflow-hidden rounded-[28px] border border-white/12 bg-[#050406] text-left shadow-[0_40px_90px_-40px_rgba(0,0,0,.95)]"
          >
            <button
              type="button"
              onClick={joinNow}
              className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center"
              aria-label={`Join ${COMMUNITY_NAME}`}
            >
              <span
                aria-hidden
                className="absolute inset-0 bg-cover bg-center opacity-25"
                style={{
                  backgroundImage: `url(${HERO_PHOTO})`,
                  filter: "saturate(0.7) brightness(0.35)",
                }}
              />
            </button>

            <span className="pointer-events-none absolute left-4 top-4 z-[2] rounded-full border border-[#ff8a4c]/50 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
              {FIRST_MARK}
            </span>
            <div className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center">
              <div className="flex -space-x-6">
                {DUO_PHOTOS.map((p, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={p.name}
                    src={p.photoUrl}
                    alt=""
                    className="h-28 w-28 rounded-full border-2 border-[#070608] object-cover shadow-xl sm:h-32 sm:w-32"
                    style={{ zIndex: DUO_PHOTOS.length - i }}
                  />
                ))}
              </div>
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-black/90 via-black/50 to-transparent p-5 pt-16">
              <p
                className="text-[22px] font-bold text-white"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {COMMUNITY_NAME}
              </p>
              <p className="mt-1 text-[13px] font-semibold text-[#ff8a4c]">{IG_HANDLE}</p>
              <p className="mt-1 text-[13px] text-[#d4d4d8]">
                {CTA_LABEL}
                {PRICE_SUFFIX}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section id="week" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal>
            <Eyebrow>What a week looks like</Eyebrow>
            <h2
              className="mt-3 max-w-[640px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold leading-tight tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              You train. The plan keeps up. {COMMUNITY_NAME} stays on it.
            </h2>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {WEEK.map((w, i) => (
              <Reveal key={w.day} delay={i * 0.05}>
                <div className="h-full rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                    {w.day}
                  </div>
                  <h3 className="mt-2 text-[16px] font-bold text-[#f5f5f4]">{w.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                    {w.body}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section
        id="app"
        className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8"
      >
        <div className="mx-auto max-w-[1100px]">
          <Reveal className="mx-auto max-w-[560px] text-center">
            <Eyebrow center>See the app</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              This is what it looks like inside.
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#a1a1aa]">
              Train, check in, get plan updates from {COMMUNITY_NAME}. All in FitFo.
            </p>
          </Reveal>
          <FitFoAppShowcase className="mt-10" />
        </div>
      </section>

      <section id="how" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal>
            <Eyebrow>What the app actually does</Eyebrow>
            <h2
              className="mt-3 max-w-[560px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Plain answers, feature by feature.
            </h2>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {DOCS.map((d, i) => (
              <Reveal key={d.title} delay={i * 0.04}>
                <div className="h-full rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                  <h3 className="text-[16px] font-bold text-[#f5f5f4]">{d.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                    {d.body}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>
          <div className="mt-12 flex flex-col items-center gap-2">
            <CtaButton onClick={joinNow}>{CTA_LABEL} →</CtaButton>
            <p className="text-[13px] text-[#71717a]">{THEN_LINE}</p>
          </div>
        </div>
      </section>

      <section className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto grid max-w-[1100px] gap-10 lg:grid-cols-2 lg:items-center">
          <Reveal>
            <Eyebrow>{COMMUNITY_NAME}, on record</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.5rem,3.2vw,2.2rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              {COMMUNITY_NAME} actually sees your week.
            </h2>
            <ul className="mt-6 space-y-4">
              {RECORD_BULLETS.map((line) => (
                <li
                  key={line}
                  className="flex gap-3 text-[14.5px] leading-relaxed text-[#d4d4d8]"
                >
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#ff5a14] text-[11px] font-black text-[#0a0604]">
                    ✓
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </Reveal>
          <Reveal delay={0.08}>
            <div className="rounded-2xl border border-white/[0.1] bg-[#100e11] p-5 shadow-[0_30px_70px_-40px_rgba(0,0,0,.9)]">
              <div className="mb-4 flex items-center justify-between">
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#71717a]">
                  Weekly check-in
                </div>
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                  Reviewed by {COMMUNITY_NAME}
                </div>
              </div>
              <div className="mb-3 rounded-xl bg-white/[0.06] px-4 py-3 text-[13.5px] leading-relaxed text-[#d4d4d8]">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#71717a]">
                  Member note
                </div>
                Rough week. Only got 2 sessions in and ate out a lot.
              </div>
              <div className="rounded-xl bg-[#ff5a14]/15 px-4 py-3 text-[13.5px] leading-relaxed text-[#f5f5f4]">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                  Plan update
                </div>
                That&apos;s a normal week, not a failed one. Thursday&apos;s session moved and
                Friday volume pulled down. Get Monday in and you&apos;re back on pace.
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      <section
        id="pricing"
        className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8"
      >
        <div className="mx-auto max-w-[520px] text-center">
          <Reveal>
            <Eyebrow center>One membership</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Everything included. One price.
            </h2>
          </Reveal>
          <Reveal delay={0.06}>
            <div className="mt-10 rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-left shadow-[0_40px_80px_-48px_rgba(0,0,0,.9)] sm:p-9">
              <div
                className="text-[clamp(2.4rem,6vw,3.2rem)] font-bold tracking-[-0.03em]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {PRICE_LABEL}
                <span className="text-[1.1rem] font-semibold text-[#a1a1aa]">
                  {PRICE_SUFFIX}
                </span>
              </div>
              <div className="mt-2 inline-flex rounded-full border border-[#ff6a2c]/40 bg-[#ff5a14]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                Billed monthly
              </div>
              <ul className="mt-6 space-y-3">
                {PRICING_INCLUDES.map((item) => (
                  <li
                    key={item}
                    className="flex gap-3 text-[14px] leading-snug text-[#d4d4d8]"
                  >
                    <span className="mt-0.5 text-[#ff6a2c]">✓</span>
                    {item}
                  </li>
                ))}
              </ul>
              <CtaButton onClick={joinNow} className="mt-7 w-full">
                {CTA_LABEL} →
              </CtaButton>
              <p className="mt-3 text-center text-[13px] text-[#71717a]">{THEN_LINE}</p>
            </div>
          </Reveal>
        </div>
      </section>

      <section id="community" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[520px] text-center">
          <Reveal>
            <Eyebrow center>Community option</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Or start in the community for {COMMUNITY_PRICE_LABEL}.
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#a1a1aa]">
              {COMMUNITY_PRICE_LABEL}/mo is the community tier. You answer the same intake,
              and Jacob and Nuno build the program you start on, then adjust it from your
              check-ins. Everything lives in the same app, and the members room comes with
              it.
            </p>
          </Reveal>
          <Reveal delay={0.06}>
            <div className="mt-8 rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-left shadow-[0_40px_80px_-48px_rgba(0,0,0,.9)] sm:p-9">
              <div
                className="text-[clamp(2rem,5vw,2.6rem)] font-bold tracking-[-0.03em]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {COMMUNITY_PRICE_LABEL}
                <span className="text-[1.1rem] font-semibold text-[#a1a1aa]">
                  {PRICE_SUFFIX}
                </span>
              </div>
              <ul className="mt-6 space-y-3">
                {COMMUNITY_INCLUDES.map((item) => (
                  <li
                    key={item}
                    className="flex gap-3 text-[14px] leading-snug text-[#d4d4d8]"
                  >
                    <span className="mt-0.5 text-[#ff6a2c]">✓</span>
                    {item}
                  </li>
                ))}
              </ul>
              <p className="mt-6 border-t border-white/[0.08] pt-5 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                <b className="text-[#f5f5f4]">Meal plan, {MEAL_PLAN_PRICE} extra.</b> Jacob and
                Nuno write your meals by hand around your targets, so it is priced on top.
                Tracking is not: your calorie and macro targets and full food logging come with
                every membership, and 2:1 includes the meal plan.
              </p>
              <CtaButton onClick={joinNow} className="mt-7 w-full">
                Join the community · {COMMUNITY_PRICE_LABEL}
                {PRICE_SUFFIX} →
              </CtaButton>
            </div>
          </Reveal>
        </div>
      </section>

      <section id="join" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[640px]">
          <div className="rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-center sm:p-10">
            <Eyebrow center>Start today</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.5rem,3.5vw,2.1rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Join {COMMUNITY_NAME}.
            </h2>
            <p className="mx-auto mt-3 max-w-[420px] text-[15px] leading-relaxed text-[#a1a1aa]">
              Join today. Answer a few questions. Start in FitFo.
            </p>
            <CtaButton onClick={joinNow} className="mt-7 w-full max-w-[360px]">
              {CTA_LABEL} →
            </CtaButton>
          </div>

          <div className="mt-16">
            <h2
              className="text-center text-[clamp(1.4rem,3vw,1.9rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Questions
            </h2>
            <div className="mt-6 space-y-2">
              {FAQS.map((f) => (
                <details
                  key={f.q}
                  className="group rounded-2xl border border-white/[0.08] bg-white/[0.02] px-5 py-1 open:bg-white/[0.04]"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-4 text-left text-[15px] font-semibold text-[#f5f5f4] [&::-webkit-details-marker]:hidden">
                    {f.q}
                    <span className="text-[#71717a] transition group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="pb-4 text-[14px] leading-relaxed text-[#a1a1aa]">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Extra bottom padding clears the always-on join bar. */}
      <footer className="border-t border-white/[0.06] px-5 pb-28 pt-10 sm:px-8">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center justify-between gap-4 sm:flex-row">
          <span className="text-[14px] font-bold">
            <span className="text-[#ff6a2c]">{COMMUNITY_NAME}</span> Coaching
          </span>
          <small className="text-[12px] text-[#52525b]">© 2026 Vaayu Athletics Inc</small>
        </div>
      </footer>

      {/*
        Both ways in, on screen from the top of the page and never scrolled
        away. Whichever section you happen to be reading, the community and the
        2:1 are one tap apart.
      */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#070608]/95 px-4 py-3 backdrop-blur-xl"
        style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto flex max-w-[760px] flex-col gap-2 sm:flex-row sm:items-center sm:justify-center lg:justify-between">
          <span className="hidden shrink-0 text-[13px] text-[#a1a1aa] lg:block">
            Two ways in. Cancel anytime.
          </span>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <button
              type="button"
              onClick={joinNow}
              className="inline-flex h-11 flex-1 items-center justify-center rounded-full border border-white/20 bg-white/[0.06] px-4 text-[13.5px] font-semibold text-[#f5f5f4] transition hover:bg-white/[0.12] sm:h-9 sm:flex-none sm:text-[13px]"
            >
              Community · {COMMUNITY_PRICE_LABEL}
              {PRICE_SUFFIX}
            </button>
            <CtaButton onClick={joinNow} size="sm" className="h-11 flex-1 sm:h-9 sm:flex-none">
              2:1 · {PRICE_LABEL}
              {PRICE_SUFFIX}
            </CtaButton>
          </div>
        </div>
      </div>
    </div>
  );
}
