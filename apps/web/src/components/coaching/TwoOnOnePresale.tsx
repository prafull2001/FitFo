"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  Check,
  Dumbbell,
  Lock,
  MessageCircle,
  Sparkles,
  Star,
  Users,
  Video,
  Zap,
} from "lucide-react";

import { join2on1Presale } from "@/lib/coachingApi";
import { SITE_LOGO_SRC } from "@/lib/siteUrls";

const BENEFITS = [
  {
    icon: Users,
    title: "Two coaches in your corner",
    body: "A head coach and a specialist working your plan together — double the eyes, zero blind spots.",
  },
  {
    icon: Dumbbell,
    title: "A program built around you",
    body: "Custom training and nutrition mapped to your body, your schedule, and your goal.",
  },
  {
    icon: Video,
    title: "Form reviews on your lifts",
    body: "Send a clip, get it broken down. Fix what's holding your numbers back.",
  },
  {
    icon: MessageCircle,
    title: "Direct line, every day",
    body: "Message your coaches whenever. Real answers, real accountability — not a chatbot.",
  },
] as const;

const STEPS = [
  { title: "Join the presale", body: "Drop your name and number — takes 10 seconds, no payment." },
  { title: "We text you first", body: "You get first access and a founding rate before public launch." },
  { title: "Start training", body: "Lock in, meet your coaches, and get your plan in the FitFo app." },
] as const;

export function TwoOnOnePresale() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (phone.replace(/\D/g, "").length < 7) {
      setError("Enter a valid phone number.");
      return;
    }
    setStatus("loading");
    setError(null);
    try {
      await join2on1Presale({
        name: name.trim() || undefined,
        phone: phone.trim(),
        source: "2on1-presale",
      });
      setStatus("done");
    } catch {
      setError("Something went wrong. Try again.");
      setStatus("idle");
    }
  }

  return (
    <main className="relative flex min-h-screen w-full flex-col overflow-x-clip">
      {/* Aurora orbs behind everything */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <span className="fo-2o1-orb absolute -left-24 top-24 h-72 w-72 rounded-full bg-primary/30" />
        <span
          className="fo-2o1-orb absolute -right-20 top-1/3 h-80 w-80 rounded-full bg-[#ff8a4c]/20"
          style={{ animationDelay: "3s" }}
        />
        <span
          className="fo-2o1-orb absolute bottom-10 left-1/3 h-72 w-72 rounded-full bg-[#7a3cff]/15"
          style={{ animationDelay: "6s" }}
        />
      </div>

      {/* Minimal top bar */}
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
        <Link
          href="/coaching"
          aria-label="FitFo coaching home"
          className="flex items-center gap-2.5 transition-opacity hover:opacity-90"
        >
          <Image
            src={SITE_LOGO_SRC}
            alt=""
            width={30}
            height={30}
            className="h-7 w-7 object-contain"
          />
          <span className="flex flex-col leading-none">
            <span className="text-sm font-bold text-text-primary" style={{ fontFamily: "var(--font-display)" }}>
              FitFo
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary">
              Coaching
            </span>
          </span>
        </Link>
        <span className="hidden items-center gap-2 rounded-full border border-border-soft bg-white/[0.03] px-3.5 py-1.5 text-[12px] font-medium text-text-secondary backdrop-blur-md sm:flex">
          <Star size={13} className="fill-primary text-primary" />
          Founding-member presale
        </span>
      </header>

      <div className="relative z-10 mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-center gap-12 px-5 pb-20 pt-6 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16 lg:pt-10">
        {/* ── Left: pitch ─────────────────────────────────────────────── */}
        <section className="flex flex-col">
          <span className="fo-2o1-rise fo-2o1-pulse inline-flex w-fit items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3.5 py-1.5 text-[12px] font-bold uppercase tracking-[0.14em] text-primary">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/70" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
            </span>
            Presale now open
          </span>

          <h1
            className="fo-2o1-rise mt-6 text-[2.65rem] font-black leading-[0.98] tracking-[-0.045em] text-text-primary sm:text-[3.75rem]"
            style={{ fontFamily: "var(--font-display)", animationDelay: "0.06s" }}
          >
            2:1 Coaching.
            <br />
            <span className="fo-2o1-gradient-text">Two coaches. One you.</span>
          </h1>

          <p
            className="fo-2o1-rise mt-6 max-w-xl text-[16px] leading-relaxed text-text-secondary sm:text-[17px]"
            style={{ animationDelay: "0.12s" }}
          >
            The most hands-on coaching FitFo has ever offered. Two expert coaches
            build your plan, watch your lifts, and keep you accountable every
            single day. Spots are limited — get in before launch.
          </p>

          {/* trust stats */}
          <div
            className="fo-2o1-rise mt-9 flex flex-wrap items-center gap-x-8 gap-y-4"
            style={{ animationDelay: "0.18s" }}
          >
            <Stat value="2x" label="coaches per client" />
            <span className="hidden h-8 w-px bg-border-soft sm:block" />
            <Stat value="24/7" label="direct message access" />
            <span className="hidden h-8 w-px bg-border-soft sm:block" />
            <Stat value="$0" label="to join the presale" />
          </div>

          {/* benefits */}
          <ul className="mt-10 grid gap-4 sm:grid-cols-2">
            {BENEFITS.map((b, i) => (
              <li
                key={b.title}
                className="fo-2o1-rise group flex gap-3.5 rounded-2xl border border-border-soft bg-white/[0.02] p-4 transition hover:border-primary/30 hover:bg-white/[0.04]"
                style={{ animationDelay: `${0.24 + i * 0.07}s` }}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary transition group-hover:bg-primary/20">
                  <b.icon size={19} />
                </span>
                <div>
                  <p className="text-[14.5px] font-semibold text-text-primary">{b.title}</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">{b.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* ── Right: signup card ──────────────────────────────────────── */}
        <section className="relative">
          {/* rotating conic glow ring */}
          <div
            aria-hidden
            className="fo-2o1-ring pointer-events-none absolute -inset-px rounded-[28px] opacity-60"
            style={{
              background:
                "conic-gradient(from 0deg, transparent 0deg, rgba(255,90,20,0.55) 60deg, transparent 140deg, transparent 220deg, rgba(255,138,76,0.4) 300deg, transparent 360deg)",
              maskImage:
                "radial-gradient(closest-side, transparent calc(100% - 1.5px), #000 calc(100% - 1.5px))",
              WebkitMaskImage:
                "radial-gradient(closest-side, transparent calc(100% - 1.5px), #000 calc(100% - 1.5px))",
            }}
          />

          <div className="fo-2o1-rise glass-card relative overflow-hidden rounded-[28px] p-6 sm:p-8" style={{ animationDelay: "0.1s" }}>
            {status === "done" ? (
              <Confirmation />
            ) : (
              <form onSubmit={onSubmit}>
                <div className="flex items-center gap-2 text-primary">
                  <Sparkles size={16} />
                  <span className="text-[12px] font-bold uppercase tracking-[0.16em]">
                    Reserve your spot
                  </span>
                </div>
                <h2
                  className="mt-3 text-[27px] font-bold leading-[1.05] tracking-[-0.02em] text-text-primary sm:text-[30px]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  Join the 2:1 presale
                </h2>
                <p className="mt-2.5 text-[14px] leading-relaxed text-text-secondary">
                  Leave your name and number. We&apos;ll text you the moment doors
                  open — and you&apos;ll lock in the founding rate.
                </p>

                <div className="mt-6 grid gap-3">
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    autoComplete="name"
                    className="h-[52px] w-full rounded-xl border border-border-soft bg-white/[0.03] px-4 text-[15px] text-text-primary outline-none transition focus:border-primary focus:bg-white/[0.05] placeholder:text-text-muted/70"
                  />
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="Phone number"
                    className="h-[52px] w-full rounded-xl border border-border-soft bg-white/[0.03] px-4 text-[15px] text-text-primary outline-none transition focus:border-primary focus:bg-white/[0.05] placeholder:text-text-muted/70"
                  />
                </div>

                {error ? <p className="mt-3 text-[13px] text-red-400">{error}</p> : null}

                <button
                  type="submit"
                  disabled={status === "loading"}
                  className="cta-lift group relative mt-5 flex h-[56px] w-full items-center justify-center gap-2 overflow-hidden rounded-full bg-primary px-6 text-[15.5px] font-bold text-black shadow-[0_12px_40px_-10px_rgba(255,90,20,0.8)] transition hover:bg-primary-bright disabled:opacity-60"
                >
                  {/* sheen sweep */}
                  <span
                    aria-hidden
                    className="fo-presale-sheen pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 bg-white/35"
                  />
                  {status === "loading" ? (
                    <span className="h-5 w-5 animate-spin rounded-full border-2 border-black/30 border-t-black" />
                  ) : (
                    <>
                      <Zap size={17} className="fill-black" />
                      Reserve my spot
                      <ArrowRight size={17} className="transition group-hover:translate-x-0.5" />
                    </>
                  )}
                </button>

                <p className="mt-3.5 flex items-center justify-center gap-1.5 text-[12.5px] text-text-muted">
                  <Lock size={13} /> No payment now. Just first access.
                </p>

                <div className="mt-7 border-t border-border-soft pt-6">
                  <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
                    How it works
                  </p>
                  <ol className="mt-4 grid gap-4">
                    {STEPS.map((step, i) => (
                      <li key={step.title} className="flex gap-3.5">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-[12px] font-bold text-primary">
                          {i + 1}
                        </span>
                        <div>
                          <p className="text-[14px] font-semibold text-text-primary">{step.title}</p>
                          <p className="mt-0.5 text-[13px] leading-relaxed text-text-secondary">
                            {step.body}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              </form>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <p
        className="text-[28px] font-black leading-none tracking-tight text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {value}
      </p>
      <p className="mt-1.5 text-[12px] font-medium text-text-muted">{label}</p>
    </div>
  );
}

function Confirmation() {
  return (
    <div className="fo-presale-rise text-center">
      <div className="relative mx-auto mb-7 inline-flex">
        <span className="pointer-events-none absolute -inset-3 rounded-full bg-primary/30 blur-2xl fo-join-glow" />
        <span className="fo-check-pop relative flex h-16 w-16 items-center justify-center rounded-full bg-primary text-black shadow-[0_8px_30px_-6px_rgba(255,90,20,0.8)]">
          <Check size={30} strokeWidth={3} />
        </span>
      </div>

      <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-primary">
        You&apos;re in
      </p>
      <h2
        className="mt-2 text-[32px] font-bold leading-[1.02] tracking-[-0.02em] text-text-primary sm:text-[38px]"
        style={{ fontFamily: "var(--font-display)" }}
      >
        You&apos;re on the list.
      </h2>
      <p className="mx-auto mt-3 max-w-sm text-[14.5px] leading-relaxed text-text-secondary">
        We&apos;ll text you the second 2:1 Coaching opens — you&apos;re first in
        line for the founding rate.
      </p>

      <div
        className="fo-presale-rise mx-auto mt-7 flex max-w-sm items-center gap-3.5 rounded-2xl border border-primary/25 bg-primary/10 p-4 text-left"
        style={{ animationDelay: "0.1s" }}
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
          <Lock size={18} />
        </span>
        <div>
          <p className="text-[14px] font-semibold text-text-primary">Founding spot reserved</p>
          <p className="text-[12.5px] text-text-secondary">No payment until you say go.</p>
        </div>
      </div>

      <Link
        href="/coaching"
        className="mt-7 inline-flex items-center gap-1.5 text-[13px] font-medium text-text-secondary underline-offset-4 transition hover:text-text-primary hover:underline"
      >
        Explore FitFo coaching
        <ArrowRight size={14} />
      </Link>
    </div>
  );
}
