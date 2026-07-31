"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { KeyRound, Loader2 } from "lucide-react";

import { startCoachingCheckout } from "@/lib/coachingApi";
import {
  identifyCheckoutContact,
  trackApplyApplicationCompleted,
  trackApplyBasicsCompleted,
  trackCheckoutStarted,
} from "@/lib/analytics";
import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";
import { CaptureReferralParam } from "@/components/coaching/CaptureReferralParam";
import {
  readCommunityInviteCode,
  readDiscountCode,
  readReferralCode,
  saveDiscountCode,
} from "@/lib/referralTracking";
import { trackReferralFormStep } from "@/lib/referralSessionTracking";

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function readApplyQuiz(): Partial<Record<string, string>> | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const raw = window.sessionStorage.getItem("fitfo.jesse_apply_quiz");
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === "object" ? parsed : undefined;
  } catch {
    return undefined;
  }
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
  const searchParams = useSearchParams();
  const autoStarted = useRef(false);

  const prefillEmail = (searchParams.get("email") || "").trim();
  const prefillName = (searchParams.get("name") || "").trim();
  const prefillPhone = (searchParams.get("phone") || "").trim();
  const fromApply = searchParams.get("from_apply") === "1";
  const discountParam = (searchParams.get("discount") || "").trim();
  // Catalog offer id when the apply flow already picked a price tier (Nirv's
  // 3-month prepaid plan). Absent on every existing link, so those checkouts
  // keep resolving the coach's default priced offer exactly as before — and a
  // stale id falls back to that default inside startCoachingCheckout.
  const offerIdParam = (searchParams.get("offer_id") || "").trim();

  const [email, setEmail] = useState(prefillEmail);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
    sessionId?: string | null;
  } | null>(null);

  useEffect(() => {
    if (prefillEmail && !email) setEmail(prefillEmail);
  }, [prefillEmail, email]);

  useEffect(() => {
    if (discountParam) saveDiscountCode(discountParam);
  }, [discountParam]);

  const begin = async (overrideEmail?: string) => {
    if (starting) return;
    const trimmed = (overrideEmail || email).trim();
    if (!isValidEmail(trimmed)) {
      setError("Enter a valid email so we can send your access code.");
      return;
    }
    setStarting(true);
    setError(null);
    trackReferralFormStep(readReferralCode(), "checkout_start");
    try {
      const quiz = readApplyQuiz();
      const res = await startCoachingCheckout(handle, {
        email: trimmed,
        name: prefillName || undefined,
        phone: prefillPhone || undefined,
        audienceQuiz: quiz,
        referralCode: readReferralCode() ?? undefined,
        communityInviteCode: readCommunityInviteCode() ?? undefined,
        discountCode: readDiscountCode() ?? undefined,
        offerId: offerIdParam || undefined,
      });
      // Fire mid-funnel before checkout_started so ordered people counts work
      // when buyers arrive from the static apply flow (or land here cold).
      identifyCheckoutContact({
        email: trimmed,
        name: prefillName || null,
        phone: prefillPhone || null,
      });
      if (fromApply || quiz) {
        trackApplyBasicsCompleted({
          handle,
          source: handle,
          creator_slug: handle,
          coach_id: coachId,
          page: "creator_presale",
          offer: "creator",
          email: trimmed,
          name: prefillName || undefined,
        });
        trackApplyApplicationCompleted({
          handle,
          source: handle,
          creator_slug: handle,
          coach_id: coachId,
          page: "creator_presale",
          offer: "creator",
          ...(quiz || {}),
        });
      }
      trackCheckoutStarted({
        handle,
        source: handle,
        creator_slug: handle,
        coach_id: coachId,
        page: "creator_presale",
        offer: "creator",
        email: trimmed,
        ...(res.session_id
          ? {
              checkout_session_id: res.session_id,
              session_id: res.session_id,
            }
          : {}),
      });
      setSession({
        clientSecret: res.client_secret,
        publishableKey: res.publishable_key,
        sessionId: res.session_id ?? null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start checkout.");
    } finally {
      setStarting(false);
    }
  };

  useEffect(() => {
    if (!fromApply || autoStarted.current) return;
    const bootEmail = prefillEmail || email;
    if (!isValidEmail(bootEmail)) return;
    autoStarted.current = true;
    void begin(bootEmail);
    // Intentionally once when arriving from Jesse apply Yes → pay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromApply, prefillEmail]);

  if (session) {
    return (
      <CoachingCheckoutForm
        clientSecret={session.clientSecret}
        publishableKey={session.publishableKey}
        handle={handle}
        coachId={coachId}
        checkoutSessionId={session.sessionId}
        trackCheckoutOpen={false}
      />
    );
  }

  return (
    <div className="min-h-[420px]">
      <CaptureReferralParam />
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

      <form
        className="mt-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void begin();
        }}
      >
        <div className="grid gap-1.5">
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
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            onFocus={() => trackReferralFormStep(readReferralCode(), "email_field")}
            placeholder="you@email.com"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "checkout-intro-email-error" : undefined}
            className={`h-[46px] rounded-xl border bg-[#1c1613] px-3.5 text-[15px] text-text-primary placeholder:text-text-muted outline-none transition-colors focus:ring-1 ${
              error
                ? "border-red-500/50 focus:border-red-400 focus:ring-red-400/35"
                : "border-white/8 focus:border-primary focus:ring-primary/45"
            }`}
          />
          {error ? (
            <p
              id="checkout-intro-email-error"
              className="text-[13px] leading-relaxed text-red-300"
              role="alert"
            >
              {error}
            </p>
          ) : null}
        </div>

        <button
          type="submit"
          disabled={starting}
          className="mt-6 flex h-[52px] w-full items-center justify-center rounded-full bg-primary px-6 text-[16px] font-bold text-black transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {starting ? (
            <Loader2 size={20} className="animate-spin" />
          ) : (
            "Continue to payment"
          )}
        </button>
      </form>
    </div>
  );
}
