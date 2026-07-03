"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Check, X as XIcon } from "lucide-react";

import {
  CoachingApiError,
  checkHandleAvailability,
  clearCoachToken,
  coachSignup,
  fetchCohort,
  getCoachToken,
  type CoachProfile,
  type HandleAvailability,
} from "@/lib/coachingApi";

import { CoachOnboarding } from "./CoachOnboarding";

type Phase = "boot" | "claim" | "wizard";

type SignupCoach = Partial<CoachProfile> & { id: string };

const REASON_COPY: Record<string, string> = {
  too_short: "At least 3 characters.",
  too_long: "That's a bit too long.",
  invalid: "Letters, numbers, dashes only.",
  reserved: "That one's reserved — try another.",
  taken: "Taken — try another.",
  unavailable: "Couldn't check that one.",
};

function localNormalize(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@/, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_-]/g, "");
}

export function CoachSignup() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("boot");
  const [coach, setCoach] = useState<SignupCoach | null>(null);

  const [raw, setRaw] = useState("");
  const [availability, setAvailability] = useState<HandleAvailability | null>(null);
  const [checking, setChecking] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handle = localNormalize(raw);

  // Resume: if a coach session already exists, jump back into their flow so
  // nothing they entered gets lost on refresh.
  useEffect(() => {
    let cancelled = false;
    if (!getCoachToken()) {
      setPhase("claim");
      return;
    }
    void fetchCohort({ limit: 1 })
      .then((overview) => {
        if (cancelled) return;
        const c = overview.coach as Record<string, unknown>;
        if (c?.onboarded_at) {
          router.replace("/coaching/dashboard");
          return;
        }
        setCoach({
          id: String(c.id),
          handle: (c.handle as string) ?? null,
          name: (c.name as string) ?? null,
          brand_name: (c.brand_name as string) ?? null,
          email: null,
          photo_url: (c.photo_url as string) ?? null,
          pitch: (c.pitch as string) ?? null,
        });
        setPhase("wizard");
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof CoachingApiError && e.status === 401) clearCoachToken();
        setPhase("claim");
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  // Debounced availability check.
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (handle.length < 3) {
      setAvailability(null);
      setChecking(false);
      return;
    }
    setChecking(true);
    debounceRef.current = setTimeout(() => {
      void checkHandleAvailability(handle)
        .then((res) => {
          // Ignore stale responses for an input that has since changed.
          if (res.handle === localNormalize(raw)) setAvailability(res);
        })
        .catch(() => setAvailability(null))
        .finally(() => setChecking(false));
    }, 400);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [handle, raw]);

  const claim = useCallback(async () => {
    if (claiming) return;
    if (!availability?.available) return;
    setClaiming(true);
    setError(null);
    try {
      const res = await coachSignup(availability.handle);
      setCoach({
        id: res.coach.id,
        handle: res.handle,
        name: null,
        brand_name: null,
        email: null,
      });
      setPhase("wizard");
    } catch (e) {
      // Lost admin session → bounce to the gate (page re-checks the cookie).
      if (e instanceof CoachingApiError && e.code === "unauthorized" && e.status === 401) {
        router.refresh();
        return;
      }
      setError(
        e instanceof CoachingApiError
          ? REASON_COPY[e.message] ?? "Couldn't claim that username."
          : "Couldn't claim that username.",
      );
      // Re-check so the UI reflects a race.
      void checkHandleAvailability(handle).then(setAvailability).catch(() => undefined);
    } finally {
      setClaiming(false);
    }
  }, [availability, claiming, handle, router]);

  if (phase === "wizard" && coach) {
    return (
      <CoachOnboarding
        mode="signup"
        coach={coach}
        onComplete={() => router.replace("/coaching/dashboard")}
      />
    );
  }

  if (phase === "boot") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg text-text-muted">
        <Loader2 className="animate-spin" size={22} />
      </div>
    );
  }

  const canClaim = Boolean(availability?.available) && !claiming;
  const showTaken = availability && !availability.available && handle.length >= 3 && !checking;

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-[#08080a] text-text-primary">
      {/* Ambient glow */}
      <div
        aria-hidden
        className="fo-join-glow pointer-events-none absolute left-1/2 top-[-10%] h-[520px] w-[520px] -translate-x-1/2 rounded-full"
        style={{
          background:
            "radial-gradient(circle, rgba(255,90,20,.28), rgba(255,90,20,.05) 55%, transparent 70%)",
        }}
      />

      {/* Header */}
      <header className="relative z-10 flex items-center gap-2.5 px-6 py-5 sm:px-10">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/vector-no-bg.png" alt="FitFo" className="h-7 w-7" />
        <span className="text-[15px] font-bold tracking-[-0.2px]">FitFo</span>
        <span className="text-[#3f3f46]">/</span>
        <span className="text-[13.5px] font-medium text-text-muted">Become a coach</span>
      </header>

      {/* Hero */}
      <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 pb-24 pt-6 sm:px-10">
        <div className="w-full max-w-[560px] text-center">
          <p className="fo-join-rise text-[12px] font-bold uppercase tracking-[0.22em] text-primary">
            Start in 60 seconds
          </p>
          <h1
            className="fo-join-rise mt-3 text-[40px] font-black leading-[1.05] tracking-[-1px] text-[#fafafa] sm:text-[52px]"
            style={{ animationDelay: "0.05s", fontFamily: "var(--font-display)" }}
          >
            Claim your username
          </h1>
          <p
            className="fo-join-rise mx-auto mt-4 max-w-[440px] text-[15px] leading-relaxed text-text-muted"
            style={{ animationDelay: "0.12s" }}
          >
            This becomes your public coaching page. Lock it in, then we&apos;ll set up
            your profile, pricing, and your first program.
          </p>

          {/* Username field */}
          <div
            className="fo-join-rise mx-auto mt-9 w-full max-w-[460px]"
            style={{ animationDelay: "0.2s" }}
          >
            <div
              className={`flex items-center overflow-hidden rounded-2xl border bg-[rgba(255,255,255,.03)] transition-colors ${
                showTaken
                  ? "border-red-500/50"
                  : canClaim
                    ? "border-primary"
                    : "border-white/[0.12] focus-within:border-primary/60"
              }`}
            >
              <span className="select-none py-4 pl-5 pr-0.5 text-[18px] font-medium text-text-muted sm:text-[20px]">
                fitfo.app/
              </span>
              <input
                autoFocus
                value={raw}
                onChange={(e) => {
                  setRaw(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canClaim) void claim();
                }}
                placeholder="yourname"
                spellCheck={false}
                autoCapitalize="none"
                autoComplete="off"
                className="min-w-0 flex-1 bg-transparent py-4 pr-3 text-[18px] font-semibold text-text-primary outline-none placeholder:text-text-muted/40 sm:text-[20px]"
              />
              <span className="flex w-12 shrink-0 items-center justify-center">
                {checking ? (
                  <Loader2 className="animate-spin text-text-muted" size={18} />
                ) : canClaim ? (
                  <span className="fo-join-pop flex h-6 w-6 items-center justify-center rounded-full bg-[#34d399] text-black">
                    <Check size={14} strokeWidth={3} />
                  </span>
                ) : showTaken ? (
                  <span className="fo-join-pop flex h-6 w-6 items-center justify-center rounded-full bg-red-500/80 text-white">
                    <XIcon size={14} strokeWidth={3} />
                  </span>
                ) : null}
              </span>
            </div>

            {/* Status line */}
            <div className="mt-2.5 flex min-h-[20px] items-center justify-center text-[13px]">
              {error ? (
                <span className="text-red-300">{error}</span>
              ) : canClaim ? (
                <span className="text-[#5be0a8]">
                  fitfo.app/{availability!.handle} is available
                </span>
              ) : showTaken ? (
                <span className="text-red-300">
                  {REASON_COPY[availability!.reason ?? "taken"] ?? "Try another."}
                </span>
              ) : (
                <span className="text-text-muted/70">
                  Letters, numbers and dashes. At least 3 characters.
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={!canClaim}
              onClick={() => void claim()}
              className="mt-5 inline-flex h-[54px] w-full items-center justify-center gap-2 rounded-2xl bg-primary text-[16px] font-bold text-black transition hover:opacity-90 active:scale-[0.99] disabled:opacity-40"
            >
              {claiming ? (
                <>
                  <Loader2 className="animate-spin" size={18} /> Claiming…
                </>
              ) : (
                <>Claim & start setup →</>
              )}
            </button>

            <p className="mt-5 text-[13px] text-text-muted">
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => router.push("/coaching/dashboard")}
                className="font-semibold text-primary underline-offset-4 hover:underline"
              >
                Sign in
              </button>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
