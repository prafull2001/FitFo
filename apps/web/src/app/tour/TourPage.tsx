"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { SITE_LOGO_SRC } from "@/lib/siteUrls";

/**
 * Demo-mode copy of the JN Coaching page (/coaching/jacob-and-nuno), with the
 * $30 community tier added alongside the 1:1 offer and a stage-prop checkout
 * that hands off into the /demo quiz.
 *
 * Deliberately a COPY, not a shared component: the live coaching page must
 * keep its real checkout, analytics and API calls untouched. Everything here
 * is static, nothing is charged, and no analytics fire.
 */

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

const COACHES = [
  {
    name: "Jacob",
    handle: "@jacoboestreichercoaching",
    src: "/assets/team/jacob1.jpeg",
    alt: "Jacob, competitive physique coach",
    objectPosition: "center 12%",
  },
  {
    name: "Nuno",
    handle: "@nunoliftz",
    src: "/assets/team/nuno1.jpeg",
    alt: "Nuno, hypertrophy and physique coach",
    objectPosition: "center 20%",
  },
] as const;

const WEEK = [
  {
    day: "Day 1",
    title: "Start in minutes",
    body: "Join, take the quiz, and your plan is waiting. Pick Jacob's or Nuno's program and you train the same day.",
  },
  {
    day: "Train days",
    title: "Sessions that fit your week",
    body: "Your plan matches the days you can actually train. Tap a day you are away and next week bends instead of falling apart.",
  },
  {
    day: "Check-ins",
    title: "Thirty seconds, every day",
    body: "Weight, sleep, soreness, stress, hunger. Short enough that you actually do it, deep enough to coach from.",
  },
  {
    day: "Overnight",
    title: "The plan updates itself",
    body: "Calories and training get reviewed against what you actually logged, and every change tells you which of your numbers caused it.",
  },
] as const;

const DOCS = [
  {
    title: "Onboarding",
    body: "Tell us your schedule, equipment, and goal. Take Jacob's or Nuno's program and it lands instantly, or have a custom one built for you.",
  },
  {
    title: "Training",
    body: "A real set-by-set tracker. Weight, reps and effort on every set, with rest timers and last week's numbers in front of you.",
  },
  {
    title: "Check-ins",
    body: "Quick daily updates on sleep, energy, stress and soreness. High stress routes you to recovery, never to a calorie cut.",
  },
  {
    title: "Nutrition",
    body: "A meal plan for every slot with one-tap swaps, editable ingredients, and room for your own food when life happens.",
  },
  {
    title: "The Room",
    body: "Wins, the main chat, and form checks. Post the lift, get the fix. Jacob and Nuno post and reply as themselves.",
  },
  {
    title: "Your program, your call",
    body: "Edit any workout, build a program from scratch, or add your own cardio on a day with nothing scheduled.",
  },
] as const;

const COMMUNITY_PERKS = [
  "A program that adapts to your check-ins every night",
  "Full set-by-set tracking with rest timers and progression",
  "Meal plan with one-tap swaps and your own calorie targets",
  "Wins, community and form-check chats with the coaches",
  "Monthly challenges and giveaways",
] as const;

const ONE_ON_ONE_PERKS = [
  "A plan built from your intake, approved by Jacob & Nuno",
  "Weekly reviews of training and nutrition against your logs",
  "Direct coaching support when you need it",
  "Form feedback and plan adjustments",
  "Everything in the community tier",
] as const;

const CLIENT_WINS = [
  {
    name: "Marcus D.",
    metric: "−11 lb · 14 weeks",
    quote:
      "First time a plan actually moved with my travel weeks. Jacob caught the plateau before I did.",
  },
  {
    name: "Sam R.",
    metric: "+18 lb squat · 10 weeks",
    quote: "I used to restart every Monday. Now I check in, they adjust, and I just train.",
  },
  {
    name: "Elena K.",
    metric: "Stage prep · 16 weeks",
    quote:
      "Nuno's form notes on my hip hinge alone were worth it. Felt coached, not left in an app.",
  },
  {
    name: "Chris P.",
    metric: "−9.2 lb · kept strength",
    quote:
      "Cut without losing my bench. Weekly reviews against what I logged, not what I wished I ate.",
  },
  {
    name: "Jordan M.",
    metric: "4 sessions / week locked",
    quote: "Schedule blew up twice. They bent the week instead of letting me fall off. That stuck.",
  },
  {
    name: "Priya S.",
    metric: "First consistent cut",
    quote:
      "The room keeps me honest. Seeing other people's check-ins made me stop training alone.",
  },
] as const;

const FAQS = [
  {
    q: "What is the difference between the two?",
    a: "The community is our system, automated: the quiz builds your plan, your check-ins adjust it overnight, and the room keeps you accountable. 1:1 adds Jacob and Nuno personally reading your week and approving every change.",
  },
  {
    q: "How fast do I get my program?",
    a: "Take Jacob's or Nuno's program and it is in the app the second you finish the quiz. Ask for a custom build and your coaches put it together, usually inside an hour.",
  },
  {
    q: "Do I need a gym or experience?",
    a: "No. Your plan is built from your equipment, schedule, and level. Day one starts with a session you can actually do.",
  },
  {
    q: "What if my week falls apart?",
    a: "Tap the days you cannot train. The plan reshapes around them, and if the days you have left are all back-to-back it drops you to a split that actually recovers instead of cramming five sessions in.",
  },
  {
    q: "Can I change the program myself?",
    a: "Yes. Edit any session, swap exercises, build your own program from scratch, or add your own cardio on a day with nothing scheduled.",
  },
] as const;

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

function useInView<T extends HTMLElement = HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setInView(true);
            obs.disconnect();
          }
        });
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.08 },
    );
    obs.observe(node);
    return () => obs.disconnect();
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
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [stickyVisible, setStickyVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setStickyVisible(window.scrollY > 420);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const openCheckout = useCallback(() => setCheckoutOpen(true), []);
  const closeCheckout = useCallback(() => setCheckoutOpen(false), []);

  useEffect(() => {
    if (!checkoutOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCheckoutOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [checkoutOpen]);

  return (
    <div className="relative min-h-screen w-full bg-[#070608] text-[#f5f5f4]">
      {/* NAV */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#070608]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1100px] items-center justify-between px-5 py-3.5 sm:px-8">
          <span className="flex items-center gap-2.5">
            <Image
              src={SITE_LOGO_SRC}
              alt=""
              width={26}
              height={26}
              className="h-[26px] w-[26px] object-contain"
            />
            <span className="text-[15px] font-bold tracking-[-0.01em]">
              <span className="text-[#ff6a2c]">JN</span> <span className="text-[#f5f5f4]">Coaching</span>
            </span>
          </span>
          <CtaButton onClick={openCheckout} size="sm">
            Join · $30/mo
          </CtaButton>
        </div>
      </header>

      {/* HERO */}
      <section className="relative overflow-hidden">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 70% 50% at 20% 0%, rgba(255,90,20,.22), transparent 60%), radial-gradient(ellipse 50% 40% at 90% 20%, rgba(255,120,40,.1), transparent 55%)",
          }}
        />
        <div className="relative mx-auto max-w-[1100px] px-5 pb-16 pt-10 sm:px-8 lg:pt-16">
          <div className="max-w-[640px]">
            <Eyebrow>Coached by Jacob &amp; Nuno, not by an app</Eyebrow>
            <h1
              className="mt-4 text-[clamp(2rem,4.6vw,3.4rem)] font-bold leading-[1.08] tracking-[-0.03em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Two coaches on your plan every week,{" "}
              <em className="not-italic text-[#ff6a2c]">from $30</em> a month.
            </h1>
            <p className="mt-4 max-w-[520px] text-[15.5px] leading-relaxed text-[#a1a1aa]">
              Real coaching, a training room chasing the same thing, and a plan that adjusts to
              what you actually did. Not another PDF you follow alone.
            </p>
            <div className="mt-7 flex flex-col items-start gap-2.5">
              <CtaButton onClick={openCheckout}>Join the community · $30/mo →</CtaButton>
              <p className="text-[13px] text-[#71717a]">
                Cancel anytime. 1:1 coaching is $100/mo when you want us on every rep.
              </p>
            </div>
            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
              {COACHES.map((c) => (
                <a
                  key={c.name}
                  href={`https://instagram.com/${c.handle.replace(/^@/, "")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2.5 no-underline"
                >
                  <span className="relative h-12 w-12 overflow-hidden rounded-full border border-white/20">
                    <Image
                      src={c.src}
                      alt={c.alt}
                      fill
                      className="object-cover"
                      style={{ objectPosition: c.objectPosition }}
                      sizes="48px"
                    />
                  </span>
                  <span className="leading-tight">
                    <span className="block text-[14px] font-bold text-[#f5f5f4]">{c.name}</span>
                    <span className="block text-[12px] text-[#71717a]">{c.handle}</span>
                  </span>
                </a>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* WEEK */}
      <section id="week" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal>
            <Eyebrow>What a week looks like</Eyebrow>
            <h2
              className="mt-3 max-w-[640px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold leading-tight tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              You train. The plan keeps up. Your coaches stay on it.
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
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#a1a1aa]">{w.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* APP — live demo instead of a static showcase */}
      <section id="app" className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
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
              Train, check in, talk to real people, watch the proof stack up, and hear from your
              coaches. Open the live demo and tap through it yourself.
            </p>
            <Link
              href="/demo"
              className="mt-7 inline-flex h-12 items-center justify-center rounded-full border border-white/12 px-6 text-[15px] font-semibold text-[#f5f5f4] no-underline transition hover:border-[#ff6a2c]/60"
            >
              Open the live demo →
            </Link>
          </Reveal>
        </div>
      </section>

      {/* HOW / DOCS */}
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
            <p className="mt-3 max-w-[480px] text-[15px] text-[#a1a1aa]">
              No mystery mechanics. This is exactly what happens after you join.
            </p>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {DOCS.map((d, i) => (
              <Reveal key={d.title} delay={i * 0.04}>
                <div className="h-full rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                  <h3 className="text-[16px] font-bold text-[#f5f5f4]">{d.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#a1a1aa]">{d.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
          <div className="mt-12 flex flex-col items-center gap-2">
            <CtaButton onClick={openCheckout}>Join the community · $30/mo →</CtaButton>
            <p className="text-[13px] text-[#71717a]">Cancel anytime.</p>
          </div>
        </div>
      </section>

      {/* COACH LOOP */}
      <section className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto grid max-w-[1100px] gap-10 lg:grid-cols-2 lg:items-center">
          <Reveal>
            <Eyebrow>A real coach, on record</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.5rem,3.2vw,2.2rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Your coaches actually see your week.
            </h2>
            <ul className="mt-6 space-y-4">
              {[
                [
                  "Your check-ins drive the plan.",
                  " Every change cites your own numbers, so you always know why the week looks different.",
                ],
                [
                  "The room answers fast.",
                  " Rough week, plateau, schedule blew up. Post it and people who train the same way answer.",
                ],
                [
                  "Form checks get coached.",
                  " Drop a video in the form channel and Jacob or Nuno tell you exactly what to fix.",
                ],
              ].map(([bold, rest]) => (
                <li key={bold} className="flex gap-3 text-[14.5px] leading-relaxed text-[#d4d4d8]">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#ff5a14] text-[11px] font-black text-[#0a0604]">
                    ✓
                  </span>
                  <span>
                    <b className="text-[#f5f5f4]">{bold}</b>
                    {rest}
                  </span>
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
                  Coach JN
                </div>
                That&apos;s a normal week, not a failed one. We moved Thursday&apos;s session and
                pulled Friday volume down. Get Monday in and you&apos;re back on pace.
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

      {/* CLIENT WINS */}
      <section id="wins" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal>
            <Eyebrow>Client wins</Eyebrow>
            <h2
              className="mt-3 max-w-[560px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              People who stopped training alone.
            </h2>
            <p className="mt-3 max-w-[520px] text-[15px] text-[#a1a1aa]">
              What members say after a few weeks with Jacob &amp; Nuno on their plan.
            </p>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CLIENT_WINS.map((win, i) => (
              <Reveal key={win.name} delay={i * 0.04}>
                <article className="flex h-full flex-col rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                  <span className="inline-flex w-fit rounded-full border border-[#ff6a2c]/35 bg-[#ff5a14]/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                    {win.metric}
                  </span>
                  <p className="mt-4 flex-1 text-[15px] leading-relaxed text-[#d4d4d8]">
                    “{win.quote}”
                  </p>
                  <p className="mt-5 text-[13px] font-semibold text-[#f5f5f4]">{win.name}</p>
                </article>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* PRICING — both ways in */}
      <section id="pricing" className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal className="mx-auto max-w-[560px] text-center">
            <Eyebrow center>Two ways in</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Pick your level of us.
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#a1a1aa]">
              Same coaches, same standards, same app. The difference is how much of us is in your
              week.
            </p>
          </Reveal>

          <div className="mx-auto mt-10 grid max-w-[860px] gap-5 lg:grid-cols-2">
            {/* Community $30 */}
            <Reveal>
              <div className="relative flex h-full flex-col rounded-[28px] border border-[#ff6a2c]/45 bg-[#100e11] p-7 shadow-[0_40px_80px_-48px_rgba(0,0,0,.9)] sm:p-8">
                <span className="absolute -top-3 left-7 rounded-full bg-[#ff5a14] px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.14em] text-[#0a0604]">
                  New
                </span>
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                  The community
                </div>
                <div
                  className="mt-2 text-[clamp(2.2rem,5vw,2.9rem)] font-bold tracking-[-0.03em]"
                  style={{ fontFamily: DISPLAY_FONT }}
                >
                  $30<span className="text-[1.05rem] font-semibold text-[#a1a1aa]">/mo</span>
                </div>
                <p className="mt-3 text-[14px] leading-relaxed text-[#a1a1aa]">
                  Our system, automated. The quiz builds your plan, your check-ins tune it
                  overnight, and the room keeps you showing up.
                </p>
                <ul className="mt-6 flex-1 space-y-3">
                  {COMMUNITY_PERKS.map((item) => (
                    <li key={item} className="flex gap-3 text-[14px] leading-snug text-[#d4d4d8]">
                      <span className="mt-0.5 text-[#ff6a2c]">✓</span>
                      {item}
                    </li>
                  ))}
                </ul>
                <CtaButton onClick={openCheckout} className="mt-7 w-full">
                  Join now · $30/mo →
                </CtaButton>
                <p className="mt-3 text-center text-[13px] text-[#71717a]">Cancel anytime.</p>
              </div>
            </Reveal>

            {/* 1:1 $100 */}
            <Reveal delay={0.06}>
              <div className="flex h-full flex-col rounded-[28px] border border-white/12 bg-[#100e11] p-7 shadow-[0_40px_80px_-48px_rgba(0,0,0,.9)] sm:p-8">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#71717a]">
                  The flagship
                </div>
                <div
                  className="mt-2 text-[clamp(2.2rem,5vw,2.9rem)] font-bold tracking-[-0.03em]"
                  style={{ fontFamily: DISPLAY_FONT }}
                >
                  $100<span className="text-[1.05rem] font-semibold text-[#a1a1aa]">/mo</span>
                </div>
                <p className="mt-3 text-[14px] leading-relaxed text-[#a1a1aa]">
                  1:1 coaching. Jacob and Nuno personally read your week, approve every change, and
                  answer you directly. Limited spots.
                </p>
                <ul className="mt-6 flex-1 space-y-3">
                  {ONE_ON_ONE_PERKS.map((item) => (
                    <li key={item} className="flex gap-3 text-[14px] leading-snug text-[#d4d4d8]">
                      <span className="mt-0.5 text-[#ff6a2c]">✓</span>
                      {item}
                    </li>
                  ))}
                </ul>
                <Link
                  href="/coaching/jacob-and-nuno"
                  className="mt-7 inline-flex h-12 w-full items-center justify-center rounded-full border border-white/12 text-[15px] font-semibold text-[#f5f5f4] no-underline transition hover:border-[#ff6a2c]/60"
                >
                  See 1:1 coaching →
                </Link>
                <p className="mt-3 text-center text-[13px] text-[#71717a]">
                  First charge $100 today, then $100/mo.
                </p>
              </div>
            </Reveal>
          </div>

          <Reveal delay={0.1}>
            <p className="mx-auto mt-8 max-w-[520px] rounded-xl border border-white/[0.08] bg-white/[0.03] p-4 text-center text-[13px] leading-relaxed text-[#a1a1aa]">
              <b className="text-[#e7e5e4]">The 3-session promise:</b> do 3 sessions in your first
              14 days on either tier, and if you don&apos;t feel the difference, your coaches
              personally rebuild your plan.
            </p>
          </Reveal>
        </div>
      </section>

      {/* JOIN + FAQ */}
      <section id="join" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[640px]">
          <div className="rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-center sm:p-10">
            <Eyebrow center>Start today</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.5rem,3.5vw,2.1rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Join, take the quiz, train today.
            </h2>
            <p className="mx-auto mt-3 max-w-[420px] text-[15px] leading-relaxed text-[#a1a1aa]">
              Drop your details and you are straight into the setup quiz. Take Jacob&apos;s or
              Nuno&apos;s program and your first session is waiting immediately.
            </p>
            <CtaButton onClick={openCheckout} className="mt-7 w-full max-w-[360px]">
              Join now · $30/mo →
            </CtaButton>
            <p className="mt-4 text-[12px] leading-relaxed text-[#71717a]">
              By continuing you agree to receive emails and texts from{" "}
              <b className="text-[#a1a1aa]">JN Coaching</b> about your membership. Reply STOP
              anytime to opt out.
            </p>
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
                    <span className="text-[#71717a] transition group-open:rotate-45">+</span>
                  </summary>
                  <p className="pb-4 text-[14px] leading-relaxed text-[#a1a1aa]">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="border-t border-white/[0.06] px-5 py-10 pb-28 sm:px-8">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center justify-between gap-4 sm:flex-row">
          <span className="text-[14px] font-bold">
            <span className="text-[#ff6a2c]">JN</span> Coaching
          </span>
          <Link
            href="/demo"
            className="rounded-full border border-white/12 px-4 py-2 text-[13px] text-[#a1a1aa] no-underline transition hover:text-white"
          >
            Open the live demo →
          </Link>
          <small className="text-[12px] text-[#52525b]">
            Product walkthrough. No payments are processed on this page.
          </small>
        </div>
      </footer>

      {/* STICKY CTA */}
      <div
        className={`fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#070608]/92 px-4 py-3 backdrop-blur-xl transition ${
          stickyVisible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-4 opacity-0"
        }`}
        style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto flex max-w-[640px] items-center justify-between gap-3">
          <span className="hidden text-[13px] text-[#a1a1aa] sm:block">
            <b className="text-[#f5f5f4]">$30/mo.</b> Cancel anytime.
          </span>
          <CtaButton onClick={openCheckout} size="sm" className="w-full sm:w-auto">
            Join · $30/mo
          </CtaButton>
        </div>
      </div>

      {checkoutOpen ? <CheckoutModal onClose={closeCheckout} /> : null}
    </div>
  );
}

/** Stage-prop checkout: looks real, charges nothing, hands off to the quiz. */
function CheckoutModal({ onClose }: { onClose: () => void }) {
  const [paid, setPaid] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");

  const field =
    "h-12 w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 text-left text-[15px] text-[#f5f5f4] outline-none transition placeholder:text-[#71717a] focus:border-[#ff6a2c]/60 focus:bg-white/[0.06]";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto p-5 backdrop-blur-xl"
      style={{ background: "rgba(3,2,4,.72)" }}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="relative my-auto w-full max-w-[460px] rounded-[26px] p-[clamp(24px,5vw,34px)]"
        style={{
          border: "1px solid rgba(255,255,255,.14)",
          background:
            "linear-gradient(180deg, rgba(255,255,255,.06) 0%, rgba(20,16,18,.50) 40%, rgba(16,12,14,.58) 100%)",
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full border border-white/10 text-[16px] text-[#a1a1aa] transition hover:text-white"
        >
          ×
        </button>

        {paid ? (
          <div className="text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#31C48D] text-[26px] font-black text-[#08130E]">
              ✓
            </span>
            <h2
              className="mt-4 text-[24px] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              You&apos;re in.
            </h2>
            <p className="mt-2 text-[14.5px] leading-relaxed text-[#a1a1aa]">
              Welcome to the community{name.trim() ? `, ${name.trim().split(" ")[0]}` : ""}. Next up
              is the setup quiz so we can build your program and your targets.
            </p>
            <Link
              href="/demo"
              className="mt-6 inline-flex h-12 w-full items-center justify-center rounded-full bg-[#ff5a14] text-[15px] font-semibold text-white no-underline transition hover:brightness-110"
              style={{ boxShadow: "0 14px 36px -14px rgba(255,90,20,.85)" }}
            >
              Set up my plan →
            </Link>
            <p className="mt-3 text-[12px] text-[#71717a]">
              Demo checkout. Nothing was charged.
            </p>
          </div>
        ) : (
          <>
            <Eyebrow>Join the community</Eyebrow>
            <h2
              className="mt-3 text-[24px] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              $30/mo, cancel anytime.
            </h2>

            <div className="mt-5 flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-3">
              <span className="text-[13.5px] text-[#d4d4d8]">
                FitFo Community
                <span className="block text-[12px] text-[#71717a]">Jacob &amp; Nuno · monthly</span>
              </span>
              <span className="text-[18px] font-bold">$30</span>
            </div>

            <div className="mt-4 flex flex-col gap-3">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full name"
                className={field}
              />
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email"
                inputMode="email"
                className={field}
              />
              <input
                defaultValue="4242 4242 4242 4242"
                readOnly
                aria-label="Card number (demo)"
                className={`${field} text-[#71717a]`}
              />
              <div className="flex gap-3">
                <input
                  defaultValue="12 / 28"
                  readOnly
                  aria-label="Expiry (demo)"
                  className={`${field} text-[#71717a]`}
                />
                <input
                  defaultValue="424"
                  readOnly
                  aria-label="CVC (demo)"
                  className={`${field} text-[#71717a]`}
                />
              </div>
            </div>

            <CtaButton onClick={() => setPaid(true)} className="mt-5 w-full">
              Complete purchase · $30/mo
            </CtaButton>
            <p className="mt-3 text-center text-[12px] leading-relaxed text-[#71717a]">
              Demo checkout for the walkthrough. The card is a test number and no payment is
              processed.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
