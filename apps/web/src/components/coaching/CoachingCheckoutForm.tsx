"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  CheckoutElementsProvider,
  ExpressCheckoutElement,
  PaymentElement,
  useCheckout,
} from "@stripe/react-stripe-js/checkout";
import {
  loadStripe,
  type Stripe,
  type Appearance,
  type StripeExpressCheckoutElementConfirmEvent,
} from "@stripe/stripe-js";

import { track, type CreatorContext } from "@/lib/analytics";
import { SITE_URL } from "@/lib/siteUrls";

const SATOSHI_FAMILY = "Satoshi, ui-sans-serif, system-ui, sans-serif";

function stripeFontOrigin(): string {
  if (typeof window !== "undefined") return window.location.origin;
  return SITE_URL.replace(/\/$/, "");
}

function stripeSatoshiFonts(origin: string) {
  return [
    {
      family: "Satoshi",
      src: `url(${origin}/fonts/Satoshi-Regular.ttf)`,
      weight: "400",
      style: "normal" as const,
      display: "swap" as const,
    },
    {
      family: "Satoshi",
      src: `url(${origin}/fonts/Satoshi-Medium.ttf)`,
      weight: "500",
      style: "normal" as const,
      display: "swap" as const,
    },
  ];
}

/**
 * FitFo-themed checkout form. The backend creates the Checkout Session in
 * `ui_mode: "custom"`, which hands us a client_secret but lets us render our
 * OWN payment UI — so the form matches FitFo (dark surface, orange button, our
 * type) instead of Stripe's stock embedded form. The session still completes as
 * `checkout.session.completed`, so the webhook / claim-code flow is unchanged.
 */

// Dark FitFo appearance applied to the Stripe Payment Element.
const APPEARANCE: Appearance = {
  theme: "night",
  labels: "floating",
  variables: {
    colorPrimary: "#FF5A14",
    colorBackground: "#15100c",
    colorText: "#F5F3F0",
    colorTextSecondary: "#A29E99",
    colorTextPlaceholder: "#6F6A65",
    colorDanger: "#F87171",
    fontFamily: SATOSHI_FAMILY,
    fontSizeBase: "15px",
    borderRadius: "12px",
    spacingUnit: "4px",
  },
  rules: {
    ".Input": {
      backgroundColor: "#1c1613",
      border: "1px solid rgba(255,255,255,0.08)",
      boxShadow: "none",
      padding: "12px 14px",
    },
    ".Input:focus": {
      border: "1px solid #FF5A14",
      boxShadow: "0 0 0 1px rgba(255,90,20,0.45)",
    },
    ".Input--invalid": {
      border: "1px solid #F87171",
    },
    ".Tab, .Block": {
      backgroundColor: "#1c1613",
      border: "1px solid rgba(255,255,255,0.08)",
      boxShadow: "none",
    },
    ".Tab:hover": {
      border: "1px solid rgba(255,255,255,0.18)",
    },
    ".Tab--selected": {
      backgroundColor: "#241a14",
      border: "1px solid #FF5A14",
      boxShadow: "0 0 0 1px rgba(255,90,20,0.45)",
    },
    ".Label": {
      color: "#A29E99",
      fontWeight: "500",
    },
    ".TermsText": {
      fontFamily: SATOSHI_FAMILY,
      fontSize: "12px",
      lineHeight: "1.45",
    },
    ".TermsLink": {
      fontFamily: SATOSHI_FAMILY,
    },
  },
};

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function isZeroDueToday(amount: string): boolean {
  return /^\$0(\.00)?$/.test(amount.trim());
}

function payButtonLabel(amount: string, presaleReserve?: boolean): string {
  if (presaleReserve) return "Reserve my spot ($0 today)";
  if (isZeroDueToday(amount)) return "Save card ($0 today)";
  return `Pay ${amount}`;
}

function isEmailLockedOnSessionError(message: string): boolean {
  return /customer_email|already set|cannot update the email/i.test(message);
}

/** Persist buyer email on the Checkout Session when it isn't locked yet. */
async function ensureSessionEmail(
  session: {
    customerDetails?: { email?: string | null } | null;
    updateEmail: (email: string) => Promise<{ type: string; error?: { message?: string } }>;
  },
  email: string,
): Promise<string | null> {
  const trimmed = email.trim();
  if (!trimmed) {
    return "Enter a valid email so we can send your access code.";
  }

  const existing = session.customerDetails?.email?.trim();
  if (existing && existing.toLowerCase() === trimmed.toLowerCase()) {
    return null;
  }

  const emailUpdate = await session.updateEmail(trimmed);
  if (emailUpdate.type === "error") {
    const msg = emailUpdate.error?.message || "";
    if (isEmailLockedOnSessionError(msg)) {
      return null;
    }
    return msg || "Enter a valid email so we can send your access code.";
  }
  return null;
}

type ConfirmArgs = {
  email?: string;
  expressCheckoutConfirmEvent?: StripeExpressCheckoutElementConfirmEvent;
};

async function confirmCheckout(
  session: {
    confirm: (args?: ConfirmArgs) => Promise<{ type: string; error?: { message?: string } }>;
  },
  args: ConfirmArgs,
): Promise<{ type: string; error?: { message?: string } }> {
  const result = await session.confirm(args);
  if (result.type === "error" && args.email) {
    const msg = result.error?.message || "";
    if (isEmailLockedOnSessionError(msg)) {
      const { email: _omit, ...rest } = args;
      return session.confirm(rest);
    }
  }
  return result;
}

function PaymentForm({
  analytics,
  presaleReserve,
  emailPrefilledOnSession = false,
}: {
  analytics: CreatorContext;
  presaleReserve?: {
    name: string;
    phone: string;
    email: string;
    onBeforeConfirm?: () => Promise<void>;
  };
  /** Set when the Checkout Session was created with customer_email already. */
  emailPrefilledOnSession?: boolean;
}) {
  const checkout = useCheckout();
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expressReady, setExpressReady] = useState(false);

  const contactReady = Boolean(
    presaleReserve &&
      presaleReserve.name.trim().length >= 2 &&
      presaleReserve.phone.trim().length >= 7 &&
      isValidEmail(presaleReserve.email),
  );

  if (checkout.type === "loading") {
    return (
      <div className="flex h-[420px] flex-col items-center justify-center gap-3 text-[14px] text-text-muted">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-border-soft border-t-primary" />
        Preparing secure checkout…
      </div>
    );
  }

  if (checkout.type === "error") {
    return (
      <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-5 text-[14px] text-red-300">
        {checkout.error.message || "Could not load checkout."}
      </div>
    );
  }

  const session = checkout.checkout;
  const amount = session.total.total.amount;

  // Apple Pay / Google Pay / Link via the Express Checkout Element. The buyer's
  // name/phone/email are already captured above (we gate the wallet on them), so
  // the wallet only handles the card — then we record the lead and confirm.
  const handleExpressConfirm = async (
    event: StripeExpressCheckoutElementConfirmEvent,
  ) => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    track("payment_submitted", {
      handle: analytics.handle,
      coach_id: analytics.coach_id,
    });
    try {
      if (presaleReserve?.onBeforeConfirm) {
        try {
          await presaleReserve.onBeforeConfirm();
        } catch {
          // Lead is also stamped by the Stripe webhook after the card saves.
        }
      }
      const expressEmail = presaleReserve ? presaleReserve.email.trim() : email.trim();
      if (!emailPrefilledOnSession) {
        const emailError = await ensureSessionEmail(session, expressEmail);
        if (emailError) {
          setError(emailError);
          setSubmitting(false);
          return;
        }
      }
      const result = await confirmCheckout(session, {
        expressCheckoutConfirmEvent: event,
        ...(emailPrefilledOnSession ? {} : { email: expressEmail || undefined }),
      });
      if (result.type === "error") {
        setError(result.error.message || "Payment could not be completed.");
        setSubmitting(false);
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Something went wrong completing your payment.",
      );
      setSubmitting(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    if (presaleReserve) {
      if (presaleReserve.name.trim().length < 2) {
        setError("Enter your name.");
        return;
      }
      if (presaleReserve.phone.trim().length < 7) {
        setError("Enter a valid phone number.");
        return;
      }
      if (!isValidEmail(presaleReserve.email)) {
        setError("Enter a valid email so we can send your access details.");
        return;
      }
    } else if (!isValidEmail(email)) {
      setError("Enter a valid email so we can send your access code.");
      return;
    }

    setSubmitting(true);
    setError(null);
    track("payment_submitted", {
      handle: analytics.handle,
      coach_id: analytics.coach_id,
    });
    try {
      if (presaleReserve?.onBeforeConfirm) {
        try {
          await presaleReserve.onBeforeConfirm();
        } catch {
          // Lead is also stamped by the Stripe webhook after the card saves.
        }
      }
      const confirmEmail = presaleReserve
        ? presaleReserve.email.trim()
        : email.trim();
      if (!emailPrefilledOnSession) {
        const emailError = await ensureSessionEmail(session, confirmEmail);
        if (emailError) {
          setError(emailError);
          setSubmitting(false);
          return;
        }
      }
      const result = await confirmCheckout(
        session,
        emailPrefilledOnSession ? {} : { email: confirmEmail },
      );
      if (result.type === "error") {
        setError(result.error.message || "Payment could not be completed.");
        setSubmitting(false);
      }
      // On success Stripe redirects to the session's return_url (the success
      // page), so there is nothing more to do here.
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Something went wrong completing your payment.",
      );
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      {!presaleReserve ? (
        <div className="grid gap-1.5">
          <label
            htmlFor="checkout-email"
            className="text-[12px] font-medium text-text-muted"
          >
            Email
          </label>
          <input
            id="checkout-email"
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
      ) : null}

      {presaleReserve && contactReady ? (
        <div className="grid gap-3">
          <ExpressCheckoutElement
            onConfirm={handleExpressConfirm}
            onReady={(e) => setExpressReady(Boolean(e.availablePaymentMethods))}
            onLoadError={() => setExpressReady(false)}
          />
          {expressReady ? (
            <div className="flex items-center gap-3 text-[12px] text-text-muted">
              <span className="h-px flex-1 bg-border-soft" />
              or pay with card
              <span className="h-px flex-1 bg-border-soft" />
            </div>
          ) : null}
        </div>
      ) : null}

      <PaymentElement options={{ layout: "tabs" }} />

      {error ? (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-[13px] text-red-300">
          {error}
        </div>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className={`group relative mt-1 flex h-[52px] w-full items-center justify-center overflow-hidden rounded-2xl px-6 text-[15px] font-bold tracking-[-0.01em] transition disabled:cursor-not-allowed disabled:opacity-50 ${
          presaleReserve
            ? "text-white hover:-translate-y-0.5"
            : "rounded-full bg-primary text-black hover:opacity-90 disabled:opacity-60"
        }`}
        style={
          presaleReserve
            ? {
                background: "#ff5a14",
                boxShadow: "0 12px 36px -12px rgba(255,90,20,.85)",
              }
            : undefined
        }
      >
        {presaleReserve ? (
          <span
            aria-hidden
            className="fo-presale-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/40"
          />
        ) : null}
        {submitting ? (
          <span
            className={`relative h-5 w-5 animate-spin rounded-full border-2 ${
              presaleReserve
                ? "border-white/30 border-t-white"
                : "border-black/30 border-t-black"
            }`}
          />
        ) : (
          <span className={presaleReserve ? "relative z-1" : undefined}>
            {payButtonLabel(amount, Boolean(presaleReserve))}
          </span>
        )}
      </button>

      {!presaleReserve ? (
        <p className="flex items-center justify-center gap-1.5 text-[12px] text-text-muted">
          <span aria-hidden>🔒</span> Payments are secure and encrypted
        </p>
      ) : null}
    </form>
  );
}

export function CoachingCheckoutForm({
  clientSecret,
  publishableKey,
  handle,
  coachId,
  presaleReserve,
  emailPrefilledOnSession = false,
}: {
  clientSecret: string;
  publishableKey: string;
  handle?: string | null;
  coachId?: string | null;
  presaleReserve?: {
    name: string;
    phone: string;
    email: string;
    onBeforeConfirm?: () => Promise<void>;
  };
  /** Checkout Session was created with customer_email (e.g. 2:1 presale modal). */
  emailPrefilledOnSession?: boolean;
}) {
  const stripePromise = useMemo(
    () => loadStripe(publishableKey),
    [publishableKey],
  );

  const elementsOptions = useMemo(() => {
    const origin = stripeFontOrigin();
    return {
      appearance: APPEARANCE,
      fonts: stripeSatoshiFonts(origin),
    };
  }, []);

  return (
    <CheckoutElementsProvider
      stripe={stripePromise as Promise<Stripe | null>}
      options={{ clientSecret, elementsOptions }}
    >
      <PaymentForm
        analytics={{ handle, coach_id: coachId }}
        presaleReserve={presaleReserve}
        emailPrefilledOnSession={emailPrefilledOnSession}
      />
    </CheckoutElementsProvider>
  );
}
