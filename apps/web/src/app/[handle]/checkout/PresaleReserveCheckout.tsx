"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { startCoachingCheckout } from "@/lib/coachingApi";
import {
  identifyCheckoutContact,
  trackCheckoutStarted,
  trackEmailPhoneCaptured,
  trackPresaleQuizCompleted,
} from "@/lib/analytics";
import {
  readCommunityInviteCode,
  readDiscountCode,
  readReferralCode,
} from "@/lib/referralTracking";
import { trackReferralFormStep } from "@/lib/referralSessionTracking";
import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";
import {
  CountryPicker,
  countryByCode,
  isValidE164,
  toE164,
} from "@/components/coaching/phoneInput";
import type { PresaleQuizQuestionId } from "@/lib/presaleAudienceQuiz";

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function formatDepositToday(depositCents: number): string {
  if (depositCents <= 0) return "$0 today";
  if (depositCents % 100 === 0) return `$${depositCents / 100} today`;
  return `$${(depositCents / 100).toFixed(2)} today`;
}

function formatDepositAmount(depositCents: number): string | null {
  if (depositCents <= 0) return null;
  if (depositCents % 100 === 0) return `$${depositCents / 100}`;
  return `$${(depositCents / 100).toFixed(2)}`;
}

/**
 * Storefront quiz → contact → pay flow. Skips the FitFo account chooser —
 * new buyers get a claim code after paying. chargeNow bills the monthly price
 * today; depositCents > 0 is the legacy early-access deposit path.
 */
export function PresaleReserveCheckout({
  handle,
  coachId,
  coachName,
  chargeNow = true,
  depositCents = 0,
  launchWhen = null,
  audienceQuiz,
  onBackToQuiz,
  offerId,
}: {
  handle: string;
  coachId?: string | null;
  /** Coach (or community) name, used to make the reservation copy concrete. */
  coachName?: string | null;
  /** When true (default), charge the monthly price today. */
  chargeNow?: boolean;
  /** Legacy deposit amount; unused when chargeNow. */
  depositCents?: number;
  launchWhen?: string | null;
  audienceQuiz?: Record<PresaleQuizQuestionId, string> | null;
  onBackToQuiz?: () => void;
  /** Selected catalog offer when the coach has multiple price points. */
  offerId?: string | null;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [countryCode, setCountryCode] = useState("US");
  const [countryOpen, setCountryOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
  } | null>(null);

  const todayLabel = formatDepositToday(depositCents);
  const depositAmountLabel = formatDepositAmount(depositCents);
  const country = countryByCode(countryCode);
  const phoneInvalid = Boolean(error?.toLowerCase().includes("phone"));

  useEffect(() => {
    trackCheckoutStarted({
      handle,
      coach_id: coachId,
      source: handle,
      flow: chargeNow || depositCents > 0 ? "paid" : "card_hold",
    });
  }, [handle, coachId, chargeNow, depositCents]);

  const begin = async () => {
    if (starting) return;
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    if (trimmedName.length < 2) {
      setError("Enter your name.");
      return;
    }
    const e164 = toE164(phone, country.dial);
    if (!isValidE164(e164)) {
      setError("Enter a valid phone number with country code.");
      return;
    }
    if (!isValidEmail(trimmedEmail)) {
      setError("Enter a valid email so we can send your access code.");
      return;
    }
    setStarting(true);
    setError(null);
    trackReferralFormStep(readReferralCode(), "checkout_start");
    identifyCheckoutContact({
      email: trimmedEmail,
      phone: e164,
      name: trimmedName,
    });
    trackEmailPhoneCaptured({
      handle,
      source: handle,
      coach_id: coachId,
      page: "creator_storefront",
    });
    if (audienceQuiz && Object.keys(audienceQuiz).length > 0) {
      trackPresaleQuizCompleted({
        handle,
        source: handle,
        coach_id: coachId,
        page: "creator_storefront",
        ...audienceQuiz,
      });
    }
    try {
      // Lead is created only after card save (webhook). Passing phone/name in
      // checkout metadata queues the launch-day Stripe subscription for everyone
      // who completes signup — no phone-only waitlist row without a card.
      // Phone is always stored as E.164 (+country + national number).
      const res = await startCoachingCheckout(handle, {
        email: trimmedEmail,
        phone: e164,
        name: trimmedName,
        audienceQuiz: audienceQuiz ?? undefined,
        referralCode: readReferralCode() ?? undefined,
        communityInviteCode: readCommunityInviteCode() ?? undefined,
        discountCode: readDiscountCode() ?? undefined,
        offerId: offerId?.trim() || undefined,
      });
      setSession({
        clientSecret: res.client_secret,
        publishableKey: res.publishable_key,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start checkout.");
    } finally {
      setStarting(false);
    }
  };

  const reservingFor = (coachName || "").trim();

  const infoBox = (
    <div className="rounded-xl border border-primary/25 bg-primary/8 px-4 py-3.5 text-[13px] leading-relaxed text-text-secondary">
      {chargeNow ? (
        <>
          Join{" "}
          <span className="font-semibold text-text-primary">
            {reservingFor ? `${reservingFor}'s` : "this"} coaching
          </span>
          . Charged today. Access right after checkout.
        </>
      ) : depositCents > 0 ? (
        <>
          {todayLabel} for{" "}
          <span className="font-semibold text-text-primary">
            {reservingFor ? `${reservingFor}'s` : "this"} coaching
          </span>
          {launchWhen ? (
            <>
              . Unlocks{" "}
              <span className="font-semibold text-text-primary">{launchWhen}</span>
              . Code emailed when you pay.
            </>
          ) : (
            <>. Code emailed when you pay.</>
          )}
        </>
      ) : (
        <>
          Reserve{" "}
          <span className="font-semibold text-text-primary">
            {reservingFor ? `${reservingFor}'s` : "this"} coaching
          </span>
          . {todayLabel}
          {launchWhen ? (
            <>
              . Charged{" "}
              <span className="font-semibold text-text-primary">{launchWhen}</span>.
            </>
          ) : null}{" "}
          Account details emailed before launch.
        </>
      )}
    </div>
  );

  const supportNote = (
    <p className="text-center text-[12px] leading-relaxed text-text-muted">
      {chargeNow ? (
        <>Cancel anytime from the FitFo app or email support@fitfo.app.</>
      ) : (
        <>
          You can cancel anytime before launch by emailing{" "}
          <a
            href="mailto:support@fitfo.app"
            className="font-medium text-text-secondary underline-offset-2 hover:text-primary hover:underline"
          >
            support@fitfo.app
          </a>
          .
        </>
      )}
    </p>
  );

  if (session) {
    return (
      <div className="grid gap-4">
        {infoBox}
        <CoachingCheckoutForm
          clientSecret={session.clientSecret}
          publishableKey={session.publishableKey}
          handle={handle}
          coachId={coachId}
          cardHold={!chargeNow && depositCents <= 0}
        />
        {supportNote}
      </div>
    );
  }

  return (
    <form
      className="grid gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void begin();
      }}
    >
      {onBackToQuiz ? (
        <button
          type="button"
          onClick={onBackToQuiz}
          className="text-left text-[13px] text-text-muted underline-offset-2 hover:text-text-secondary hover:underline"
        >
          ← Back to quiz
        </button>
      ) : null}
      {infoBox}

      <input
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          if (error) setError(null);
        }}
        onFocus={() => trackReferralFormStep(readReferralCode(), "name_field")}
        placeholder="Your name"
        autoComplete="name"
        required
        autoFocus
        aria-invalid={Boolean(error)}
        className={`h-[52px] w-full rounded-xl border bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition placeholder:text-text-muted/70 focus:ring-1 ${
          error
            ? "border-red-500/50 focus:border-red-400 focus:ring-red-400/35"
            : "border-border-soft focus:border-primary"
        }`}
      />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setCountryOpen(true)}
          aria-haspopup="dialog"
          aria-label={`Country: ${country.name} (+${country.dial})`}
          className={`flex h-[52px] shrink-0 items-center gap-1.5 rounded-xl border bg-surface-muted px-3.5 text-[15px] text-text-primary outline-none transition hover:bg-white/[0.06] focus:border-primary ${
            phoneInvalid ? "border-red-500/50" : "border-border-soft"
          }`}
        >
          <span className="text-[17px] leading-none">{country.flag}</span>
          <span className="font-medium">+{country.dial}</span>
          <span aria-hidden className="text-[9px] text-text-muted">
            ▼
          </span>
        </button>
        <input
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            if (error) setError(null);
          }}
          onFocus={() => trackReferralFormStep(readReferralCode(), "phone_field")}
          inputMode="tel"
          autoComplete="tel-national"
          placeholder="Phone number"
          required
          aria-invalid={phoneInvalid}
          className={`h-[52px] w-full flex-1 rounded-xl border bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition placeholder:text-text-muted/70 focus:ring-1 ${
            phoneInvalid
              ? "border-red-500/50 focus:border-red-400 focus:ring-red-400/35"
              : "border-border-soft focus:border-primary"
          }`}
        />
      </div>
      <input
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
          if (error) setError(null);
        }}
        onFocus={() => trackReferralFormStep(readReferralCode(), "email_field")}
        type="email"
        inputMode="email"
        autoComplete="email"
        placeholder="Email address"
        required
        aria-invalid={Boolean(error)}
        aria-describedby={error ? "presale-reserve-error" : undefined}
        className={`h-[52px] w-full rounded-xl border bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition placeholder:text-text-muted/70 focus:ring-1 ${
          error
            ? "border-red-500/50 focus:border-red-400 focus:ring-red-400/35"
            : "border-border-soft focus:border-primary"
        }`}
      />

      {error ? (
        <p
          id="presale-reserve-error"
          className="text-[13px] leading-relaxed text-red-300"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={starting}
        className="flex h-[52px] w-full items-center justify-center rounded-full bg-primary px-6 text-[16px] font-bold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {starting ? (
          <Loader2 size={20} className="animate-spin" />
        ) : chargeNow || !depositAmountLabel ? (
          "Join Coaching"
        ) : (
          `Pay ${depositAmountLabel}`
        )}
      </button>

      {supportNote}

      {countryOpen ? (
        <CountryPicker
          selected={country}
          onSelect={(code) => {
            setCountryCode(code);
            setCountryOpen(false);
            if (error) setError(null);
          }}
          onClose={() => setCountryOpen(false)}
        />
      ) : null}
    </form>
  );
}
