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
 * The Jacob & Nuno landing (fitfo.app/tour). Dark athletic register, one orange
 * accent, VIP-led with The Community as the low-friction entry.
 *
 * Copy and section order come from a conversion panel (funnel, direct-response
 * copy, information architecture): lead with the promise, prove with the
 * coaches, show the rhythm, show the app, present the choice, disambiguate it,
 * then close. Every CTA sells the next step (the member intake), with price as
 * a supporting line rather than on the button.
 *
 * Features and prices are locked. The three-month plan does not auto-renew, so
 * that promise is stated plainly and never softened. The page makes zero
 * network calls; every button hands into /join.
 */

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

const COACHES_NAME = "Jacob & Nuno";
const COACHES = "Jacob and Nuno";
const IG_HANDLE = "@jacoboestreichercoaching";
const IG_URL = "https://instagram.com/jacoboestreichercoaching";
const NUNO_IG_HANDLE = "@nunoliftz";
const NUNO_IG_URL = "https://instagram.com/nunoliftz";

const DUO_PHOTOS = [
  { name: "Jacob", photoUrl: "/assets/team/jacob1.jpeg" },
  { name: "Nuno", photoUrl: "/assets/team/nuno1.jpeg" },
] as const;

/* ─── Offers ───────────────────────────────────────────────────────────────
 * The Community at $30/mo, and VIP Community at $125/mo or $250 for three
 * months. The struck $375 is three months of the $125 plan, a price actually
 * charged. Per-day figures: about $0.99 for Community, about $4/mo and about
 * $3 on the quarter for VIP.
 */

type OfferId = "community" | "coaching-monthly" | "coaching-3mo";

/** The Community. A full product on its own: adapts to you, targets set, room. */
const COMMUNITY_INCLUDES = [
  "A plan that adapts to your week, your daily check-ins, and your progress",
  "Or start from Jacob's or Nuno's own proven program",
  "Calorie and macro targets set for you",
  "Set by set training tracking: weight, reps, your last numbers",
  "Food and cardio logged in the same place",
  `The members room, where ${COACHES} post and reply`,
] as const;

/**
 * Not included; a disclosure. Rendered muted, with a plus, never a checkmark.
 * A one-time upgrade that covers the rest of the current month, not a recurring
 * charge, so the copy says so plainly.
 */
const COMMUNITY_ADDON_NOTE = `Add written meal plans for ${MEAL_PLAN_PRICE}, included for the rest of the month`;

/**
 * VIP Community. This list stands entirely on its own and is never written as
 * "the lower tier plus extras": the two memberships are two styles of coaching,
 * not two rungs of one ladder. Everything Community-level that VIP also gets is
 * restated here in VIP's own words rather than referenced as a cheaper plan.
 */
const COACHING_INCLUDES = [
  `Your training program built for you by ${COACHES}. Nothing off the shelf.`,
  `Your nutrition built for you by ${COACHES}, down to your calories and macros`,
  "Both coaches managing your plan and rewriting it as your results move",
  `Weekly live calls with both ${COACHES}`,
  "Every set and every meal tracked in the app, with both coaches in the members room",
] as const;

type Offer = {
  id: OfferId;
  name: string;
  cadence: string;
  price: string;
  /** Rendered small beside the price, e.g. "/mo" or " every 3 months". */
  suffix: string;
  /** Regular price, struck through. Only ever a price actually charged. */
  compareAt?: string;
  saveLabel?: string;
  dailyLabel: string;
  blurb: string;
  ctaLabel: string;
  thenLine: string;
};

const OFFERS: readonly Offer[] = [
  {
    id: "community",
    name: "The Community",
    cadence: "Billed monthly, cancel anytime",
    price: "$30",
    suffix: "/mo",
    dailyLabel: "$0.99",
    blurb:
      "Start today for under a dollar a day. A plan that moves with your week, your targets set for you, and both coaches posting in the members room.",
    ctaLabel: "Join The Community",
    thenLine: "$30 a month. Billed monthly, cancel anytime. About $0.99 a day.",
  },
  {
    id: "coaching-monthly",
    name: "VIP Community",
    cadence: "Billed monthly, cancel anytime",
    price: "$125",
    suffix: "/mo",
    dailyLabel: "$4",
    blurb: `Coaching built around you. ${COACHES} write your training and your nutrition themselves, revise both as your results move, and coach you live every week.`,
    ctaLabel: "Go VIP monthly",
    thenLine: "$125 a month. About $4 a day. Cancel anytime.",
  },
  {
    id: "coaching-3mo",
    name: "VIP Community, 3 months",
    cadence: "Billed every 3 months",
    price: "$250",
    suffix: " every 3 months",
    compareAt: "$375",
    saveLabel: "Save $125",
    dailyLabel: "$3",
    blurb:
      "The full arc, coached end to end. Three months for $250 (reg $375), about $3 a day. Your training and your nutrition authored by both coaches, then rebuilt around what your results actually do.",
    ctaLabel: "Start 3 months",
    thenLine: "$250 today, for three months. Nothing renews on its own.",
  },
] as const;

const COMMUNITY_OFFER = OFFERS[0];
const MONTHLY_OFFER = OFFERS[1];
const LED_OFFER = OFFERS[2];

/** Short label for the header and the always-on bar. */
const LED_BAR_LABEL = "$250 for 3 months";

/* ─── The week ─────────────────────────────────────────────────────────────
 * The ongoing rhythm: train, hit targets, and the plan keeps up. No promise
 * about how fast anything arrives.
 */
const WEEK = [
  {
    tag: "EVERY SESSION",
    title: "Train and log it",
    body: "Every set tracked: weight, reps, and your last numbers, so you always walk in knowing what to beat.",
  },
  {
    tag: "EVERY DAY",
    title: "Hit your targets",
    body: "Log your food and cardio in the same place. Your calorie and macro targets are already set for you.",
  },
  {
    tag: "EVERY WEEK",
    title: "The plan moves with you",
    body: `Stay on your check-ins and the plan keeps up with your real week. In VIP, ${COACHES} rebuild your training and nutrition around your results.`,
  },
] as const;

const RECORD_BULLETS = [
  "Your check-ins land in front of both coaches, not a faceless system.",
  "When your numbers move, your plan moves with them.",
  `In VIP, ${COACHES} build and update your training and your nutrition around what your week shows.`,
] as const;

const COMPARISON = [
  {
    row: "Who builds it",
    community: "The app builds it from your intake, or you start from Jacob's or Nuno's own program",
    coaching: `${COACHES} build it for you by hand`,
  },
  {
    row: "Your workouts",
    community: "Adapt to your week and your daily check-ins",
    coaching: "Rewritten by both coaches as your results move",
  },
  {
    row: "Your nutrition",
    community: "Calorie and macro targets set for you, you run your own food",
    coaching: "Built and managed for you by both coaches",
  },
  {
    row: "Live calls",
    community: "Not included",
    coaching: "Every week with both coaches",
  },
] as const;

const FAQS = [
  {
    q: "Which one should I be on?",
    a: "Want a plan that adapts to your week with both coaches in the members room? Start with The Community. Want Jacob and Nuno building your workouts and nutrition for you and coaching you live every week? Go VIP.",
  },
  {
    q: "Who builds my plan?",
    a: "In The Community, the app builds and adapts your programming around your check-ins, or you start from Jacob's or Nuno's own proven program. In VIP, Jacob and Nuno build your workouts and your nutrition for you and update both as your results move.",
  },
  {
    q: "What am I charged?",
    a: "The Community is $30 a month, billed monthly, cancel anytime. VIP is $125 a month, or $250 every three months (reg $375, save $125).",
  },
  {
    q: "What does that work out to per day?",
    a: "The Community is about $0.99 a day. VIP monthly is about $4 a day. VIP billed every three months comes to about $3 a day.",
  },
  {
    q: "Why three months?",
    a: "Real change takes more than a few weeks. Three months gives your plan time to move with your results, and you save $125 versus paying month to month.",
  },
  {
    q: "What happens after the three months?",
    a: "It ends. Nothing renews on its own. If you want to carry on we will ask you first, and you can go month to month at $125 or take another three.",
  },
  {
    q: "Do I need a gym?",
    a: "No. You can train at a gym or at home. Either way you log your sessions set by set and hit your targets in the app.",
  },
  {
    q: "What happens after I join?",
    a: "You answer a short intake so we know your goal, your schedule, and where you train. Then your plan and your targets are ready in the app.",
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
  variant = "solid",
}: {
  onClick: () => void;
  children: ReactNode;
  className?: string;
  size?: "sm" | "md";
  /**
   * "solid" is the primary orange fill; "outline" is the same pill with an
   * orange border on a transparent background, for the calm secondary path.
   */
  variant?: "solid" | "outline";
}) {
  const solid = variant === "solid";
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center justify-center rounded-full font-semibold transition ${
        solid
          ? "bg-[#ff5a14] text-[#1a0a02] hover:brightness-110"
          : "border border-[#ff5a14]/80 bg-transparent text-[#ff8a4c] hover:bg-[#ff5a14]/10"
      } ${size === "sm" ? "h-9 px-4 text-[13px]" : "h-12 px-6 text-[15px]"} ${className}`}
      style={solid ? { boxShadow: "0 14px 36px -14px rgba(255,90,20,.85)" } : undefined}
    >
      {children}
    </button>
  );
}

/** The screens this page shows: the rooms and tools members get. */
const TOUR_SHOTS = [
  { src: "/assets/app-shots/home.png", alt: "The daily checklist in the member app", label: "Your day" },
  { src: "/assets/app-shots/community.png", alt: "The members room", label: "The members room" },
  { src: "/assets/app-shots/workout.png", alt: "Set by set workout logging", label: "Log workouts" },
  { src: "/assets/app-shots/fuel.png", alt: "Nutrition targets and food log", label: "Nutrition" },
  { src: "/assets/app-shots/program.png", alt: "Your program, editable day by day", label: "Your program" },
  { src: "/assets/app-shots/checkin.png", alt: "The daily check-in", label: "Check-ins" },
] as const;

function TourShowcase() {
  const [idx, setIdx] = useState(0);
  /* Auto-advance runs only until the visitor drives it themselves (arrow,
     swipe, dot or key). After that the rotation is entirely theirs. Anyone
     who asked their device for reduced motion never gets autoplay at all. */
  const [autoPlay, setAutoPlay] = useState(
    () =>
      typeof window === "undefined" ||
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  // Hovering is reading posture: rotation waits, and resumes on leave.
  const [hovering, setHovering] = useState(false);
  const touchX = useRef<number | null>(null);

  useEffect(() => {
    if (!autoPlay || hovering) return;
    const id = setInterval(() => setIdx((i) => (i + 1) % TOUR_SHOTS.length), 3400);
    return () => clearInterval(id);
  }, [autoPlay, hovering]);

  const step = useCallback((delta: number) => {
    setAutoPlay(false);
    setIdx((i) => (i + delta + TOUR_SHOTS.length) % TOUR_SHOTS.length);
  }, []);

  const jump = useCallback((i: number) => {
    setAutoPlay(false);
    setIdx(i);
  }, []);

  /* Display class is supplied per placement: the side arrows exist at sm+
     only (where they hang outside the phone), the dot-row arrows below sm
     only, so no arrow ever overlays the screenshot at phone widths. */
  const arrowClass =
    "z-10 h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/60 text-[20px] leading-none text-[#f5f5f4] backdrop-blur transition hover:border-[#ff6a2c]/60 hover:text-[#ff8a4c] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#ff6a2c]";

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
      <div
        className="flex w-full max-w-[420px] items-center justify-center"
        onMouseEnter={() => setHovering(true)}
        onMouseLeave={() => setHovering(false)}
      >
        <div className="relative w-[300px]">
          <button
            type="button"
            aria-label="Previous screen"
            onClick={() => step(-1)}
            className={`absolute -left-[52px] top-1/2 hidden -translate-y-1/2 sm:flex ${arrowClass}`}
          >
            ‹
          </button>
          <div
            className="relative aspect-[1000/1978] w-full overflow-hidden rounded-[36px] border border-white/[0.12] shadow-[0_40px_80px_-40px_rgba(255,90,20,.35)]"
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
            className={`absolute -right-[52px] top-1/2 hidden -translate-y-1/2 sm:flex ${arrowClass}`}
          >
            ›
          </button>
        </div>
      </div>
      <p className="mt-4 text-[11px] font-bold uppercase tracking-[0.14em] text-[#71717a]">
        {TOUR_SHOTS[idx].label}
      </p>
      {/* Below sm the arrows live down here with the dots, in the gutter row,
          leaving the screenshot itself completely clear. */}
      <div className="mt-1 flex items-center gap-2">
        <button
          type="button"
          aria-label="Previous screen"
          onClick={() => step(-1)}
          className={`flex sm:hidden ${arrowClass}`}
        >
          ‹
        </button>
        <div className="flex gap-0.5">
          {TOUR_SHOTS.map((shot, i) => (
            <button
              key={shot.src}
              type="button"
              aria-label={`Show ${shot.label}`}
              onClick={() => jump(i)}
              className="flex h-8 min-w-8 items-center justify-center px-1"
            >
              <span
                className={`h-1.5 rounded-full transition-all ${
                  i === idx ? "w-5 bg-[#ff6a2c]" : "w-1.5 bg-white/20"
                }`}
              />
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Next screen"
          onClick={() => step(1)}
          className={`flex sm:hidden ${arrowClass}`}
        >
          ›
        </button>
      </div>
    </div>
  );
}

export function TourPage() {
  const router = useRouter();
  /* Each button carries its offer into the intake, so what was tapped is what
     the member sees themselves joining. */
  const join = useCallback(
    (offer: OfferId) => router.push(`/join?offer=${offer}`),
    [router],
  );
  const joinLed = useCallback(() => join(LED_OFFER.id), [join]);
  const joinCommunity = useCallback(() => join(COMMUNITY_OFFER.id), [join]);

  /* VIP has two cadences: month to month, and the discounted quarter. The
     quarter is the default because it is the offer the page leads with; the
     toggle inside the VIP card flips between them. */
  const [vipCadence, setVipCadence] = useState<"monthly" | "3mo">("3mo");
  const vip = vipCadence === "3mo" ? LED_OFFER : MONTHLY_OFFER;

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
            <span className="whitespace-nowrap text-[13px] font-bold tracking-[-0.01em] sm:text-[15px]">
              <span className="text-[#ff6a2c]">{COACHES_NAME}</span>{" "}
              <span className="text-[#f5f5f4]">Coaching</span>
            </span>
          </Link>
          <div className="flex items-center gap-3 sm:gap-4">
            {/* One quiet way to the prices, one loud way into the intake. */}
            <a
              href="#pricing"
              className="hidden whitespace-nowrap text-[13px] font-semibold text-[#a1a1aa] transition hover:text-[#f5f5f4] sm:inline-block"
            >
              See both memberships
            </a>
            <CtaButton onClick={joinLed} size="sm">
              <span className="whitespace-nowrap">Start my plan</span>
            </CtaButton>
          </div>
        </div>
      </header>

      {/* Hero: the promise, the mechanism in one line, and one CTA into the
          intake with price sitting underneath as reassurance. */}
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
            <Eyebrow>Coached by {COACHES_NAME}</Eyebrow>
            <h1
              className="mt-4 text-[clamp(2rem,4.6vw,3.4rem)] font-bold leading-[1.08] tracking-[-0.03em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Two coaches. Your plan.{" "}
              <em className="not-italic text-[#ff6a2c]">Every single week.</em>
            </h1>
            <p className="mt-4 max-w-[520px] text-[15.5px] leading-relaxed text-[#a1a1aa]">
              In VIP Community, {COACHES} build your workouts and your nutrition, update
              both as your results move, and put you on a live call with both of them
              every week.
            </p>
            <div className="mt-7 flex flex-col items-start gap-2.5">
              <CtaButton onClick={joinLed}>Start my plan →</CtaButton>
              <p className="max-w-[460px] text-[14px] leading-relaxed text-[#a1a1aa]">
                <b className="text-[#f5f5f4]">VIP Community: {LED_OFFER.price} for three months</b>{" "}
                (<span className="text-[#71717a] line-through">{LED_OFFER.compareAt}</span>,{" "}
                {LED_OFFER.saveLabel}), or {MONTHLY_OFFER.price} a month.
              </p>
              <p className="text-[14px] font-semibold text-[#ff8a4c]">
                That comes to about {LED_OFFER.dailyLabel} a day. Or start on The Community
                for under a dollar a day.
              </p>
            </div>
          </div>

          <div
            id="heroCard"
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
              onClick={joinLed}
              className="absolute inset-0 z-[3]"
              aria-label="Start my plan"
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
              <p className="mt-1 pr-24 text-[13px] text-[#d4d4d8]">
                VIP Community · {LED_BAR_LABEL}
              </p>
              {/* The whole card is the button; this pill is the visible handle. */}
              <span
                className="absolute bottom-5 right-4 inline-flex items-center rounded-full bg-[#ff5a14] px-3.5 py-1.5 text-[12px] font-bold text-[#1a0a02]"
                style={{ boxShadow: "0 10px 26px -10px rgba(255,90,20,.85)" }}
              >
                Start →
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* On record: proof the coaches personally read your week and move your
          plan. A real check-in going in, a real plan change coming out. */}
      <section className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto grid max-w-[1100px] gap-10 lg:grid-cols-2 lg:items-center">
          <Reveal>
            <Eyebrow>{COACHES_NAME}, on record</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.5rem,3.2vw,2.2rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              They actually see your week.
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
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#71717a]">
                  Weekly check-in
                </div>
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                  Reviewed by {COACHES_NAME}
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

      {/* What a week looks like: the ongoing rhythm, so a first-time reader can
          picture the loop and see the plan keep up. */}
      <section id="week" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal className="mx-auto max-w-[620px] text-center">
            <Eyebrow center>What a week looks like</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold leading-tight tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              You train. The plan keeps up. {COACHES_NAME} stay on it.
            </h2>
          </Reveal>
          <div className="mt-10 grid gap-3 sm:grid-cols-3">
            {WEEK.map((w, i) => (
              <Reveal key={w.tag} delay={0.05 * i}>
                <div className="h-full rounded-2xl border border-white/[0.1] bg-[#100e11] p-5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                    {w.tag}
                  </div>
                  <div className="mt-2 text-[15.5px] font-bold text-[#f5f5f4]">
                    {w.title}
                  </div>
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
              Your program, your targets, your set by set tracking, and the members room
              where {COACHES} post and reply. One place for all of it.
            </p>
          </Reveal>
          <div className="mt-10 flex justify-center">
            <TourShowcase />
          </div>
        </div>
      </section>

      {/*
        Two memberships at the decision point. VIP leads (it is the flagship
        offer) and carries its own cadence toggle so the monthly and the
        discounted quarter share one card; The Community is the calm entry.
      */}
      <section id="pricing" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[900px]">
          <Reveal className="mx-auto max-w-[620px] text-center">
            <Eyebrow center>Two ways in</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Two ways to be coached by {COACHES_NAME}.
            </h2>
          </Reveal>

          <div className="mt-10 grid items-start gap-4 lg:grid-cols-2">
            {/* VIP Community: the flagship, one card, monthly or the quarter. */}
            <Reveal>
              <div className="relative flex h-full flex-col rounded-[24px] border border-[#ff6a2c]/55 bg-[#140f10] p-7 text-left shadow-[0_40px_80px_-48px_rgba(255,90,20,.5)]">
                <span className="absolute -top-3 left-7 rounded-full bg-[#ff5a14] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#1a0a02]">
                  Coached to your goal
                </span>
                <div className="text-[15px] font-bold text-[#ff8a4c]">VIP Community</div>

                {/* Cadence toggle: one card, two prices. */}
                <div
                  className="mt-4 inline-flex self-start rounded-full border border-white/12 bg-white/[0.03] p-1"
                  role="radiogroup"
                  aria-label="VIP billing"
                >
                  {[
                    { key: "monthly" as const, label: "Monthly" },
                    { key: "3mo" as const, label: "3 months · save $125" },
                  ].map((opt) => {
                    const active = vipCadence === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setVipCadence(opt.key)}
                        className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                          active
                            ? "bg-[#ff5a14] text-[#1a0a02]"
                            : "text-[#a1a1aa] hover:text-[#f5f5f4]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 flex items-baseline gap-2">
                  {vip.compareAt ? (
                    <span className="text-[15px] font-semibold text-[#71717a] line-through">
                      {vip.compareAt}
                    </span>
                  ) : null}
                  <span
                    className="text-[clamp(2rem,5vw,2.6rem)] font-bold tracking-[-0.03em]"
                    style={{ fontFamily: DISPLAY_FONT }}
                  >
                    {vip.price}
                  </span>
                  <span className="text-[1rem] font-semibold text-[#a1a1aa]">
                    {vip.suffix}
                  </span>
                </div>
                <p className="mt-1 text-[13px] font-semibold text-[#ff8a4c]">
                  About {vip.dailyLabel} a day.
                </p>
                <p className="mt-4 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                  {vip.blurb}
                </p>
                <ul className="mt-5 space-y-3">
                  {COACHING_INCLUDES.map((item) => (
                    <li
                      key={item}
                      className="flex gap-3 text-[14px] leading-snug text-[#d4d4d8]"
                    >
                      <span className="mt-0.5 text-[#ff6a2c]">✓</span>
                      {item}
                    </li>
                  ))}
                </ul>
                <div className="mt-auto pt-7">
                  <CtaButton onClick={() => join(vip.id)} className="w-full">
                    {vip.ctaLabel} →
                  </CtaButton>
                  <p className="mt-3 text-center text-[13px] text-[#71717a]">
                    {vip.thenLine}
                  </p>
                </div>
              </div>
            </Reveal>

            {/* The Community: the accessible entry, calm and secondary. */}
            <Reveal delay={0.06}>
              <div className="flex h-full flex-col rounded-[24px] border border-white/12 bg-[#100e11] p-7 text-left">
                <div className="text-[15px] font-bold text-[#f5f5f4]">
                  {COMMUNITY_OFFER.name}
                </div>
                <div className="mt-3 flex items-baseline gap-1">
                  <span
                    className="text-[clamp(2rem,5vw,2.6rem)] font-bold tracking-[-0.03em]"
                    style={{ fontFamily: DISPLAY_FONT }}
                  >
                    {COMMUNITY_OFFER.price}
                  </span>
                  <span className="text-[1rem] font-semibold text-[#a1a1aa]">
                    {COMMUNITY_OFFER.suffix}
                  </span>
                </div>
                <p className="mt-1 text-[13px] font-semibold text-[#ff8a4c]">
                  About {COMMUNITY_OFFER.dailyLabel} a day.
                </p>
                <p className="mt-4 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                  {COMMUNITY_OFFER.blurb}
                </p>
                <ul className="mt-5 space-y-3">
                  {COMMUNITY_INCLUDES.map((item) => (
                    <li
                      key={item}
                      className="flex gap-3 text-[14px] leading-snug text-[#d4d4d8]"
                    >
                      <span className="mt-0.5 text-[#ff6a2c]">✓</span>
                      {item}
                    </li>
                  ))}
                  <li className="flex gap-3 text-[14px] leading-snug text-[#71717a]">
                    <span className="mt-0.5 text-[#71717a]">+</span>
                    {COMMUNITY_ADDON_NOTE}
                  </li>
                </ul>
                <div className="mt-auto pt-7">
                  <CtaButton onClick={joinCommunity} variant="outline" className="w-full">
                    {COMMUNITY_OFFER.ctaLabel} →
                  </CtaButton>
                  <p className="mt-3 text-center text-[13px] text-[#71717a]">
                    {COMMUNITY_OFFER.thenLine}
                  </p>
                </div>
              </div>
            </Reveal>
          </div>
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
                      {COMMUNITY_OFFER.name} {COMMUNITY_OFFER.price}
                      {COMMUNITY_OFFER.suffix}
                    </div>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                      {r.community}
                    </p>
                  </div>
                  <div className="mt-3 border-t border-white/[0.06] pt-3">
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                      VIP Community · {LED_BAR_LABEL}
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
                      <div className="text-[15px] font-bold text-[#f5f5f4]">
                        {COMMUNITY_OFFER.name}
                      </div>
                      <div className="mt-1 text-[13px] font-semibold text-[#a1a1aa]">
                        {COMMUNITY_OFFER.price}
                        {COMMUNITY_OFFER.suffix}
                      </div>
                    </th>
                    <th className="w-[39%] px-5 py-4 align-bottom">
                      <div className="text-[15px] font-bold text-[#ff8a4c]">
                        VIP Community
                      </div>
                      <div className="mt-1 text-[13px] font-semibold text-[#a1a1aa]">
                        {MONTHLY_OFFER.price}
                        {MONTHLY_OFFER.suffix}, or {LED_OFFER.price} for 3 months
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
                        {r.community}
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
              Two different ways to be coached. One gives you a plan that adapts to you
              on its own. The other puts {COACHES} on your training and your nutrition
              every week, with a live call to match.
            </p>
          </Reveal>
        </div>
      </section>

      {/* The decision is resolved; repeat the primary action right here so it
          does not have to travel back up the page. */}
      <section id="join" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[640px]">
          <div className="rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-center sm:p-10">
            <Eyebrow center>Ready when you are</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.5rem,3.5vw,2.1rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Let&apos;s get to work.
            </h2>
            <p className="mx-auto mt-3 max-w-[440px] text-[15px] leading-relaxed text-[#a1a1aa]">
              Answer a few quick questions about your goal, your schedule, and where you
              train. Then your plan and your targets are ready in the app.
            </p>
            <CtaButton onClick={joinLed} className="mt-7 w-full max-w-[360px]">
              Start my plan →
            </CtaButton>
            <button
              type="button"
              onClick={joinCommunity}
              className="mt-4 block w-full text-[13px] font-semibold text-[#ff8a4c] underline-offset-4 hover:underline"
            >
              Or start on The Community, {COMMUNITY_OFFER.price} a month
            </button>
          </div>
        </div>
      </section>

      <section id="faq" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[640px]">
          <Reveal className="text-center">
            <Eyebrow center>Questions</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.4rem,3vw,1.9rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Everything you need to know.
            </h2>
            <p className="mt-3 text-[14px] text-[#a1a1aa]">Short answers, no fine print.</p>
          </Reveal>
          <div className="mt-6 space-y-2">
            {FAQS.map((f) => (
              <details
                key={f.q}
                className="group rounded-2xl border border-white/[0.08] bg-white/[0.02] px-5 py-1 open:bg-white/[0.04]"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-4 text-left text-[15px] font-semibold text-[#f5f5f4] [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <span className="text-[#71717a] transition group-open:rotate-45">+</span>
                </summary>
                <p className="pb-4 text-[14px] leading-relaxed text-[#a1a1aa]">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* Its own band: darker ground and a real rule above it, so the footer
          reads as the end of the page. The deep bottom padding clears the bar.
          The coaches' handles live here, out of the hero's way. */}
      <footer className="mt-10 border-t border-white/[0.12] bg-[#08070a] px-5 pb-32 pt-12 sm:px-8">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center justify-between gap-4 sm:flex-row">
          <span className="text-[14px] font-bold">
            <span className="text-[#ff6a2c]">{COACHES_NAME}</span> Coaching
          </span>
          <div className="flex items-center gap-5">
            <a
              href={IG_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#ff8a4c] hover:underline"
            >
              <InstagramIcon size={15} />
              {IG_HANDLE}
            </a>
            <a
              href={NUNO_IG_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 text-[13px] font-semibold text-[#ff8a4c] hover:underline"
            >
              <InstagramIcon size={15} />
              {NUNO_IG_HANDLE}
            </a>
          </div>
          <small className="text-[12px] text-[#52525b]">© 2026 Vaayu Athletics Inc</small>
        </div>
      </footer>

      {/*
        Both ways in, on screen from the top of the page and never scrolled
        away. Whichever section you are reading, The Community and VIP Community
        are one tap apart.
      */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#070608]/95 px-4 py-3 backdrop-blur-xl"
        style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto flex max-w-[760px] flex-col gap-2 sm:flex-row sm:items-center sm:justify-center lg:justify-between">
          <span className="hidden shrink-0 text-[13px] text-[#a1a1aa] lg:block">
            Ready to start?
          </span>
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <button
              type="button"
              onClick={joinCommunity}
              className="inline-flex h-11 flex-1 flex-col items-center justify-center rounded-full border border-white/20 bg-white/[0.06] px-3 text-[12.5px] font-semibold leading-[15px] text-[#f5f5f4] transition hover:bg-white/[0.12] sm:h-9 sm:flex-none sm:flex-row sm:gap-1 sm:px-4 sm:text-[13px]"
            >
              <span className="whitespace-nowrap">{COMMUNITY_OFFER.name}</span>
              <span aria-hidden className="hidden sm:inline">
                ·
              </span>
              <span className="whitespace-nowrap text-[11.5px] text-[#a1a1aa] sm:text-[13px] sm:text-[#f5f5f4]">
                {COMMUNITY_OFFER.price}
                {COMMUNITY_OFFER.suffix}
              </span>
            </button>
            <CtaButton
              onClick={joinLed}
              size="sm"
              className="h-11 flex-1 flex-col px-3 leading-[15px] sm:h-9 sm:flex-none sm:flex-row sm:gap-1 sm:px-4"
            >
              <span className="whitespace-nowrap">Go VIP</span>
              <span aria-hidden className="hidden sm:inline">
                ·
              </span>
              <span className="whitespace-nowrap text-[11.5px] sm:text-[13px]">
                {LED_BAR_LABEL}
              </span>
            </CtaButton>
          </div>
        </div>
      </div>
    </div>
  );
}
