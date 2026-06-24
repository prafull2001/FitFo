"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  CheckoutElementsProvider,
  PaymentElement,
  useCheckout,
} from "@stripe/react-stripe-js/checkout";
import { loadStripe, type Stripe, type Appearance } from "@stripe/stripe-js";

import { track, type CreatorContext } from "@/lib/analytics";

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
    fontFamily:
      'var(--font-sans), -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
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
  },
};

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function PaymentForm({ analytics }: { analytics: CreatorContext }) {
  const checkout = useCheckout();
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    if (!isValidEmail(email)) {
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
      const result = await session.confirm({ email: email.trim() });
      if (result.type === "error") {
        setError(result.error.message || "Payment could not be completed.");
        setSubmitting(false);
      }
      // On success Stripe redirects to the session's return_url (the success
      // page), so there is nothing more to do here.
    } catch {
      setError("Something went wrong completing your payment.");
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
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

      <PaymentElement options={{ layout: "tabs" }} />

      {error ? (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-[13px] text-red-300">
          {error}
        </div>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className="mt-1 flex h-[52px] w-full items-center justify-center rounded-full bg-primary px-6 text-[16px] font-bold text-black transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? (
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-black/30 border-t-black" />
        ) : (
          `Pay ${amount}`
        )}
      </button>

      <p className="flex items-center justify-center gap-1.5 text-[12px] text-text-muted">
        <span aria-hidden>🔒</span> Payments are secure and encrypted
      </p>
    </form>
  );
}

export function CoachingCheckoutForm({
  clientSecret,
  publishableKey,
  handle,
  coachId,
}: {
  clientSecret: string;
  publishableKey: string;
  handle?: string | null;
  coachId?: string | null;
}) {
  const stripePromise = useMemo(
    () => loadStripe(publishableKey),
    [publishableKey],
  );

  return (
    <CheckoutElementsProvider
      stripe={stripePromise as Promise<Stripe | null>}
      options={{ clientSecret, elementsOptions: { appearance: APPEARANCE } }}
    >
      <PaymentForm analytics={{ handle, coach_id: coachId }} />
    </CheckoutElementsProvider>
  );
}
