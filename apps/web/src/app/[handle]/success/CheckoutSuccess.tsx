"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Lock } from "lucide-react";

import { buildRedeemAppUrl } from "@/lib/siteUrls";

type Status =
  | {
      kind: "loading";
      reserve?: boolean;
      launchAt?: string | null;
      depositCents?: number;
    }
  | {
      kind: "reserved";
      launchAt?: string | null;
      depositCents?: number;
      code?: string;
    }
  | { kind: "linked" }
  | { kind: "code"; code: string }
  | { kind: "timeout"; reserve?: boolean }
  | { kind: "error" };

type PollResult = {
  ready: boolean;
  reserved?: boolean;
  reserved_pending?: boolean;
  launch_at?: string | null;
  deposit_cents?: number | null;
  claim_code?: string;
  community_access_code?: string;
  linked?: boolean;
  paid?: boolean;
};

type UsernameAvailability = "idle" | "checking" | "available" | "taken" | "error";

type UsernameAvailabilityResponse = {
  available?: boolean;
};

const STATUS_URL = "/api/coaching/checkout/status";
const ACCESS_EMAIL_URL = "/api/coaching/checkout/send-access-email";
const USERNAME_AVAILABILITY_URL = "/api/auth/username/availability";
const MAX_ATTEMPTS = 8;
const MAX_CONSECUTIVE_ERRORS = 3;
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_]{1,18}[a-z0-9])$/;

function normalizeUsername(value: string): string {
  return value
    .replace(/^@+/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 20);
}

function formatCode(code: string): string {
  if (code.length === 8) return `${code.slice(0, 4)}-${code.slice(4)}`;
  return code;
}

function formatLaunch(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  return t.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function CheckoutSuccess({
  handle,
  brandName,
  sessionId,
}: {
  handle: string;
  brandName: string;
  sessionId?: string;
}) {
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [isClaimingUsername, setIsClaimingUsername] = useState(false);
  const [username, setUsername] = useState("");
  const [usernameAvailability, setUsernameAvailability] =
    useState<UsernameAvailability>("idle");

  useEffect(() => {
    if (!sessionId) {
      setStatus({ kind: "error" });
      return;
    }

    let active = true;
    let attempts = 0;
    let consecutiveErrors = 0;
    let sawReservePending = false;

    const applyPollResult = async (data: PollResult): Promise<boolean> => {
      if (data.reserved_pending) sawReservePending = true;

      if (data.reserved && data.ready) {
        if (active)
          setStatus({
            kind: "reserved",
            launchAt: data.launch_at,
            depositCents: data.deposit_cents ?? 0,
            code: data.community_access_code,
          });
        return true;
      }

      if (data.ready && data.linked) {
        if (active) setStatus({ kind: "linked" });
        return true;
      }

      if (data.ready && data.claim_code) {
        if (active) setStatus({ kind: "code", code: data.claim_code });
        return true;
      }

      if (data.ready && data.paid) {
        const fallback = await requestAccessEmail();
        if (active && fallback?.ready && fallback.claim_code) {
          setStatus({ kind: "code", code: fallback.claim_code });
          return true;
        }
        if (active && fallback?.ready && fallback.reserved) {
          setStatus({
            kind: "reserved",
            launchAt: fallback.launch_at,
            depositCents: fallback.deposit_cents ?? 0,
            code: fallback.community_access_code,
          });
          return true;
        }
        if (active && fallback?.ready && fallback.linked) {
          setStatus({ kind: "linked" });
          return true;
        }
        if (active) setStatus({ kind: "timeout", reserve: sawReservePending });
        return true;
      }

      if (active) {
        setStatus({
          kind: "loading",
          reserve: sawReservePending,
          launchAt: data.launch_at,
        });
      }
      return false;
    };

    const requestAccessEmail = async () => {
      try {
        const res = await fetch(
          `${ACCESS_EMAIL_URL}?session_id=${encodeURIComponent(sessionId)}`,
          { method: "POST", cache: "no-store" },
        );
        if (!res.ok) return null;
        return (await res.json()) as PollResult & { ok?: boolean };
      } catch {
        return null;
      }
    };

    const poll = async () => {
      attempts += 1;
      try {
        const res = await fetch(
          `${STATUS_URL}?session_id=${encodeURIComponent(sessionId)}`,
          { cache: "no-store" },
        );
        if (res.ok) {
          consecutiveErrors = 0;
          const data = (await res.json()) as PollResult;
          if (await applyPollResult(data)) return;
        } else {
          consecutiveErrors += 1;
        }
      } catch {
        consecutiveErrors += 1;
      }

      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        const fallback = await requestAccessEmail();
        if (active && fallback?.ready && fallback.claim_code) {
          setStatus({ kind: "code", code: fallback.claim_code });
          return;
        }
        if (active && fallback?.ready && fallback.reserved) {
          setStatus({
            kind: "reserved",
            launchAt: fallback.launch_at,
            depositCents: fallback.deposit_cents ?? 0,
            code: fallback.community_access_code,
          });
          return;
        }
        if (active && fallback?.ready && fallback.linked) {
          setStatus({ kind: "linked" });
          return;
        }
        if (active) setStatus({ kind: "timeout", reserve: sawReservePending });
        return;
      }

      if (attempts >= MAX_ATTEMPTS) {
        const fallback = await requestAccessEmail();
        if (active && fallback?.ready && fallback.claim_code) {
          setStatus({ kind: "code", code: fallback.claim_code });
          return;
        }
        if (active && fallback?.ready && fallback.reserved) {
          setStatus({
            kind: "reserved",
            launchAt: fallback.launch_at,
            depositCents: fallback.deposit_cents ?? 0,
            code: fallback.community_access_code,
          });
          return;
        }
        if (active && fallback?.ready && fallback.linked) {
          setStatus({ kind: "linked" });
          return;
        }
        await requestAccessEmail();
        if (active) setStatus({ kind: "timeout", reserve: sawReservePending });
        return;
      }
      setTimeout(poll, 1000);
    };

    void poll();
    return () => {
      active = false;
    };
  }, [sessionId]);

  useEffect(() => {
    if (!isClaimingUsername || !USERNAME_RE.test(username)) {
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        const query = new URLSearchParams({ username });
        const response = await fetch(
          `${USERNAME_AVAILABILITY_URL}?${query.toString()}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!response.ok) {
          setUsernameAvailability("error");
          return;
        }
        const data = (await response.json()) as UsernameAvailabilityResponse;
        setUsernameAvailability(data.available ? "available" : "taken");
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          setUsernameAvailability("error");
        }
      }
    }, 350);

    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [isClaimingUsername, username]);

  const launchWhen = formatLaunch(
    status.kind === "reserved"
      ? status.launchAt
      : status.kind === "loading"
        ? status.launchAt
        : null,
  );

  if (status.kind === "reserved") {
    const depositCents = status.depositCents ?? 0;
    const accessCode = status.code?.trim() || "";
    const depositLabel =
      depositCents > 0
        ? depositCents % 100 === 0
          ? `$${depositCents / 100}`
          : `$${(depositCents / 100).toFixed(2)}`
        : null;
    return (
      <>
        <div className="fo-check-pop mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Lock size={26} strokeWidth={2.5} />
        </div>
        <h1
          className="mt-5 text-[24px] font-bold tracking-[-0.03em] text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {depositLabel ? "You're in — get started" : "You're locked in"}
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-text-secondary">
          {depositLabel ? (
            <>
              Early access with {brandName} is unlocked. We charged a {depositLabel}{" "}
              deposit today
              {launchWhen
                ? `, and full coaching starts ${launchWhen}`
                : ""}.
            </>
          ) : (
            <>
              Your spot with {brandName} is reserved. Your card is saved at the
              founding rate
              {launchWhen ? ` and you won't be charged until ${launchWhen}` : ""}.
            </>
          )}
        </p>
        {accessCode ? (
          <div className="mt-6 rounded-2xl border border-primary/30 bg-primary/5 p-5 text-left">
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-text-muted">
              Get in now
            </p>
            <p className="mt-2 text-[13px] leading-relaxed text-text-secondary">
              {depositLabel
                ? `Use your access code in FitFo to get started today. Meet other founding members now${
                    launchWhen
                      ? ` — full coaching unlocks ${launchWhen}.`
                      : "."
                  }`
                : `Open FitFo now to meet other founding members. Your full coaching program unlocks${
                    launchWhen ? ` on ${launchWhen}` : " at launch"
                  }.`}
            </p>
            <p className="mt-4 select-all font-mono text-[24px] font-bold tracking-[0.16em] text-text-primary">
              {accessCode}
            </p>
            <a
              href={buildRedeemAppUrl(accessCode)}
              className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-full bg-primary px-6 text-[14px] font-semibold text-black"
            >
              Get started in FitFo
            </a>
          </div>
        ) : null}
        <div className="mt-6 rounded-2xl border border-primary/25 bg-primary/8 p-5 text-left">
          <p className="text-[12px] font-bold uppercase tracking-[0.14em] text-primary">
            What happens next
          </p>
          <ol className="mt-3 space-y-2.5 text-[13px] leading-relaxed text-text-secondary">
            <li>
              1.{" "}
              {accessCode
                ? "We emailed your access code — open FitFo and enter it to get in now."
                : "We'll email you a confirmation with your access code."}
            </li>
            <li>
              2. Get started in early access and meet other founding members.
            </li>
            <li>
              3. When coaching opens
              {launchWhen ? ` on ${launchWhen}` : ""}, your card is charged and your
              program unlocks automatically.
            </li>
          </ol>
        </div>
        <p className="mt-5 text-[12px] leading-relaxed text-text-muted">
          To cancel, email{" "}
          <a
            href="mailto:support@fitfo.app"
            className="font-medium text-text-secondary underline-offset-2 hover:text-primary hover:underline"
          >
            support@fitfo.app
          </a>
          .
        </p>
        <Link
          href={`/${handle}`}
          className="mt-6 inline-flex h-11 items-center justify-center rounded-2xl bg-primary px-6 text-[14px] font-bold text-white"
        >
          Back to {brandName}
        </Link>
      </>
    );
  }

  if (status.kind === "linked") {
    return (
      <>
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-2xl text-emerald-400">
          ✓
        </div>
        <h1 className="mt-5 text-[24px] font-bold tracking-[-0.03em] text-text-primary">
          You&apos;re in
        </h1>
        <div className="mt-6 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5 text-left">
          <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-emerald-300">
            You&apos;re all set
          </p>
          <p className="mt-2 text-[17px] font-bold text-text-primary">
            Coaching added to your FitFo account.
          </p>
          <p className="mt-2 text-[13px] leading-relaxed text-text-secondary">
            Open the FitFo app and head to{" "}
            <span className="font-semibold">Coaching</span>. No code needed.
          </p>
        </div>
        <Link
          href={`/${handle}`}
          className="mt-6 inline-flex h-11 items-center justify-center rounded-full bg-primary px-6 text-[14px] font-semibold text-black"
        >
          Back to {brandName}
        </Link>
      </>
    );
  }

  if (status.kind === "code") {
    if (isClaimingUsername) {
      const isValidUsername = USERNAME_RE.test(username);
      const canContinue =
        isValidUsername &&
        (usernameAvailability === "available" || usernameAvailability === "error");

      return (
        <>
          <button
            type="button"
            onClick={() => setIsClaimingUsername(false)}
            className="flex items-center gap-2 text-[13px] font-semibold text-text-secondary transition hover:text-text-primary"
          >
            <span aria-hidden="true">←</span> Back
          </button>
          <div className="mx-auto mt-2 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-[25px] font-bold text-primary">
            @
          </div>
          <h1 className="mt-5 text-[26px] font-bold tracking-[-0.03em] text-text-primary">
            Claim your username
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-text-secondary">
            Pick the name people will use to find you on FitFo. You can change it
            later.
          </p>

          <div className="mt-7 text-left">
            <label
              htmlFor="fitfo-username"
              className="text-[12px] font-bold uppercase tracking-[0.14em] text-text-muted"
            >
              Username
            </label>
            <div
              className={`mt-2 flex h-14 items-center rounded-2xl border bg-white/[0.04] px-4 transition ${
                usernameAvailability === "available"
                  ? "border-emerald-500/70"
                  : usernameAvailability === "taken"
                    ? "border-red-400/70"
                    : "border-border-soft focus-within:border-primary/70"
              }`}
            >
              <span className="mr-1 text-[17px] text-text-muted">@</span>
              <input
                id="fitfo-username"
                autoCapitalize="none"
                autoComplete="username"
                autoCorrect="off"
                autoFocus
                maxLength={20}
                onChange={(event) => {
                  const nextUsername = normalizeUsername(event.target.value);
                  setUsername(nextUsername);
                  setUsernameAvailability(
                    USERNAME_RE.test(nextUsername) ? "checking" : "idle",
                  );
                }}
                placeholder="yourname"
                spellCheck={false}
                value={username}
                className="min-w-0 flex-1 bg-transparent text-[17px] font-semibold text-text-primary outline-none placeholder:text-text-muted"
              />
              {usernameAvailability === "checking" ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
              ) : usernameAvailability === "available" ? (
                <span className="font-bold text-emerald-400">✓</span>
              ) : null}
            </div>
            <p
              aria-live="polite"
              className={`mt-2 min-h-5 text-[12px] ${
                usernameAvailability === "available"
                  ? "text-emerald-400"
                  : usernameAvailability === "taken"
                    ? "text-red-300"
                    : "text-text-muted"
              }`}
            >
              {usernameAvailability === "available"
                ? `@${username} is available.`
                : usernameAvailability === "taken"
                  ? "That username is already taken."
                  : usernameAvailability === "error"
                    ? "We’ll verify it one more time in the app."
                    : username.length > 0 && !isValidUsername
                      ? "Use 3–20 letters, numbers, or underscores. Don’t start or end with _."
                      : "3–20 characters. Letters, numbers, and underscores only."}
            </p>
          </div>

          {canContinue ? (
            <a
              href={buildRedeemAppUrl(status.code, username)}
              className="mt-6 inline-flex h-12 w-full items-center justify-center rounded-full bg-primary px-6 text-[15px] font-bold text-black"
            >
              Continue as @{username}
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="mt-6 inline-flex h-12 w-full cursor-not-allowed items-center justify-center rounded-full bg-white/10 px-6 text-[15px] font-bold text-text-muted"
            >
              Continue in FitFo
            </button>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-text-muted">
            Your username is saved to your account when you finish signing up in
            FitFo.
          </p>
          <Link
            href={`/${handle}`}
            className="mt-5 inline-flex h-11 items-center justify-center rounded-full border border-border-soft px-6 text-[14px] font-semibold text-text-secondary"
          >
            Back to {brandName}
          </Link>
        </>
      );
    }

    return (
      <>
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-2xl text-emerald-400">
          ✓
        </div>
        <h1 className="mt-5 text-[24px] font-bold tracking-[-0.03em] text-text-primary">
          You&apos;re in
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-text-secondary">
          Payment received. Use the access code below in the FitFo app to unlock your
          coaching.
        </p>
        <div className="mt-6 rounded-2xl border border-primary/30 bg-primary/5 p-5">
          <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-text-muted">
            Your access code
          </p>
          <p className="mt-2 select-all font-mono text-[28px] font-bold tracking-[0.2em] text-text-primary">
            {formatCode(status.code)}
          </p>
          <p className="mt-3 text-[13px] leading-relaxed text-text-secondary">
            Tap below to open FitFo and claim your access automatically. Or open
            the app, go to <span className="font-semibold">Coaching</span>, and
            enter this code.
          </p>
          <button
            type="button"
            onClick={() => {
              setUsernameAvailability(
                USERNAME_RE.test(username) ? "checking" : "idle",
              );
              setIsClaimingUsername(true);
            }}
            className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-full bg-primary px-6 text-[14px] font-semibold text-black"
          >
            Claim your username
          </button>
          <a
            href={buildRedeemAppUrl(status.code)}
            className="mt-3 inline-flex w-full items-center justify-center text-[12px] font-semibold text-text-muted underline-offset-4 hover:text-text-secondary hover:underline"
          >
            Skip for now and open FitFo
          </a>
        </div>
        <Link
          href={`/${handle}`}
          className="mt-4 inline-flex h-11 items-center justify-center rounded-full border border-border-soft px-6 text-[14px] font-semibold text-text-secondary"
        >
          Back to {brandName}
        </Link>
      </>
    );
  }

  if (status.kind === "timeout" || status.kind === "error") {
    const reserve = status.kind === "timeout" && status.reserve;
    return (
      <>
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Lock size={24} strokeWidth={2.5} />
        </div>
        <h1 className="mt-5 text-[24px] font-bold tracking-[-0.03em] text-text-primary">
          {reserve ? "Your spot is reserved" : "You're all set"}
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-text-secondary">
          {reserve
            ? `Your card is saved and your spot with ${brandName} is held. We'll email your confirmation and access details shortly.`
            : `Payment received. We'll email your access details shortly. If you don't see them, contact support@fitfo.app.`}
        </p>
        <p className="mt-5 text-[12px] leading-relaxed text-text-muted">
          Questions? Email{" "}
          <a
            href="mailto:support@fitfo.app"
            className="font-medium text-text-secondary underline-offset-2 hover:text-primary hover:underline"
          >
            support@fitfo.app
          </a>
          .
        </p>
        <Link
          href={`/${handle}`}
          className="mt-6 inline-flex h-11 items-center justify-center rounded-2xl bg-primary px-6 text-[14px] font-bold text-white"
        >
          Back to {brandName}
        </Link>
      </>
    );
  }

  const loadingReserve = status.kind === "loading" && status.reserve;

  return (
    <>
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary/15">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-primary/30 border-t-primary" />
      </div>
      <h1 className="mt-5 text-[24px] font-bold tracking-[-0.03em] text-text-primary">
        {loadingReserve ? "Saving your spot" : "Almost there"}
      </h1>
      <p className="mt-3 text-[15px] leading-relaxed text-text-secondary">
        {loadingReserve
          ? `Confirming your reservation with ${brandName}${launchWhen ? ` for ${launchWhen}` : ""}…`
          : "Confirming your payment…"}
      </p>
      
    </>
  );
}
