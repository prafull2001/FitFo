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
import { MEAL_PLAN_PRICE } from "@/lib/demoProgram";
import { SITE_LOGO_SRC } from "@/lib/siteUrls";

/**
 * Visual copy of the live Jacob & Nuno storefront
 * (components/coaching/CoachMarketingLanding), with every prop resolved to
 * fixed values and two offers on the page: 2:1 coaching and The Community.
 *
 * Deliberately a COPY rather than a shared component: the live storefront keeps
 * its real checkout, analytics and API calls untouched. This page makes zero
 * network calls and every button hands straight into setup.
 */

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

const COACHES_NAME = "Jacob & Nuno";
const COACHES = "Jacob and Nuno";
const MOTTO = "We’re going to get you jacked.";
const IG_HANDLE = "@jacoboestreichercoaching";
const IG_URL = "https://instagram.com/jacoboestreichercoaching";
const NUNO_IG_HANDLE = "@nunoliftz";
const NUNO_IG_URL = "https://instagram.com/nunoliftz";

/** 2:1 coaching. The quarter is the offer we lead with; the month stays behind it. */
const PRICE_LABEL = "$125";
const PRICE_SUFFIX = "/mo";
const QUARTER_PRICE_LABEL = "$250";
const QUARTER_TERM_LABEL = "for 3 months";

/** The Community. A complete membership with a narrower job, not a smaller one. */
const COMMUNITY_PRICE_LABEL = "$30";

const CTA_LABEL = `Start 3 months ${QUARTER_PRICE_LABEL}`;
const CTA_SHORT = `2:1 · ${QUARTER_PRICE_LABEL}`;

const DUO_PHOTOS = [
  { name: "Jacob", photoUrl: "/assets/team/jacob1.jpeg" },
  { name: "Nuno", photoUrl: "/assets/team/nuno1.jpeg" },
] as const;




/** 2:1 Coaching. Private is the word for it, every time. */
const PRICING_INCLUDES = [
  "Everything in the community membership: your program, your targets, full tracking and the members room",
  `Your programming written for you privately by ${COACHES}`,
  "Your nutrition written for you, and rewritten as your results move",
  "Dedicated time on your file every week",
  "The coaching calls",
] as const;

/** The Community. Specific and numerous on purpose: this is a full product. */
const COMMUNITY_INCLUDES = [
  `A program built from your intake by ${COACHES}`,
  "Rewritten every week off your daily check-ins",
  "Calorie and macro targets set for you",
  "Set by set training tracking: weight, reps and your last numbers",
  "Food and cardio logged in the same place",
  `The members room, where ${COACHES} post and reply`,
  `Written meal plans are a ${MEAL_PLAN_PRICE} add-on`,
] as const;

const COMPARISON = [
  {
    row: "Your program",
    app: "Updates weekly off your daily check-ins",
    coaching: "Written privately for you, and rewritten off your results",
  },
  {
    row: "Nutrition",
    app: "Targets set for you, you run your own food",
    coaching: "Your food written for you, and rewritten as your results move",
  },
  {
    row: "Coach time",
    app: "Your check-ins are read each week",
    coaching: "Dedicated time on your file every week",
  },
  {
    row: "Calls",
    app: "Not included",
    coaching: "The live coaching calls",
  },
] as const;

const FAQS = [
  {
    q: "Which one should I be on?",
    a: "The community membership keeps your plan moving with your week. 2:1 puts two coaches on your goal: your nutrition written for you, dedicated time on your file, and the calls. If you want the plan to keep up, take the community. If you want to be coached to a number, take 2:1.",
  },
  {
    q: "Who writes my program?",
    a: `${COACHES}, on both. On 2:1 it is yours privately, and your nutrition is written for you too.`,
  },
  {
    q: "Why three months?",
    a: `Three months gets you the full arc: your program built, pushed, then rewritten off what actually moved. If you would rather go month to month, it is ${PRICE_LABEL} a month and you can cancel anytime.`,
  },
  {
    q: "What am I charged?",
    a: `2:1 Coaching is ${QUARTER_PRICE_LABEL} for three months, or ${PRICE_LABEL} a month. The Community is ${COMMUNITY_PRICE_LABEL} a month. Monthly plans cancel anytime.`,
  },
  {
    q: "What happens after the three months?",
    a: `It ends. Nothing renews on its own. If you want to carry on we will ask you first, and you can go month to month at ${PRICE_LABEL} or take another three months.`,
  },
  {
    q: "Do I need a gym?",
    a: "No. Your program is built from the equipment you have, the days you can train and where you are now.",
  },
  {
    q: "What happens after I join?",
    a: `Answer the intake, ${COACHES} build your program, and you start training on it.`,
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
      className={`inline-flex items-center justify-center rounded-full bg-[#ff5a14] font-semibold text-[#1a0a02] transition hover:brightness-110 ${
        size === "sm" ? "h-9 px-4 text-[13px]" : "h-12 px-6 text-[15px]"
      } ${className}`}
      style={{ boxShadow: "0 14px 36px -14px rgba(255,90,20,.85)" }}
    >
      {children}
    </button>
  );
}

/* ─── Inside-the-app vignettes ─────────────────────────────────────────────
 * Hand-built, static screens from OUR app: the home checklist, the tracker
 * mid-set, and the Fuel log. No images, no state, nothing borrowed from any
 * other coach's product. Every name on them is Jacob & Nuno or neutral.
 */


/** The screens this page shows: the rooms and tools members get. No coach DM. */
const TOUR_SHOTS = [
  { src: "/assets/app/02-hub.png", alt: "The member hub in FitFo", label: "Your hub" },
  { src: "/assets/app/07-community.png", alt: "The members room in FitFo", label: "The members room" },
  { src: "/assets/app/03-training-plan.png", alt: "Training plan week view", label: "Training plan" },
  { src: "/assets/app/04-finish-workout.png", alt: "Finish workout screen", label: "Log workouts" },
  { src: "/assets/app/08-nutrition.png", alt: "Nutrition and meal logging", label: "Nutrition" },
  { src: "/assets/app/06-check-in.png", alt: "Daily check-in", label: "Check-ins" },
] as const;

function TourShowcase() {
  const [idx, setIdx] = useState(0);
  /* Auto-advance runs only until the visitor drives it themselves (arrow,
     swipe, dot or key). After that the rotation is entirely theirs. */
  const [autoPlay, setAutoPlay] = useState(true);
  const touchX = useRef<number | null>(null);

  useEffect(() => {
    if (!autoPlay) return;
    const id = setInterval(() => setIdx((i) => (i + 1) % TOUR_SHOTS.length), 3400);
    return () => clearInterval(id);
  }, [autoPlay]);

  const step = useCallback((delta: number) => {
    setAutoPlay(false);
    setIdx((i) => (i + delta + TOUR_SHOTS.length) % TOUR_SHOTS.length);
  }, []);

  const jump = useCallback((i: number) => {
    setAutoPlay(false);
    setIdx(i);
  }, []);

  const arrowClass =
    "z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/60 text-[20px] leading-none text-[#f5f5f4] backdrop-blur transition hover:border-[#ff6a2c]/60 hover:text-[#ff8a4c] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ff6a2c]";

  return (
    <div
      className="flex flex-col items-center focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ff6a2c]/60 rounded-[40px]"
      role="group"
      aria-label="App screens"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          step(-1);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          step(1);
        }
      }}
    >
      <div className="relative flex w-full max-w-[420px] items-center justify-center">
        <button
          type="button"
          aria-label="Previous screen"
          onClick={() => step(-1)}
          className={`absolute left-0 top-1/2 -translate-y-1/2 ${arrowClass}`}
        >
          ‹
        </button>
        <div
          className="relative aspect-[1000/1978] w-[300px] overflow-hidden rounded-[36px] border border-white/[0.12] shadow-[0_40px_80px_-40px_rgba(255,90,20,.35)]"
          onTouchStart={(e) => {
            touchX.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            if (touchX.current === null) return;
            const dx = (e.changedTouches[0]?.clientX ?? touchX.current) - touchX.current;
            touchX.current = null;
            if (Math.abs(dx) > 40) step(dx < 0 ? 1 : -1);
          }}
        >
          {TOUR_SHOTS.map((shot, i) => (
            <Image
              key={shot.src}
              src={shot.src}
              alt={shot.alt}
              width={1000}
              height={1978}
              className={`absolute inset-0 h-full w-full transition-opacity duration-500 ${
                i === idx ? "opacity-100" : "opacity-0"
              }`}
            />
          ))}
        </div>
        <button
          type="button"
          aria-label="Next screen"
          onClick={() => step(1)}
          className={`absolute right-0 top-1/2 -translate-y-1/2 ${arrowClass}`}
        >
          ›
        </button>
      </div>
      <p className="mt-4 text-[11px] font-bold uppercase tracking-[0.14em] text-[#71717a]">
        {TOUR_SHOTS[idx].label}
      </p>
      <div className="mt-1 flex gap-0.5">
        {TOUR_SHOTS.map((shot, i) => (
          <button
            key={shot.src}
            type="button"
            aria-label={`Show ${shot.label}`}
            onClick={() => jump(i)}
            className="flex h-6 min-w-6 items-center justify-center px-1"
          >
            <span
              className={`h-1.5 rounded-full transition-all ${
                i === idx ? "w-5 bg-[#ff6a2c]" : "w-1.5 bg-white/20"
              }`}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

export function TourPage() {
  const router = useRouter();
  const joinNow = useCallback(() => router.push("/demo"), [router]);

  return (
    <div className="relative min-h-screen w-full bg-[#070608] text-[#f5f5f4]">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#070608]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1100px] items-center justify-between px-5 py-2.5 sm:px-8 sm:py-3.5">
          <Link href="/" className="flex items-center gap-2.5 no-underline">
            <Image
              src={SITE_LOGO_SRC}
              alt=""
              width={26}
              height={26}
              className="h-[26px] w-[26px] object-contain"
            />
            {/* One line at every width: smaller type below sm, never wrapped. */}
            <span className="whitespace-nowrap text-[13px] font-bold tracking-[-0.01em] sm:text-[15px]">
              <span className="text-[#ff6a2c]">{COACHES_NAME}</span>{" "}
              <span className="text-[#f5f5f4]">Coaching</span>
            </span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Hidden on phones; the sticky bottom bar already carries The Community. */}
            <a
              href="#app"
              className="hidden whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-semibold text-[#a1a1aa] no-underline transition hover:text-[#f5f5f4] sm:inline-block"
            >
              The Community {COMMUNITY_PRICE_LABEL}
            </a>
            <CtaButton onClick={joinNow} size="sm">
              <span className="hidden whitespace-nowrap sm:inline">{CTA_SHORT}</span>
              <span className="whitespace-nowrap sm:hidden">2:1 $250</span>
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
              <Eyebrow>{COACHES_NAME}</Eyebrow>
            </div>
            <h1
              className="mt-4 text-[clamp(2rem,4.6vw,3.4rem)] font-bold leading-[1.08] tracking-[-0.03em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Two coaches who{" "}
              <em className="not-italic text-[#ff6a2c]">get you to your goal</em>.
            </h1>
            <p className="mt-4 max-w-[520px] text-[15.5px] leading-relaxed text-[#a1a1aa]">
              {MOTTO} 2:1 Coaching with {COACHES}: your programming and your nutrition
              written for you privately, and rewritten around your results.
            </p>
            <div className="mt-7 flex flex-col items-start gap-2.5">
              <CtaButton onClick={joinNow}>{CTA_LABEL} →</CtaButton>
              <p className="max-w-[440px] text-[13px] leading-relaxed text-[#71717a]">
                {QUARTER_PRICE_LABEL} for three months, or {PRICE_LABEL} a month.
              </p>
              <a
                href="#app"
                className="text-[13px] font-semibold text-[#ff8a4c] underline-offset-4 hover:underline"
              >
                The Community · {COMMUNITY_PRICE_LABEL} a month →
              </a>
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
            {/* Both coaches carry the card: split photo, one badge, both handles. */}
            <div aria-hidden className="absolute inset-0 flex">
              {DUO_PHOTOS.map((p, i) => (
                <div
                  key={p.name}
                  className={`h-full w-1/2 bg-cover bg-center ${
                    i === 0 ? "border-r border-white/25" : ""
                  }`}
                  style={{
                    backgroundImage: `url(${p.photoUrl})`,
                    filter: "saturate(0.8) brightness(0.6)",
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={joinNow}
              className="absolute inset-0 z-[3]"
              aria-label={`Join ${COACHES_NAME}`}
            />

            <span className="pointer-events-none absolute left-4 top-4 z-[2] rounded-full border border-[#ff8a4c]/50 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
              {COACHES_NAME}
            </span>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-black/95 via-black/60 to-transparent p-5 pt-20">
              <p
                className="text-[22px] font-bold text-white"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {COACHES_NAME}
              </p>
              <p className="mt-1 text-[13px] font-semibold text-[#ff8a4c]">{IG_HANDLE}</p>
              <p className="text-[13px] font-semibold text-[#ff8a4c]">{NUNO_IG_HANDLE}</p>
              <p className="mt-1 text-[13px] text-[#d4d4d8]">
                2:1 Coaching · {QUARTER_PRICE_LABEL} {QUARTER_TERM_LABEL}
              </p>
            </div>
          </div>
        </div>
      </section>


      <section
        id="inside"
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
              Train, check in, hear from {COACHES}. Both memberships live here.
            </p>
          </Reveal>
          <div className="mt-10 flex justify-center">
            <TourShowcase />
          </div>
        </div>
      </section>


      {/* The anchor offer. 2:1 comes first, The Community is the other way in. */}
      <section
        id="coaching"
        className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8"
      >
        <div className="mx-auto max-w-[560px] text-center">
          <Reveal>
            <Eyebrow center>2:1 Coaching</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Three months with {COACHES_NAME}.
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#a1a1aa]">
              Everything in the community membership: your program, your targets, full
              tracking and the members room. Then your programming and your nutrition are
              both written for you privately by {COACHES}, and both are rewritten around
              your results and your progression, not just what you logged that week.
            </p>
          </Reveal>
          <Reveal delay={0.06}>
            <div className="mt-10 rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-left shadow-[0_40px_80px_-48px_rgba(0,0,0,.9)] sm:p-9">
              <div
                className="text-[clamp(2.4rem,6vw,3.2rem)] font-bold tracking-[-0.03em]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {QUARTER_PRICE_LABEL}
                <span className="text-[1.1rem] font-semibold tracking-normal text-[#a1a1aa]">
                  {" "}
                  {QUARTER_TERM_LABEL}
                </span>
              </div>
              <div className="mt-2 inline-flex rounded-full border border-[#ff6a2c]/40 bg-[#ff5a14]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                Save $125
              </div>
              <p className="mt-3 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                Three months gets you the full arc with {COACHES}: your program built,
                pushed, then rewritten off what actually moved. One payment, and everything
                below is included.
              </p>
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
              <div className="mt-5 border-t border-white/[0.08] pt-4">
                <p className="text-[13px] leading-relaxed text-[#a1a1aa]">
                  Rather not commit to three months? Go month to month at{" "}
                  <b className="text-[#f5f5f4]">
                    {PRICE_LABEL} a month
                  </b>
                  , cancel anytime.
                </p>
                <button
                  type="button"
                  onClick={joinNow}
                  className="mt-2 text-[13px] font-semibold text-[#ff8a4c] underline-offset-4 hover:underline"
                >
                  Start monthly at {PRICE_LABEL}
                  {PRICE_SUFFIX} →
                </button>
              </div>
            </div>
          </Reveal>
        </div>
      </section>


      <section id="app" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[560px] text-center">
          <Reveal>
            <Eyebrow center>The Community</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              A program that adjusts to your week.
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#a1a1aa]">
              {COMMUNITY_PRICE_LABEL} a month. You answer the same intake, {COACHES} build your
              program from it, and it updates every week off your daily check-ins. Your
              calorie and macro targets are set for you, training and food are tracked in
              one place, and the members room comes with it.
            </p>
          </Reveal>
          <Reveal delay={0.06}>
            <div className="mt-8 rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-left shadow-[0_40px_80px_-48px_rgba(0,0,0,.9)] sm:p-9">
              <div
                className="text-[clamp(2rem,5vw,2.6rem)] font-bold tracking-[-0.03em]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {COMMUNITY_PRICE_LABEL}
                <span className="text-[1.1rem] font-semibold tracking-normal text-[#a1a1aa]">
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
              <CtaButton onClick={joinNow} className="mt-7 w-full">
                Join The Community · {COMMUNITY_PRICE_LABEL}
                {PRICE_SUFFIX} →
              </CtaButton>
              <p className="mt-3 text-center text-[13px] text-[#71717a]">
                Cancel anytime.
              </p>
            </div>
          </Reveal>
        </div>
      </section>

      <section
        id="compare"
        className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8"
      >
        <div className="mx-auto max-w-[1100px]">
          <Reveal className="mx-auto max-w-[620px] text-center">
            <Eyebrow center>Side by side</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold leading-tight tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              One keeps up with your week. One gets you to your goal.
            </h2>
          </Reveal>
          {/* Phones get the same five rows stacked, so both columns are readable
              without sliding the table sideways. */}
          <Reveal delay={0.06} className="mt-10 sm:hidden">
            <div className="flex flex-col gap-3">
              {COMPARISON.map((r) => (
                <div
                  key={r.row}
                  className="rounded-2xl border border-white/[0.1] bg-[#100e11] p-4"
                >
                  <div className="text-[13px] font-bold text-[#f5f5f4]">{r.row}</div>
                  <div className="mt-3">
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#71717a]">
                      The Community {COMMUNITY_PRICE_LABEL}
                      {PRICE_SUFFIX}
                    </div>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                      {r.app}
                    </p>
                  </div>
                  <div className="mt-3 border-t border-white/[0.06] pt-3">
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                      2:1 · {QUARTER_PRICE_LABEL} {QUARTER_TERM_LABEL}
                    </div>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-[#d4d4d8]">
                      {r.coaching}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </Reveal>
          <Reveal delay={0.06} className="hidden sm:block">
            <div className="mt-10 overflow-x-auto rounded-[24px] border border-white/[0.1] bg-[#100e11]">
              <table className="w-full min-w-[560px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-white/[0.1]">
                    <th className="w-[22%] px-5 py-4 text-[11px] font-bold uppercase tracking-[0.14em] text-[#71717a]">
                      <span className="sr-only">Feature</span>
                    </th>
                    <th className="w-[39%] px-5 py-4 align-bottom">
                      <div className="text-[15px] font-bold text-[#f5f5f4]">The Community</div>
                      <div className="mt-1 text-[13px] font-semibold text-[#a1a1aa]">
                        {COMMUNITY_PRICE_LABEL}
                        {PRICE_SUFFIX}
                      </div>
                    </th>
                    <th className="w-[39%] px-5 py-4 align-bottom">
                      <div className="text-[15px] font-bold text-[#ff8a4c]">
                        2:1 Coaching
                      </div>
                      <div className="mt-1 text-[13px] font-semibold text-[#a1a1aa]">
                        {QUARTER_PRICE_LABEL} {QUARTER_TERM_LABEL}, or {PRICE_LABEL} a
                        month
                      </div>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARISON.map((r) => (
                    <tr
                      key={r.row}
                      className="border-b border-white/[0.06] last:border-b-0"
                    >
                      <th className="px-5 py-4 align-top text-[13px] font-bold text-[#f5f5f4]">
                        {r.row}
                      </th>
                      <td className="px-5 py-4 align-top text-[13.5px] leading-relaxed text-[#a1a1aa]">
                        {r.app}
                      </td>
                      <td className="px-5 py-4 align-top text-[13.5px] leading-relaxed text-[#d4d4d8]">
                        {r.coaching}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Reveal>
          <Reveal delay={0.08}>
            <p className="mx-auto mt-6 max-w-[560px] text-center text-[13.5px] leading-relaxed text-[#71717a]">
              Both memberships include the members room and full set by set, food and
              cardio tracking. The table is only what changes.
            </p>
          </Reveal>
        </div>
      </section>

      <section id="join" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[640px]">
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
            <span className="text-[#ff6a2c]">{COACHES_NAME}</span> Coaching
          </span>
          <small className="text-[12px] text-[#52525b]">© 2026 Vaayu Athletics Inc</small>
        </div>
      </footer>

      {/*
        Both ways in, on screen from the top of the page and never scrolled
        away. Whichever section you happen to be reading, The Community and the 2:1
        are one tap apart.
      */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#070608]/95 px-4 py-3 backdrop-blur-xl"
        style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto flex max-w-[760px] flex-col gap-2 sm:flex-row sm:items-center sm:justify-center lg:justify-between">
          <span className="hidden shrink-0 text-[13px] text-[#a1a1aa] lg:block">
            Two ways in.
          </span>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <button
              type="button"
              onClick={joinNow}
              className="inline-flex h-11 flex-1 items-center justify-center rounded-full border border-white/20 bg-white/[0.06] px-4 text-[13.5px] font-semibold text-[#f5f5f4] transition hover:bg-white/[0.12] sm:h-9 sm:flex-none sm:text-[13px]"
            >
              The Community · {COMMUNITY_PRICE_LABEL}
              {PRICE_SUFFIX}
            </button>
            <CtaButton onClick={joinNow} size="sm" className="h-11 flex-1 sm:h-9 sm:flex-none">
              {CTA_SHORT} / 3 mo
            </CtaButton>
          </div>
        </div>
      </div>
    </div>
  );
}
