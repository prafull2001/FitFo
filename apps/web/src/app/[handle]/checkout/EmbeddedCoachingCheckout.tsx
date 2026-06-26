"use client";

import { useEffect, useState } from "react";
import { KeyRound, Loader2 } from "lucide-react";

import { startCoachingCheckout } from "@/lib/coachingApi";
import { track } from "@/lib/analytics";
import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/**
 * Right-hand payment surface for the full-page checkout. Every buyer pays and
 * then receives a one-time access code (shown on the success page + emailed) to
 * redeem in the FitFo app — no FitFo login or account lookup at checkout.
 */
export function EmbeddedCoachingCheckout({
  handle,
  coachId,
}: {
  handle: string;
  coachId?: string | null;
}) {
  useEffect(() => {
    track("checkout_opened", { handle, coach_id: coachId });
  }, [handle, coachId]);

  const [email, setEmail] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
    buyerEmail: string;
  } | null>(null);

  const begin = async () => {
    if (starting) return;
    const trimmed = email.trim();
    if (!isValidEmail(trimmed)) {
      setError("Enter a valid email so we can send your access code.");
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const res = await startCoachingCheckout(handle, { email: trimmed });
      setSession({
        clientSecret: res.client_secret,
        publishableKey: res.publishable_key,
        buyerEmail: trimmed,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start checkout.");
    } finally {
      setStarting(false);
    }
  };

  if (session) {
    return (
      <div className="min-h-[420px]">
        <CoachingCheckoutForm
          clientSecret={session.clientSecret}
          publishableKey={session.publishableKey}
          handle={handle}
          coachId={coachId}
          buyerEmail={session.buyerEmail}
        />
      </div>
    );
  }

  return (
    <div className="min-h-[420px]">
      <div className="flex items-start gap-3 rounded-2xl border border-white/8 bg-[#1c1613] p-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <KeyRound size={18} />
        </span>
        <div>
          <p className="text-[14px] font-semibold text-text-primary">
            You&apos;ll get an access code
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            After you pay, we&apos;ll show a one-time access code (and email it to
            you). Download FitFo, create your account, and enter the code to
            unlock your coaching.
          </p>
        </div>
      </div>

      <div className="mt-5 grid gap-1.5">
        <label
          htmlFor="checkout-intro-email"
          className="text-[12px] font-medium text-text-muted"
        >
          Email
        </label>
        <input
          id="checkout-intro-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@email.com"
          className="h-[46px] rounded-xl border border-white/8 bg-[#1c1613] px-3.5 text-[15px] text-text-primary placeholder:text-text-muted outline-none transition-colors focus:border-primary focus:ring-1 focus:ring-primary/45"
        />
      </div>

      {error ? (
        <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-[13px] text-red-300">
          {error}
        </div>
      ) : null}

      <button
        type="button"
        disabled={starting}
        onClick={() => void begin()}
        className="mt-6 flex h-[52px] w-full items-center justify-center rounded-full bg-primary px-6 text-[16px] font-bold text-black transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {starting ? (
          <Loader2 size={20} className="animate-spin" />
        ) : (
          "Continue to payment"
        )}
      </button>
    </div>
  );
}
