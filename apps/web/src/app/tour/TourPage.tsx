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
 * fixed values and two offers on the page: 2:1 coaching and The App.
 *
 * Deliberately a COPY rather than a shared component: the live storefront keeps
 * its real checkout, analytics and API calls untouched. This page makes zero
 * network calls and every button hands straight into setup.
 */

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

const COACHES_NAME = "Jacob & Nuno";
const COACHES = "Jacob and Nuno";
const FIRST_MARK = "Jacob";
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
/** Three months bought a month at a time, so the saving argues itself. */
const QUARTER_AT_MONTHLY = "$375";

/** The App. A complete membership with a narrower job, not a smaller one. */
const APP_PRICE_LABEL = "$30";

const CTA_LABEL = `Start 3 months ${QUARTER_PRICE_LABEL}`;
const CTA_SHORT = `2:1 · ${QUARTER_PRICE_LABEL}`;
const MONTHLY_LINE = `Or ${PRICE_LABEL}${PRICE_SUFFIX}, cancel anytime.`;
const TERM_LINE = `Three months at ${PRICE_LABEL}${PRICE_SUFFIX} is ${QUARTER_AT_MONTHLY}. That is one full block: build, push, then a rewrite off what actually moved.`;

const DUO_PHOTOS = [
  { name: "Jacob", photoUrl: "/assets/team/jacob1.jpeg" },
  { name: "Nuno", photoUrl: "/assets/team/nuno1.jpeg" },
] as const;

const HERO_PHOTO = DUO_PHOTOS[0].photoUrl;

const WEEK = [
  {
    day: "Day 1",
    title: "Start in minutes",
    body: `Answer the intake. ${COACHES} build the program you start on.`,
  },
  {
    day: "Train days",
    title: "Sessions that fit",
    body: "Built around the days you can train, the equipment you have and where you are now.",
  },
  {
    day: "Check-ins",
    title: "You log the week",
    body: `Weight, sessions, sleep, how the training felt. ${COACHES} read it.`,
  },
  {
    day: "Weekly",
    title: "The plan moves",
    body: `${COACHES} rewrite what comes next off what you actually did.`,
  },
] as const;

const DOCS = [
  {
    title: "Onboarding",
    body: `Goal, training days, equipment, and where you are now. ${COACHES} build from your answers.`,
  },
  {
    title: "Training",
    body: "Every set logged: weight, reps and effort, with last week’s numbers next to the next set.",
  },
  {
    title: "Check-ins",
    body: "Daily and short enough that you actually do them. That is what the next week is written from.",
  },
  {
    title: "Nutrition",
    body: `Calories and macros set for you. Log food and cardio against them in the same place. Written meal plans are a ${MEAL_PLAN_PRICE.replace("/mo", "")} add-on.`,
  },
  {
    title: "The members room",
    body: `${COACHES} post in there and reply as themselves. Both memberships get in.`,
  },
  {
    title: "The lectures",
    body: "Recorded sessions on training, eating and the questions people keep asking.",
  },
] as const;

const RECORD_BULLETS = [
  `${COACHES} read your intake and write the program you start on.`,
  "Post in the room and you get a coach, not a template. On 2:1 they are in your file every week whether you post or not.",
  "What you log is what next week gets written from.",
] as const;

/** 2:1 Coaching. Private is the word for it, every time. */
const PRICING_INCLUDES = [
  "Everything in The App",
  `Your programming written for you privately by ${COACHES}`,
  "Your nutrition written for you, and rewritten as your results move",
  "Dedicated time on your file every week",
  "The coaching calls",
] as const;

/** The App. Specific and numerous on purpose: this is a full product. */
const APP_INCLUDES = [
  `A program built from your intake by ${COACHES}`,
  "Rewritten every week off your daily check-ins",
  "Calorie and macro targets set for you",
  "Set by set training tracking: weight, reps and your last numbers",
  "Food and cardio logged in the same place",
  `The members room, where ${COACHES} post and reply`,
  "The lectures",
] as const;

const COMPARISON = [
  {
    row: "Your program",
    app: `Built by ${COACHES}, updated weekly from your daily check-ins`,
    coaching: `Built by ${COACHES}, yours privately, updated from your results and progression`,
  },
  {
    row: "Coach time",
    app: "Read every week, and your next week written from them",
    coaching: "Dedicated time on your file every week",
  },
  {
    row: "Nutrition",
    app: "Targets set for you, you track against them",
    coaching: "Written for you and rewritten as your results move",
  },
  {
    row: "Calls",
    app: "Lectures",
    coaching: "The coaching calls",
  },
  {
    row: "The room",
    app: "Full access",
    coaching: "Full access",
  },
] as const;

const FAQS = [
  {
    q: "Which one should I be on?",
    a: "The App keeps your plan moving with your week. 2:1 puts two coaches on your goal: your nutrition written for you, dedicated time on your file, and the calls. If you want the plan to keep up, take The App. If you want to be coached to a number, take 2:1.",
  },
  {
    q: "Who writes my program?",
    a: `${COACHES}, on both. On 2:1 it is yours privately, and your nutrition is written for you too.`,
  },
  {
    q: "Why three months?",
    a: `Three months at ${PRICE_LABEL}${PRICE_SUFFIX} is ${QUARTER_AT_MONTHLY}. That is one full block: build, push, then a rewrite off what actually moved, and the shortest run where your numbers change enough to be worth reading. ${QUARTER_PRICE_LABEL} is the cheaper way to do it.`,
  },
  {
    q: "What am I charged?",
    a: `${QUARTER_PRICE_LABEL} ${QUARTER_TERM_LABEL} for 2:1, or ${PRICE_LABEL} a month. The App is ${APP_PRICE_LABEL} a month. The monthly ones cancel anytime.`,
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

function PhoneCard({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="w-full max-w-[280px] rounded-[30px] border border-white/12 bg-[#151118] p-2 shadow-[0_30px_70px_-40px_rgba(0,0,0,.95)]">
        <div className="flex flex-col gap-3 overflow-hidden rounded-[24px] bg-[#0c0a0d] px-3.5 pb-4 pt-3">
          {/* Status strip, chrome only */}
          <div className="flex items-center justify-between px-1">
            <span className="text-[10px] font-bold text-[#d4d4d8]">9:41</span>
            <span className="h-[14px] w-[52px] rounded-full bg-black" />
            <span className="flex items-center gap-1">
              <span className="h-[7px] w-[12px] rounded-[2px] border border-[#71717a]" />
            </span>
          </div>
          {children}
        </div>
      </div>
      <span className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#71717a]">
        {caption}
      </span>
    </div>
  );
}

function VignetteRow({
  title,
  sub,
  done,
}: {
  title: string;
  sub: string;
  done?: boolean;
}) {
  return (
    <div
      className={`flex items-center gap-2.5 rounded-xl p-2.5 ${
        done ? "border border-emerald-400/40 bg-emerald-400/10" : "bg-white/[0.05]"
      }`}
    >
      <span
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-black ${
          done ? "bg-emerald-400/25 text-emerald-300" : "bg-[#ff5a14]/15 text-[#ff8a4c]"
        }`}
      >
        {done ? "✓" : "•"}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] font-bold text-[#f5f5f4]">{title}</span>
        <span
          className={`block text-[10px] font-medium leading-[13px] ${
            done ? "text-emerald-300" : "text-[#a1a1aa]"
          }`}
        >
          {sub}
        </span>
      </span>
    </div>
  );
}

function AppVignettes({ className = "" }: { className?: string }) {
  return (
    <div className={`grid gap-8 sm:grid-cols-3 sm:gap-5 ${className}`}>
      {/* 1 · Home: the daily checklist */}
      <PhoneCard caption="Your day">
        <div className="px-1">
          <p className="text-[15px] font-bold text-[#f5f5f4]">Good morning</p>
          <p className="text-[10px] font-medium text-[#a1a1aa]">
            Your coaches: Jacob &amp; Nuno
          </p>
        </div>
        <div className="flex flex-col gap-2 rounded-2xl border border-white/[0.07] bg-white/[0.03] p-2.5">
          <div className="flex items-baseline justify-between px-0.5">
            <span className="text-[11px] font-bold text-[#f5f5f4]">
              Today&apos;s checklist
            </span>
            <span className="text-[10px] font-bold text-[#71717a]">1 of 4 done</span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-white/[0.08]">
            <span className="block h-full w-1/4 rounded-full bg-[#ff5a14]" />
          </div>
          <VignetteRow done title="Workout" sub="Upper A · completed" />
          <VignetteRow title="Check-in" sub="Daily · 30 seconds" />
          <VignetteRow title="Nutrition" sub="1,180 / 2,600 cal logged" />
          <VignetteRow title="Cardio" sub="Zone 2 · 30 min target" />
        </div>
        <p className="px-1 text-[10px] font-medium text-[#71717a]">
          Your week: sessions placed on the days you actually have.
        </p>
      </PhoneCard>

      {/* 2 · The tracker, mid-set */}
      <PhoneCard caption="Training">
        <div className="px-1">
          <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
            Upper A · 12:38
          </p>
          <p className="text-[15px] font-bold text-[#f5f5f4]">Bench Press</p>
        </div>
        <div className="flex flex-col gap-2.5 rounded-2xl border border-white/[0.07] bg-white/[0.03] p-3">
          <span className="self-start rounded-full bg-[#ff5a14]/15 px-2 py-0.5 text-[9px] font-black uppercase tracking-wide text-[#ff8a4c]">
            Set 1 of 2
          </span>
          <div className="flex gap-2">
            <div className="flex-1 rounded-xl bg-white/[0.05] px-2.5 py-2">
              <p className="text-[8px] font-black uppercase tracking-[1px] text-[#71717a]">
                Weight
              </p>
              <p className="text-[22px] font-black text-[#f5f5f4]">155</p>
              <p className="text-[8px] font-bold text-[#71717a]">LAST 150</p>
            </div>
            <div className="flex-1 rounded-xl bg-white/[0.05] px-2.5 py-2">
              <p className="text-[8px] font-black uppercase tracking-[1px] text-[#71717a]">
                Reps
              </p>
              <p className="text-[22px] font-black text-[#f5f5f4]">8</p>
              <p className="text-[8px] font-bold text-[#71717a]">LAST 8</p>
            </div>
          </div>
          <div className="rounded-xl bg-[#ff5a14] py-2 text-center text-[12px] font-bold text-[#1a0a02]">
            ✓ Log set
          </div>
        </div>
        <p className="px-1 text-[10px] font-medium text-[#71717a]">
          Last week&apos;s numbers sit next to every set.
        </p>
      </PhoneCard>

      {/* 3 · Fuel: the food log */}
      <PhoneCard caption="Fuel">
        <div className="px-1">
          <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
            Nutrition
          </p>
          <p className="text-[15px] font-bold text-[#f5f5f4]">Today</p>
        </div>
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/[0.07] bg-white/[0.03] p-3">
          <div className="relative flex h-[86px] w-[86px] items-center justify-center">
            <svg viewBox="0 0 86 86" className="absolute inset-0 h-full w-full -rotate-90">
              <circle cx="43" cy="43" r="37" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="8" />
              <circle
                cx="43"
                cy="43"
                r="37"
                fill="none"
                stroke="#ff5a14"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray="232.5"
                strokeDashoffset="127.9"
              />
            </svg>
            <span className="text-center">
              <span className="block text-[17px] font-black leading-5 text-[#f5f5f4]">1,420</span>
              <span className="block text-[8px] font-medium text-[#71717a]">cal left</span>
            </span>
          </div>
          <div className="flex gap-3">
            {[
              ["P", "96/190g"],
              ["C", "112/280g"],
              ["F", "38/72g"],
            ].map(([k, v]) => (
              <span key={k} className="text-[9px] font-bold text-[#a1a1aa]">
                <span className="text-[#ff8a4c]">{k}</span> {v}
              </span>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-xl bg-white/[0.05] p-2.5">
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-bold text-[#f5f5f4]">
              Greek yogurt &amp; berries
            </span>
            <span className="block text-[9px] font-medium text-[#a1a1aa]">
              310 cal · 32p · 8:05 AM
            </span>
          </span>
          <span className="text-[10px] font-bold text-emerald-300">Logged</span>
        </div>
        <p className="px-1 text-[10px] font-medium text-[#71717a]">
          Targets set for you. Log food and cardio against them.
        </p>
      </PhoneCard>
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
            {/* Hidden on phones; the sticky bottom bar already carries The App. */}
            <a
              href="#app"
              className="hidden whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-semibold text-[#a1a1aa] no-underline transition hover:text-[#f5f5f4] sm:inline-block"
            >
              The App {APP_PRICE_LABEL}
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
                {TERM_LINE} {MONTHLY_LINE}{" "}
                <a
                  href="#app"
                  className="font-semibold text-[#ff8a4c] underline-offset-4 hover:underline"
                >
                  Or take The App at {APP_PRICE_LABEL}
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
              aria-label={`Join ${COACHES_NAME}`}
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
                {COACHES_NAME}
              </p>
              <p className="mt-1 text-[13px] font-semibold text-[#ff8a4c]">{IG_HANDLE}</p>
              <p className="mt-1 text-[13px] text-[#d4d4d8]">
                2:1 Coaching · {QUARTER_PRICE_LABEL} {QUARTER_TERM_LABEL}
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
              You train. {COACHES} keep the plan up to date.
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
          <AppVignettes className="mt-10" />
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
              What you get for {APP_PRICE_LABEL}.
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
            <p className="text-[13px] text-[#71717a]">{MONTHLY_LINE}</p>
          </div>
        </div>
      </section>

      <section className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto grid max-w-[1100px] gap-10 lg:grid-cols-2 lg:items-center">
          <Reveal>
            <Eyebrow>{COACHES_NAME}, on record</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.5rem,3.2vw,2.2rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              {COACHES} actually see your week.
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
              <div className="mb-3 rounded-2xl rounded-bl-md bg-white/[0.06] px-4 py-3 text-[13.5px] leading-relaxed text-[#d4d4d8]">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#71717a]">
                  Member
                </div>
                Rough week. Only got 2 sessions in and ate out a lot.
              </div>
              <div className="mb-3 rounded-2xl rounded-br-md bg-[#ff5a14]/15 px-4 py-3 text-[13.5px] leading-relaxed text-[#f5f5f4]">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                  {COACHES_NAME}
                </div>
                That&apos;s a normal week, not a failed one. I moved Thursday&apos;s session
                and pulled Friday volume down. Get Monday in and you&apos;re back on pace.
              </div>
              <div className="rounded-2xl rounded-bl-md bg-white/[0.06] px-4 py-3 text-[13.5px] leading-relaxed text-[#d4d4d8]">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#71717a]">
                  Member
                </div>
                Done. Monday&apos;s booked.
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* The anchor offer. 2:1 comes first, The App is the other way in. */}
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
              Everything in The App, and then your programming and your nutrition are both
              written for you privately by {COACHES}. They are rewritten around your
              results and your progression, not just what you logged that week.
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
                Three months at {PRICE_LABEL}
                {PRICE_SUFFIX} is {QUARTER_AT_MONTHLY}. That is one full block: build, push,
                then a rewrite off what actually moved, and the shortest run where your
                numbers change enough to be worth reading.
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
                  <b className="text-[#f5f5f4]">
                    {PRICE_LABEL}
                    {PRICE_SUFFIX}
                  </b>{" "}
                  month to month. Cancel anytime, at {QUARTER_AT_MONTHLY} for the same
                  three months.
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
            <Eyebrow center>The App</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              A program that adjusts to your week.
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#a1a1aa]">
              {APP_PRICE_LABEL} a month. You answer the same intake, {COACHES} build your
              program from it, and it updates every week off your daily check-ins. Your
              calorie and macro targets are set for you, training and food are tracked in
              one place, and the members room and the lectures come with it.
            </p>
          </Reveal>
          <Reveal delay={0.06}>
            <div className="mt-8 rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-left shadow-[0_40px_80px_-48px_rgba(0,0,0,.9)] sm:p-9">
              <div
                className="text-[clamp(2rem,5vw,2.6rem)] font-bold tracking-[-0.03em]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {APP_PRICE_LABEL}
                <span className="text-[1.1rem] font-semibold tracking-normal text-[#a1a1aa]">
                  {PRICE_SUFFIX}
                </span>
              </div>
              <ul className="mt-6 space-y-3">
                {APP_INCLUDES.map((item) => (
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
                Get The App · {APP_PRICE_LABEL}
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
                      The App {APP_PRICE_LABEL}
                      {PRICE_SUFFIX}
                    </div>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                      {r.app}
                    </p>
                  </div>
                  <div className="mt-3 border-t border-white/[0.06] pt-3">
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                      2:1 {PRICE_LABEL}
                      {PRICE_SUFFIX} or {QUARTER_PRICE_LABEL}/3mo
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
                      <div className="text-[15px] font-bold text-[#f5f5f4]">The App</div>
                      <div className="mt-1 text-[13px] font-semibold text-[#a1a1aa]">
                        {APP_PRICE_LABEL}
                        {PRICE_SUFFIX}
                      </div>
                    </th>
                    <th className="w-[39%] px-5 py-4 align-bottom">
                      <div className="text-[15px] font-bold text-[#ff8a4c]">
                        2:1 Coaching
                      </div>
                      <div className="mt-1 text-[13px] font-semibold text-[#a1a1aa]">
                        {PRICE_LABEL}
                        {PRICE_SUFFIX} or {QUARTER_PRICE_LABEL}/3mo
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
              Train with {COACHES}.
            </h2>
            <p className="mx-auto mt-3 max-w-[440px] text-[15px] leading-relaxed text-[#a1a1aa]">
              Answer the intake, get your program, start this week. 2:1 Coaching is{" "}
              {QUARTER_PRICE_LABEL} {QUARTER_TERM_LABEL}, and The App is {APP_PRICE_LABEL}
              {PRICE_SUFFIX}.
            </p>
            <CtaButton onClick={joinNow} className="mt-7 w-full max-w-[360px]">
              {CTA_LABEL} →
            </CtaButton>
            <p className="mt-3 text-[13px] text-[#71717a]">{MONTHLY_LINE}</p>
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
            <span className="text-[#ff6a2c]">{COACHES_NAME}</span> Coaching
          </span>
          <small className="text-[12px] text-[#52525b]">© 2026 Vaayu Athletics Inc</small>
        </div>
      </footer>

      {/*
        Both ways in, on screen from the top of the page and never scrolled
        away. Whichever section you happen to be reading, The App and the 2:1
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
              The App · {APP_PRICE_LABEL}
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
