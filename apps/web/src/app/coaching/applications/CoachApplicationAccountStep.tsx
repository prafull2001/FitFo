"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Loader2, X as XIcon } from "lucide-react";

import {
  applicantCoachSignup,
  checkHandleAvailability,
  coachLogin,
  CoachingApiError,
  type HandleAvailability,
} from "@/lib/coachingApi";
import type { CoachApplicationAccountMode } from "@/lib/coachApplicationDraft";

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

const inputClass =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-[15px] text-[var(--text-primary)] outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--primary)]";

type AccountChoice = "create" | "login" | "guest";

export function CoachApplicationAccountStep({
  onComplete,
}: {
  onComplete: (result: {
    account_mode: CoachApplicationAccountMode;
    coach_handle?: string;
    coach_id?: string;
    handle_prefill?: string;
  }) => void;
}) {
  const [choice, setChoice] = useState<AccountChoice>("create");

  const [raw, setRaw] = useState("");
  const [availability, setAvailability] = useState<HandleAvailability | null>(null);
  const [checking, setChecking] = useState(false);
  const [claiming, setClaiming] = useState(false);

  const [loginId, setLoginId] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loggingIn, setLoggingIn] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const handle = localNormalize(raw);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (choice !== "create") return;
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
          if (res.handle === localNormalize(raw)) setAvailability(res);
        })
        .catch(() => setAvailability(null))
        .finally(() => setChecking(false));
    }, 400);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [choice, handle, raw]);

  const claim = useCallback(async () => {
    if (claiming || !availability?.available) return;
    setClaiming(true);
    setError(null);
    try {
      const res = await applicantCoachSignup(availability.handle);
      onComplete({
        account_mode: "account",
        coach_handle: res.handle,
        coach_id: res.coach.id,
        handle_prefill: `@${res.handle}`,
      });
    } catch (e) {
      setError(
        e instanceof CoachingApiError
          ? REASON_COPY[e.message] ?? "Couldn't create your coaching account."
          : "Couldn't create your coaching account.",
      );
      void checkHandleAvailability(handle).then(setAvailability).catch(() => undefined);
    } finally {
      setClaiming(false);
    }
  }, [availability, claiming, handle, onComplete]);

  const login = useCallback(async () => {
    if (loggingIn || !loginId.trim() || !loginPassword) return;
    setLoggingIn(true);
    setError(null);
    try {
      const coach = await coachLogin(loginId, loginPassword);
      onComplete({
        account_mode: "account",
        coach_handle: coach.handle ?? undefined,
        coach_id: coach.id,
        handle_prefill: coach.handle ? `@${coach.handle}` : undefined,
      });
    } catch (e) {
      setError(
        e instanceof CoachingApiError
          ? "Email/username or password didn't match."
          : "Couldn't sign in.",
      );
    } finally {
      setLoggingIn(false);
    }
  }, [loginId, loginPassword, loggingIn, onComplete]);

  const canClaim = Boolean(availability?.available) && !claiming;

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[var(--border-soft)] bg-[var(--surface-muted)] px-4 py-3 text-sm text-[var(--text-secondary)]">
        Set up your coaching account now so your sandbox demo, handle, and application
        all line up — or continue as a guest and we&apos;ll still save your answers locally.
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            { key: "create" as const, label: "Create account" },
            { key: "login" as const, label: "Sign in" },
            { key: "guest" as const, label: "Continue as guest" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => {
              setChoice(tab.key);
              setError(null);
            }}
            className={`rounded-full border px-4 py-2 text-[13px] font-semibold transition ${
              choice === tab.key
                ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--text-primary)]"
                : "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-secondary)] hover:border-[var(--text-muted)]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {choice === "create" ? (
        <div className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-6">
          <h2
            className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Claim your FitFo coaching handle
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            This becomes your public coaching page — you can finish profile setup after you&apos;re approved.
          </p>
          <div className="mt-5">
            <div
              className={`flex items-center overflow-hidden rounded-2xl border bg-[var(--surface-muted)] transition-colors ${
                availability && !availability.available && handle.length >= 3 && !checking
                  ? "border-red-500/50"
                  : canClaim
                    ? "border-[var(--primary)]"
                    : "border-[var(--border)] focus-within:border-[var(--primary)]/60"
              }`}
            >
              <span className="select-none py-3.5 pl-4 pr-0.5 text-[16px] font-medium text-[var(--text-muted)]">
                fitfo.app/
              </span>
              <input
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
                className="min-w-0 flex-1 bg-transparent py-3.5 pr-3 text-[16px] font-semibold text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]/40"
              />
              <span className="flex w-11 shrink-0 items-center justify-center">
                {checking ? (
                  <Loader2 className="animate-spin text-[var(--text-muted)]" size={18} />
                ) : canClaim ? (
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-black">
                    <Check size={14} strokeWidth={3} />
                  </span>
                ) : availability && !availability.available && handle.length >= 3 ? (
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-red-500/80 text-white">
                    <XIcon size={14} strokeWidth={3} />
                  </span>
                ) : null}
              </span>
            </div>
            <p className="mt-2 min-h-[20px] text-center text-[13px] text-[var(--text-muted)]">
              {canClaim
                ? `fitfo.app/${availability!.handle} is available`
                : availability && !availability.available && handle.length >= 3
                  ? REASON_COPY[availability.reason ?? "taken"] ?? "Try another."
                  : "Letters, numbers and dashes. At least 3 characters."}
            </p>
            <button
              type="button"
              disabled={!canClaim}
              onClick={() => void claim()}
              className="mt-4 w-full rounded-2xl bg-[var(--primary)] px-6 py-3.5 text-[15px] font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {claiming ? "Creating account…" : "Create coaching account →"}
            </button>
          </div>
        </div>
      ) : null}

      {choice === "login" ? (
        <div className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-6">
          <h2
            className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Sign in to your coaching account
          </h2>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Already started setup on FitFo? Pick up where you left off.
          </p>
          <div className="mt-5 space-y-4">
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-[var(--text-primary)]">Email or @handle</span>
              <input
                className={inputClass}
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="you@email.com or @handle"
                autoComplete="username"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-[var(--text-primary)]">Password</span>
              <input
                className={inputClass}
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                autoComplete="current-password"
              />
            </label>
            <button
              type="button"
              disabled={loggingIn || !loginId.trim() || !loginPassword}
              onClick={() => void login()}
              className="w-full rounded-2xl bg-[var(--primary)] px-6 py-3.5 text-[15px] font-semibold text-black transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loggingIn ? "Signing in…" : "Sign in →"}
            </button>
          </div>
        </div>
      ) : null}

      {choice === "guest" ? (
        <div className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-5 sm:p-6">
          <h2
            className="text-lg font-bold tracking-[-0.01em] text-[var(--text-primary)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Continue without an account
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            Your answers and sandbox preferences stay on this device. You can still submit an
            application — we&apos;ll ask for an email at the end for your intro call if you&apos;re accepted.
          </p>
          <button
            type="button"
            onClick={() => onComplete({ account_mode: "guest" })}
            className="mt-5 w-full rounded-2xl border border-[var(--border)] bg-[var(--surface-muted)] px-6 py-3.5 text-[15px] font-semibold text-[var(--text-primary)] transition hover:border-[var(--primary)]"
          >
            Continue as guest →
          </button>
        </div>
      ) : null}

      {error ? (
        <p className="rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-200">
          {error}
        </p>
      ) : null}
    </div>
  );
}
