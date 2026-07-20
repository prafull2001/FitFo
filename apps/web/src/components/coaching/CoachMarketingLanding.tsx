"use client";

import Image from "next/image";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { PresaleReserveCheckout } from "@/app/[handle]/checkout/PresaleReserveCheckout";
import {
  InstagramIcon,
  formatMoney,
  instagramHandle,
  type SocialLinks,
} from "@/app/[handle]/coachBrand";
import { SITE_LOGO_SRC } from "@/lib/siteUrls";

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

const WEEK = [
  {
    day: "Day 1",
    title: "Start in minutes",
    body: "Pay, get your access code, and open FitFo. Your coach reviews your intake and locks in your first plan.",
  },
  {
    day: "Train days",
    title: "Sessions that fit your week",
    body: "Your plan matches the days you can train. When life gets busy, flag it and next week bends instead of falling apart.",
  },
  {
    day: "Check-ins",
    title: "Your coach stays on it",
    body: "Log weight, sessions, and how you feel. A human reads what matters and answers.",
  },
  {
    day: "Weekly",
    title: "Plan reviewed against reality",
    body: "Calories and training reviewed against what you actually logged. Adjustments come approved by your coach.",
  },
] as const;

const DOCS = [
  {
    title: "Onboarding",
    body: "Tell us your schedule, equipment, and goal. Your coach reviews and approves the plan before you train for real.",
  },
  {
    title: "Training",
    body: "Sessions match the days you can train and the equipment you have. When a week goes sideways, the plan bends around it.",
  },
  {
    title: "Check-ins",
    body: "Quick updates on sleep, energy, and progress. When you write something that matters, your coach reads it and answers.",
  },
  {
    title: "Nutrition",
    body: "Targets reviewed weekly against what you logged — not what you meant to do. Every change is coach-approved.",
  },
  {
    title: "Community",
    body: "Wins, questions, and people chasing the same goal. Your coach posts and replies as themselves.",
  },
  {
    title: "Membership",
    body: "Pay today, then monthly. Cancel anytime. Coaching lives in the FitFo app with your access code.",
  },
] as const;

const APP_CAPS = [
  "Your plan, ready after onboarding",
  "Check-ins that take seconds",
  "A room that answers back",
  "Proof you can see",
  "A real coach on your plan",
] as const;

const DEFAULT_FAQS = [
  {
    q: "Who actually builds my plan?",
    a: "Your coach. Your intake gets read, your plan gets approved by a person with their name on it, and your check-ins get answered by someone who read what you wrote.",
  },
  {
    q: "What am I charged?",
    a: "You’re charged today for your first month, then monthly until you cancel. Cancel anytime — no long contracts.",
  },
  {
    q: "Do I need a gym or experience?",
    a: "No. Your plan is built from your equipment, schedule, and level. Day one starts with a session you can actually do.",
  },
  {
    q: "How is this different from a workout app?",
    a: "Apps give everyone the same plan and don’t care if you stop. Here, a coach reviews what you actually did each week and your plan bends around your real life.",
  },
  {
    q: "What happens after I pay?",
    a: "You get an access code by email. Download FitFo, create your account, enter the code, and coaching starts.",
  },
] as const;

export type CoachMarketingLandingProps = {
  handle: string;
  coachId?: string | null;
  brandName: string;
  displayName?: string;
  motto?: string;
  bio?: string;
  profilePhotoUrl?: string | null;
  priceCents: number;
  currency?: string;
  socialLinks?: SocialLinks;
  vslVideoUrl?: string | null;
  vslPoster?: string | null;
  testimonials?: string[];
  specialties?: string[];
};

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

function AppShowcase() {
  const [idx, setIdx] = useState(0);
  const holdUntil = useRef(0);

  useEffect(() => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    const id = window.setInterval(() => {
      if (Date.now() < holdUntil.current || document.hidden) return;
      setIdx((i) => (i + 1) % APP_CAPS.length);
    }, 3500);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="mx-auto mt-10 flex max-w-[360px] flex-col items-center">
      <div
        className="relative w-[min(280px,78vw)] overflow-hidden rounded-[36px] border border-white/15 bg-[#0a090b] p-3 shadow-[0_40px_80px_-40px_rgba(0,0,0,.9)]"
        aria-hidden
      >
        <div className="mx-auto mb-2 h-1 w-16 rounded-full bg-white/15" />
        <div className="relative flex aspect-[9/16] flex-col justify-between overflow-hidden rounded-[26px] bg-[#121014] p-4">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#71717a]">
              Inside FitFo
            </div>
            <div
              className="mt-1 text-[20px] font-bold text-white"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              {APP_CAPS[idx]}
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
            <div className="text-[10px] uppercase tracking-[0.12em] text-[#71717a]">
              Today&apos;s session
            </div>
            <div className="mt-1 text-[15px] font-bold text-[#f5f5f4]">
              Upper strength
            </div>
            <div className="mt-3 space-y-2 text-[13px] text-[#d4d4d8]">
              <div className="flex justify-between">
                <b>Bench press</b>
                <span>4 × 6</span>
              </div>
              <div className="flex justify-between">
                <b>Row</b>
                <span>3 × 8</span>
              </div>
              <div className="flex justify-between">
                <b>Overhead press</b>
                <span>3 × 8</span>
              </div>
            </div>
            <div className="mt-3 rounded-xl bg-[#ff5a14] py-2.5 text-center text-[13px] font-semibold text-white">
              Start session
            </div>
          </div>
        </div>
      </div>
      <div className="mt-4 flex gap-2" aria-label="App screens">
        {APP_CAPS.map((cap, i) => (
          <button
            key={cap}
            type="button"
            aria-label={cap}
            onClick={() => {
              holdUntil.current = Date.now() + 10000;
              setIdx(i);
            }}
            className={`h-2 w-2 rounded-full transition ${
              i === idx ? "bg-[#ff6a2c]" : "bg-white/20 hover:bg-white/35"
            }`}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * Full-page marketing landing matching the Jacob & Nuno presale structure,
 * wired to a single coach’s storefront checkout (PresaleReserveCheckout).
 */
export function CoachMarketingLanding({
  handle,
  coachId,
  brandName,
  displayName,
  motto,
  bio,
  profilePhotoUrl,
  priceCents,
  currency = "usd",
  socialLinks,
  vslVideoUrl,
  vslPoster,
  testimonials = [],
  specialties = [],
}: CoachMarketingLandingProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [stickyVisible, setStickyVisible] = useState(false);
  const [vslPlaying, setVslPlaying] = useState(false);
  const vslRef = useRef<HTMLVideoElement>(null);

  const coachName = (displayName || brandName).trim() || "your coach";
  const coachFirstName = coachName.split(/\s+/)[0] || coachName;
  const photo =
    profilePhotoUrl?.trim() ||
    (handle.toLowerCase() === "gabeoreki" ? "/assets/team/gabe.jpg" : null);
  const vslSrc = (vslVideoUrl || "").trim();
  const vslPosterSrc = (vslPoster || photo || "").trim();
  const priceLabel = formatMoney(priceCents, currency);
  const igUrl =
    socialLinks?.instagram_url?.trim() ||
    (handle.trim() ? `https://instagram.com/${handle.replace(/^@/, "")}` : null);
  const igHandle =
    instagramHandle(igUrl || undefined) ||
    (handle.trim() ? `@${handle.replace(/^@/, "")}` : null);
  const heroLine =
    motto?.trim() ||
    bio?.trim() ||
    `Real coaching with ${coachName}. A plan that adjusts to what you actually did — not another PDF you follow alone.`;

  const openModal = useCallback(() => setModalOpen(true), []);
  const closeModal = useCallback(() => setModalOpen(false), []);

  useEffect(() => {
    const onScroll = () => setStickyVisible(window.scrollY > 420);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [modalOpen]);

  const wins = testimonials.filter(Boolean).slice(0, 6);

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
              <span className="text-[#ff6a2c]">{coachName.split(" ")[0] || "Coach"}</span>{" "}
              <span className="text-[#f5f5f4]">Coaching</span>
            </span>
          </Link>
          <CtaButton onClick={openModal} size="sm">
            Join now · {priceLabel}
          </CtaButton>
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
            <Eyebrow>Coached by {coachName}, not by an app</Eyebrow>
            <h1
              className="mt-4 text-[clamp(2rem,4.6vw,3.4rem)] font-bold leading-[1.08] tracking-[-0.03em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              A coach on your plan every week,{" "}
              <em className="not-italic text-[#ff6a2c]">for {priceLabel}</em> to start.
            </h1>
            <p className="mt-4 max-w-[520px] text-[15.5px] leading-relaxed text-[#a1a1aa]">
              {heroLine}
            </p>
            {specialties.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {specialties.slice(0, 4).map((s) => (
                  <span
                    key={s}
                    className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[12px] text-[#c4c4c8]"
                  >
                    {s}
                  </span>
                ))}
              </div>
            ) : null}
            <div className="mt-7 flex flex-col items-start gap-2.5">
              <CtaButton onClick={openModal}>Join now · {priceLabel} →</CtaButton>
              <p className="text-[13px] text-[#71717a]">
                Then {priceLabel}/mo. Cancel anytime.
              </p>
            </div>
            {igHandle && igUrl ? (
              <a
                href={igUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-6 inline-flex items-center gap-2 text-[14px] font-semibold text-[#ff8a4c] hover:underline"
              >
                <InstagramIcon size={16} />
                {igHandle}
              </a>
            ) : null}
          </div>

          <div
            id="vslFrame"
            className="relative mx-auto aspect-[9/16] w-full max-w-[320px] overflow-hidden rounded-[28px] border border-white/12 bg-[#050406] text-left shadow-[0_40px_90px_-40px_rgba(0,0,0,.95)]"
          >
            {vslSrc ? (
              <>
                <video
                  ref={vslRef}
                  src={vslSrc}
                  poster={vslPosterSrc || undefined}
                  playsInline
                  controls={vslPlaying}
                  preload={vslPosterSrc ? "none" : "metadata"}
                  className="absolute inset-0 h-full w-full object-cover"
                  onPlay={() => setVslPlaying(true)}
                  onEnded={() => setVslPlaying(false)}
                />
                {!vslPlaying ? (
                  <button
                    type="button"
                    onClick={() => {
                      const el = vslRef.current;
                      if (!el) return;
                      void el.play().then(() => setVslPlaying(true)).catch(() => undefined);
                    }}
                    className="absolute inset-0 z-[1] flex flex-col items-center justify-center gap-3"
                    aria-label="Play video"
                  >
                    {vslPosterSrc ? (
                      <span
                        aria-hidden
                        className="absolute inset-0 bg-cover bg-center"
                        style={{
                          backgroundImage: `url(${vslPosterSrc})`,
                          filter: "brightness(0.45)",
                        }}
                      />
                    ) : null}
                    <span className="relative z-[1] flex h-16 w-16 items-center justify-center rounded-full bg-[#ff5a14] text-2xl text-white shadow-[0_12px_40px_-8px_rgba(255,90,20,.9)] transition hover:scale-105">
                      ▶
                    </span>
                  </button>
                ) : null}
              </>
            ) : (
              <button
                type="button"
                onClick={openModal}
                className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center"
                aria-label="VSL placeholder — join to start"
              >
                {photo ? (
                  <span
                    aria-hidden
                    className="absolute inset-0 bg-cover bg-center opacity-25"
                    style={{
                      backgroundImage: `url(${photo})`,
                      filter: "saturate(0.7) brightness(0.35)",
                    }}
                  />
                ) : null}
                <span className="relative z-[1] flex h-16 w-16 items-center justify-center rounded-full bg-[#ff5a14] text-2xl text-white shadow-[0_12px_40px_-8px_rgba(255,90,20,.9)]">
                  ▶
                </span>
                <p className="relative z-[1] max-w-[220px] text-[13px] leading-relaxed text-[#a1a1aa]">
                  VSL goes here — 2.5–3.5 min vertical video from your coach.
                </p>
              </button>
            )}

            <span className="pointer-events-none absolute left-4 top-4 z-[2] rounded-full border border-[#ff8a4c]/50 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
              {coachFirstName}
            </span>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-black/90 via-black/50 to-transparent p-5 pt-16">
              <p
                className="text-[22px] font-bold text-white"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {coachName}
              </p>
              {igHandle ? (
                <p className="mt-1 text-[13px] font-semibold text-[#ff8a4c]">{igHandle}</p>
              ) : null}
              <p className="mt-1 text-[13px] text-[#d4d4d8]">
                Join now · {priceLabel}/mo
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
              You train. The plan keeps up. Your coach stays on it.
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
              Train, check in, talk to real people, and hear from your coach — all in FitFo.
            </p>
          </Reveal>
          <AppShowcase />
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
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#a1a1aa]">{d.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
          <div className="mt-12 flex flex-col items-center gap-2">
            <CtaButton onClick={openModal}>Join now · {priceLabel} →</CtaButton>
            <p className="text-[13px] text-[#71717a]">Then {priceLabel}/mo. Cancel anytime.</p>
          </div>
        </div>
      </section>

      <section className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto grid max-w-[1100px] gap-10 lg:grid-cols-2 lg:items-center">
          <Reveal>
            <Eyebrow>A real coach, on record</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.5rem,3.2vw,2.2rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Your coach actually sees your week.
            </h2>
            <ul className="mt-6 space-y-4">
              {[
                [
                  "Your intake gets read by your coach",
                  ", and your plan gets approved by a person with their name on it.",
                ],
                [
                  "Your check-ins get answered.",
                  " Rough week, plateau, schedule blew up — you hear back from someone who read what you wrote.",
                ],
                [
                  "Weekly adjustments.",
                  " Training and nutrition reviewed against what you logged, not a generic template.",
                ],
              ].map(([bold, rest]) => (
                <li
                  key={bold}
                  className="flex gap-3 text-[14.5px] leading-relaxed text-[#d4d4d8]"
                >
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
                  {coachName}
                </div>
                That&apos;s a normal week, not a failed one. I moved Thursday&apos;s session and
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

      {wins.length > 0 ? (
        <section id="wins" className="px-5 py-20 sm:px-8">
          <div className="mx-auto max-w-[1100px]">
            <Reveal>
              <Eyebrow>Client wins</Eyebrow>
              <h2
                className="mt-3 max-w-[560px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                What clients say.
              </h2>
            </Reveal>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {wins.map((quote, i) => (
                <Reveal key={`${i}-${quote.slice(0, 24)}`} delay={i * 0.04}>
                  <article className="flex h-full flex-col rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                    <p className="flex-1 text-[15px] leading-relaxed text-[#d4d4d8]">
                      “{quote}”
                    </p>
                  </article>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      ) : null}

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
                {priceLabel}
                <span className="text-[1.1rem] font-semibold text-[#a1a1aa]">/mo</span>
              </div>
              <div className="mt-2 inline-flex rounded-full border border-[#ff6a2c]/40 bg-[#ff5a14]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                Charged today
              </div>
              <ul className="mt-6 space-y-3">
                {[
                  "A plan built from your intake, approved by your coach",
                  "Weekly reviews of training and nutrition against your logs",
                  "Direct coaching support when you need it",
                  "Form feedback and plan adjustments",
                  "Community accountability in FitFo",
                ].map((item) => (
                  <li
                    key={item}
                    className="flex gap-3 text-[14px] leading-snug text-[#d4d4d8]"
                  >
                    <span className="mt-0.5 text-[#ff6a2c]">✓</span>
                    {item}
                  </li>
                ))}
              </ul>
              <CtaButton onClick={openModal} className="mt-7 w-full">
                Join now · {priceLabel} →
              </CtaButton>
              <p className="mt-3 text-center text-[13px] text-[#71717a]">
                Then {priceLabel}/mo. Cancel anytime.
              </p>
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
              Join {coachName}&apos;s coaching.
            </h2>
            <p className="mx-auto mt-3 max-w-[420px] text-[15px] leading-relaxed text-[#a1a1aa]">
              Drop your details, pay today, and get your access code. Coaching starts as soon as
              payment clears.
            </p>
            <CtaButton onClick={openModal} className="mt-7 w-full max-w-[360px]">
              Join now · {priceLabel} →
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
              {DEFAULT_FAQS.map((f) => (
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

      <footer className="border-t border-white/[0.06] px-5 py-10 sm:px-8">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center justify-between gap-4 sm:flex-row">
          <span className="text-[14px] font-bold">
            <span className="text-[#ff6a2c]">{coachName.split(" ")[0]}</span> Coaching
          </span>
          <small className="text-[12px] text-[#52525b]">
            © {new Date().getFullYear()} Vaayu Athletics Inc
          </small>
        </div>
      </footer>

      <div
        className={`fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#070608]/92 px-4 py-3 backdrop-blur-xl transition ${
          stickyVisible
            ? "translate-y-0 opacity-100"
            : "pointer-events-none translate-y-4 opacity-0"
        }`}
        style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto flex max-w-[640px] items-center justify-between gap-3">
          <span className="hidden text-[13px] text-[#a1a1aa] sm:block">
            <b className="text-[#f5f5f4]">{priceLabel} today.</b> Then {priceLabel}/mo, cancel
            anytime.
          </span>
          <CtaButton onClick={openModal} size="sm" className="w-full sm:w-auto">
            Join now · {priceLabel}
          </CtaButton>
        </div>
      </div>

      {modalOpen ? (
        <div
          onClick={closeModal}
          className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-6"
          style={{ background: "rgba(3,2,4,.72)" }}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[min(92vh,720px)] w-full max-w-[440px] overflow-y-auto rounded-t-[24px] border border-white/10 bg-[#0e0c0d] p-6 shadow-[0_24px_80px_-20px_rgba(0,0,0,.85)] sm:rounded-[24px] sm:p-8"
          >
            <button
              type="button"
              onClick={closeModal}
              aria-label="Close"
              className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-[#71717a] transition hover:bg-white/8 hover:text-white"
            >
              ✕
            </button>
            <h2
              className="pr-8 text-[clamp(22px,5vw,26px)] font-bold leading-tight tracking-[-0.02em] text-[#f5f5f4]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Join {coachName}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#a1a1aa]">
              You&apos;ll pay{" "}
              <strong className="text-[#e7e5e4]">{priceLabel} today</strong>. Then{" "}
              {priceLabel}/mo · cancel anytime.
            </p>
            <div className="mt-6">
              <PresaleReserveCheckout
                handle={handle}
                coachId={coachId}
                coachName={coachName}
                chargeNow
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
