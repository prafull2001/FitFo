"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { joinPresale, startCoachingCheckout } from "@/lib/coachingApi";
import { track } from "@/lib/analytics";
import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";

/**
 * Presale card-reserve flow: name + phone + card in one form. Skips the FitFo
 * account chooser — new buyers get a claim code after the launch-day charge.
 */
export function PresaleReserveCheckout({
  handle,
  coachId,
  coachName,
}: {
  handle: string;
  coachId?: string | null;
  /** Coach (or community) name, used to make the reservation copy concrete. */
  coachName?: string | null;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
  } | null>(null);

  useEffect(() => {
    track("checkout_opened", { handle, coach_id: coachId });
    startCoachingCheckout(handle)
      .then((res) =>
        setSession({
          clientSecret: res.client_secret,
          publishableKey: res.publishable_key,
        }),
      )
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Could not start checkout."),
      )
      .finally(() => setLoading(false));
  }, [handle, coachId]);

  if (loading) {
    return (
      <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 text-[14px] text-text-muted">
        <Loader2 size={22} className="animate-spin text-primary" />
        Preparing secure checkout…
      </div>
    );
  }

  if (error || !session) {
    return (
      <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-[13px] text-red-300">
        {error || "Could not load checkout."}
      </div>
    );
  }

  const reservingFor = (coachName || "").trim();

  return (
    <div className="grid gap-4">
      <div className="rounded-xl border border-primary/25 bg-primary/8 px-4 py-3.5 text-[13px] leading-relaxed text-text-secondary">
        You&apos;re reserving a spot for{" "}
        <span className="font-semibold text-text-primary">
          {reservingFor ? `${reservingFor}'s` : "this"} coaching group
        </span>
        . Your FitFo account and onboarding instructions will be sent before
        launch.
      </div>

      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Your name"
        autoComplete="name"
        required
        autoFocus
        className="h-[52px] w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70"
      />
      <input
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        inputMode="tel"
        autoComplete="tel"
        placeholder="Phone number"
        required
        className="h-[52px] w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70"
      />
      <input
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        type="email"
        inputMode="email"
        autoComplete="email"
        placeholder="Email address"
        required
        className="h-[52px] w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70"
      />

      <CoachingCheckoutForm
        clientSecret={session.clientSecret}
        publishableKey={session.publishableKey}
        handle={handle}
        coachId={coachId}
        presaleReserve={{
          name,
          phone,
          email,
          onBeforeConfirm: async () => {
            await joinPresale({
              handle,
              name: name.trim(),
              phone: phone.trim(),
              email: email.trim(),
              source: "storefront_reserve",
            });
          },
        }}
      />

      <p className="text-center text-[12px] leading-relaxed text-text-muted">
        You can cancel anytime before launch by emailing{" "}
        <a
          href="mailto:support@fitfo.app"
          className="font-medium text-text-secondary underline-offset-2 hover:text-primary hover:underline"
        >
          support@fitfo.app
        </a>
        .
      </p>
    </div>
  );
}
