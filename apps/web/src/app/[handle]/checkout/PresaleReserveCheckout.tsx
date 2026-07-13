"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { joinPresale, startCoachingCheckout } from "@/lib/coachingApi";
import { trackCheckoutStarted } from "@/lib/analytics";
import { readReferralCode } from "@/lib/referralTracking";
import { trackReferralFormStep } from "@/lib/referralSessionTracking";
import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";
import type { PresaleQuizQuestionId } from "@/lib/presaleAudienceQuiz";

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

/**
 * Presale card-reserve flow: name + phone + email, then card. Skips the FitFo
 * account chooser — new buyers get a claim code after the launch-day charge.
 */
export function PresaleReserveCheckout({
  handle,
  coachId,
  coachName,
  chargeNow = false,
  launchWhen = null,
  audienceQuiz,
  onBackToQuiz,
}: {
  handle: string;
  coachId?: string | null;
  /** Coach (or community) name, used to make the reservation copy concrete. */
  coachName?: string | null;
  chargeNow?: boolean;
  launchWhen?: string | null;
  audienceQuiz: Record<PresaleQuizQuestionId, string>;
  onBackToQuiz?: () => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
  } | null>(null);

  useEffect(() => {
    trackCheckoutStarted({ handle, coach_id: coachId, flow: "card_hold" });
  }, [handle, coachId]);

  const begin = async () => {
    if (starting) return;
    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    const trimmedEmail = email.trim();
    if (trimmedName.length < 2) {
      setError("Enter your name.");
      return;
    }
    if (trimmedPhone.length < 7) {
      setError("Enter a valid phone number.");
      return;
    }
    if (!isValidEmail(trimmedEmail)) {
      setError("Enter a valid email so we can send your access code.");
      return;
    }
    setStarting(true);
    setError(null);
    trackReferralFormStep(readReferralCode(), "checkout_start");
    try {
      // Record the lead before card entry. Webhook also stamps after save;
      // Embedded Checkout has no confirm hook, so we can't wait until pay.
      try {
        await joinPresale({
          handle,
          name: trimmedName,
          phone: trimmedPhone,
          email: trimmedEmail,
          source: "storefront_reserve",
          audience_quiz: audienceQuiz,
        });
      } catch {
        // Non-blocking — webhook still associates the lead after card save.
      }
      const res = await startCoachingCheckout(handle, { email: trimmedEmail });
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
          You&apos;re joining{" "}
          <span className="font-semibold text-text-primary">
            {reservingFor ? `${reservingFor}'s` : "this"} coaching group
          </span>
          . Charged today. Access unlocks right after checkout.
        </>
      ) : (
        <>
          You&apos;re reserving a spot for{" "}
          <span className="font-semibold text-text-primary">
            {reservingFor ? `${reservingFor}'s` : "this"} coaching group
          </span>
          . $0 today
          {launchWhen ? (
            <>
              {" "}
              — you&apos;re charged <span className="font-semibold text-text-primary">{launchWhen}</span>.
            </>
          ) : null}{" "}
          Your FitFo account and onboarding instructions will be sent before
          launch.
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
          cardHold={!chargeNow}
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
      <input
        value={phone}
        onChange={(e) => {
          setPhone(e.target.value);
          if (error) setError(null);
        }}
        onFocus={() => trackReferralFormStep(readReferralCode(), "phone_field")}
        inputMode="tel"
        autoComplete="tel"
        placeholder="Phone number"
        required
        aria-invalid={Boolean(error)}
        className={`h-[52px] w-full rounded-xl border bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition placeholder:text-text-muted/70 focus:ring-1 ${
          error
            ? "border-red-500/50 focus:border-red-400 focus:ring-red-400/35"
            : "border-border-soft focus:border-primary"
        }`}
      />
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
        ) : (
          "Save card · $0 today"
        )}
      </button>

      {supportNote}
    </form>
  );
}
