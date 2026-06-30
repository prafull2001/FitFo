"use client";

import Image from "next/image";
import { Loader2 } from "lucide-react";
import type { FormEvent } from "react";

import { SITE_LOGO_SRC } from "@/lib/siteUrls";

const DISPLAY_FONT = "var(--font-display)";

interface CoachLoginScreenProps {
  email: string;
  password: string;
  signingIn: boolean;
  error: string | null;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function CoachLoginScreen({
  email,
  password,
  signingIn,
  error,
  onEmailChange,
  onPasswordChange,
  onSubmit,
}: CoachLoginScreenProps) {
  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <style>{`
        @keyframes coach-orb-a {
          0%, 100% { transform: translate(0, 0) scale(1); }
          50% { transform: translate(28px, -36px) scale(1.12); }
        }
        @keyframes coach-orb-b {
          0%, 100% { transform: translate(0, 0) scale(1); }
          50% { transform: translate(-32px, 24px) scale(1.08); }
        }
        @keyframes coach-orb-c {
          0%, 100% { transform: translate(-50%, -50%) scale(1); opacity: 0.45; }
          50% { transform: translate(-50%, -50%) scale(1.18); opacity: 0.7; }
        }
        @keyframes coach-grid-drift {
          0% { transform: translateY(0); }
          100% { transform: translateY(48px); }
        }
        @keyframes coach-ring-spin {
          from { transform: translate(-50%, -50%) rotate(0deg); }
          to { transform: translate(-50%, -50%) rotate(360deg); }
        }
        @keyframes coach-fade-up {
          from { opacity: 0; transform: translateY(12px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .coach-orb-a { animation: coach-orb-a 14s ease-in-out infinite; }
        .coach-orb-b { animation: coach-orb-b 18s ease-in-out infinite; }
        .coach-orb-c { animation: coach-orb-c 10s ease-in-out infinite; }
        .coach-grid-drift { animation: coach-grid-drift 24s linear infinite; }
        .coach-ring-spin { animation: coach-ring-spin 28s linear infinite; }
        .coach-fade-up { animation: coach-fade-up 0.7s ease-out both; }
        @media (prefers-reduced-motion: reduce) {
          .coach-orb-a, .coach-orb-b, .coach-orb-c,
          .coach-grid-drift, .coach-ring-spin, .coach-fade-up {
            animation: none !important;
          }
        }
      `}</style>

      {/* Left — animated brand panel */}
      <section
        className="relative flex min-h-[42vh] flex-col justify-between overflow-hidden px-8 py-10 lg:min-h-screen lg:px-14 lg:py-14"
        style={{
          background:
            "radial-gradient(ellipse 90% 70% at 20% 0%, rgba(255,90,20,.28) 0%, transparent 55%), radial-gradient(ellipse 60% 50% at 80% 100%, rgba(255,120,40,.12) 0%, transparent 50%), linear-gradient(165deg, #0a0608 0%, #050406 45%, #000 100%)",
        }}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.35]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(255,255,255,.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.04) 1px, transparent 1px)",
            backgroundSize: "48px 48px",
            maskImage: "radial-gradient(ellipse 80% 70% at 50% 40%, black 20%, transparent 75%)",
          }}
        />
        <div
          aria-hidden
          className="coach-grid-drift pointer-events-none absolute inset-0 opacity-20"
          style={{
            backgroundImage:
              "linear-gradient(rgba(255,106,44,.08) 1px, transparent 1px), linear-gradient(90deg, rgba(255,106,44,.08) 1px, transparent 1px)",
            backgroundSize: "64px 64px",
          }}
        />

        <div
          aria-hidden
          className="coach-orb-a absolute -left-16 top-[18%] h-72 w-72 rounded-full blur-3xl"
          style={{ background: "rgba(255,90,20,.35)" }}
        />
        <div
          aria-hidden
          className="coach-orb-b absolute bottom-[12%] right-[-4rem] h-80 w-80 rounded-full blur-3xl"
          style={{ background: "rgba(255,130,60,.22)" }}
        />
        <div
          aria-hidden
          className="coach-orb-c absolute left-1/2 top-[42%] h-[420px] w-[420px] rounded-full blur-[80px]"
          style={{ background: "rgba(255,80,20,.18)" }}
        />

        <div className="coach-fade-up relative z-10 flex items-center gap-3">
          <Image src={SITE_LOGO_SRC} alt="" width={36} height={36} className="h-9 w-9" />
          <span className="text-[11px] font-bold uppercase tracking-[0.28em] text-[#ff8a4c]">
            FitFo Coaching
          </span>
        </div>

        <div className="relative z-10 flex flex-1 flex-col justify-center py-10 lg:py-16">
          <div className="relative mx-auto w-full max-w-md">
            <div
              aria-hidden
              className="coach-ring-spin pointer-events-none absolute left-1/2 top-1/2 h-[min(420px,70vw)] w-[min(420px,70vw)] rounded-full border border-[#ff6a2c]/20"
              style={{ boxShadow: "inset 0 0 80px rgba(255,90,20,.08)" }}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute left-1/2 top-1/2 h-[min(300px,52vw)] w-[min(300px,52vw)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/[0.06]"
            />
            <div className="coach-fade-up relative text-center lg:text-left">
              <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#ff8a4c]/90">
                Coach command center
              </p>
              <h1
                className="mt-4 text-[clamp(2rem,5vw,3.25rem)] font-bold leading-[1.05] tracking-[-0.03em] text-white"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                Run your roster.
                <br />
                <span className="text-[#ffb088]">Close your leads.</span>
              </h1>
              <p className="mt-5 max-w-sm text-[15px] leading-relaxed text-white/55">
                Clients, messages, programs, and launch pipeline — one clean dashboard
                built for coaches who move fast.
              </p>
            </div>
          </div>
        </div>

        <div className="coach-fade-up relative z-10 flex flex-wrap gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-white/40">
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5">
            Clients
          </span>
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5">
            Leads
          </span>
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5">
            Programs
          </span>
          <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5">
            Messages
          </span>
        </div>
      </section>

      {/* Right — sign in */}
      <section className="flex min-h-[58vh] items-center justify-center bg-[#070708] px-6 py-12 lg:min-h-screen lg:px-16">
        <form
          onSubmit={onSubmit}
          className="coach-fade-up w-full max-w-[400px]"
          style={{ animationDelay: "0.12s" }}
        >
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-text-muted">
            Welcome back
          </p>
          <h2
            className="mt-3 text-[32px] font-bold tracking-[-0.04em] text-text-primary"
            style={{ fontFamily: DISPLAY_FONT }}
          >
            Sign in
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-text-secondary">
            Use your coach email and password.
          </p>

          <div className="mt-10 space-y-5">
            <label className="block">
              <span className="mb-2 block text-xs font-medium text-text-muted">Email</span>
              <input
                type="email"
                autoFocus
                autoComplete="email"
                value={email}
                onChange={(e) => onEmailChange(e.target.value)}
                placeholder="you@example.com"
                className="h-12 w-full rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 text-[15px] text-text-primary outline-none transition placeholder:text-text-muted/70 focus:border-primary/50 focus:bg-white/[0.05] focus:ring-2 focus:ring-primary/20"
              />
            </label>

            <label className="block">
              <span className="mb-2 block text-xs font-medium text-text-muted">Password</span>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => onPasswordChange(e.target.value)}
                placeholder="••••••••"
                className="h-12 w-full rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 text-[15px] text-text-primary outline-none transition placeholder:text-text-muted/70 focus:border-primary/50 focus:bg-white/[0.05] focus:ring-2 focus:ring-primary/20"
              />
            </label>
          </div>

          {error ? (
            <p className="mt-4 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={signingIn || !email.trim() || !password}
            className="mt-8 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary text-[15px] font-semibold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-45"
            style={{ boxShadow: "0 16px 40px -12px rgba(255,90,20,.55)" }}
          >
            {signingIn ? (
              <>
                <Loader2 className="animate-spin" size={18} />
                Signing in…
              </>
            ) : (
              "Sign in"
            )}
          </button>
        </form>
      </section>
    </main>
  );
}
