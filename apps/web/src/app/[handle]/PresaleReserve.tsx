"use client";

import { useEffect } from "react";
import { Check, Lock } from "lucide-react";

import { track } from "@/lib/analytics";
import { EmbeddedCoachingCheckout } from "./checkout/EmbeddedCoachingCheckout";
import {
  CoachBrandPanel,
  CoachRightPanel,
  formatMoney,
  type SocialLinks,
} from "./coachBrand";

export type PresaleReserveProps = {
  handle: string;
  coachId?: string | null;
  brandName: string;
  displayName?: string;
  motto?: string;
  bio?: string;
  specialties?: string[];
  certification?: string;
  profilePhotoUrl?: string | null;
  priceCents: number;
  currency?: string;
  /** ISO charge date — when Stripe auto-bills every reservation. */
  launchAt: string;
  socialLinks?: SocialLinks;
};

const RESERVE_FEATURES = [
  "Custom training program",
  "Weekly check-ins",
  "Form reviews on your lifts",
  "Direct message access",
];

function formatLaunch(iso: string): string | null {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  return t.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * Presale card-capture page. The buyer enters their card now to lock their spot;
 * Stripe charges nothing today and auto-bills the founding rate on the launch
 * date (subscription trial_end, set server-side from the coach's launch_at).
 * Reuses the live checkout surface — the backend turns it into a reservation
 * whenever the coach is in presale with a future launch date.
 */
export function PresaleReserve({
  handle,
  coachId,
  brandName,
  displayName,
  motto,
  bio,
  specialties = [],
  certification,
  profilePhotoUrl,
  priceCents,
  currency = "usd",
  launchAt,
  socialLinks = {},
}: PresaleReserveProps) {
  useEffect(() => {
    track("presale_reserve_viewed", { handle, coach_id: coachId });
  }, [handle, coachId]);

  const price = formatMoney(priceCents, currency);
  const when = formatLaunch(launchAt);

  return (
    <main className="flex min-h-screen w-full flex-col bg-bg lg:flex-row">
      <CoachBrandPanel
        brandName={brandName}
        displayName={displayName}
        motto={motto}
        bio={bio}
        specialties={specialties}
        certification={certification}
        profilePhotoUrl={profilePhotoUrl}
        socialLinks={socialLinks}
      />

      <CoachRightPanel>
        <div className="fo-presale-rise">
          <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-primary">
            Founding spots open
          </p>
          <h2
            className="mt-2 text-[30px] font-bold leading-[1.05] tracking-[-0.02em] text-text-primary sm:text-[34px]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Reserve your spot
          </h2>
          <p className="mt-3 text-[14.5px] leading-relaxed text-text-secondary">
            Enter your card to lock in the founding rate. You won&apos;t be charged
            today — billing starts {when ? `on ${when}` : "at launch"} and your
            coaching unlocks the moment it does.
          </p>

          {/* Founding-rate summary */}
          <div className="mt-6 rounded-2xl border border-primary/25 bg-linear-to-br from-primary/8 to-transparent p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[15px] font-semibold text-text-primary">
                  Monthly Coaching
                </p>
                <p className="mt-0.5 text-[13px] text-text-secondary">
                  Full online coaching in the FitFo app
                </p>
              </div>
              <div className="text-right">
                <span className="text-[30px] font-bold leading-none tracking-tight text-text-primary">
                  {price}
                </span>
                <span className="text-[13px] font-medium text-text-muted">/mo</span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-2.5 sm:grid-cols-2">
              {RESERVE_FEATURES.map((f) => (
                <div
                  key={f}
                  className="flex items-center gap-2 text-[13px] text-text-secondary"
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                    <Check size={11} strokeWidth={3} />
                  </span>
                  {f}
                </div>
              ))}
            </div>
          </div>

          <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-text-muted">
            <Lock size={13} />{" "}
            {when
              ? `$0 today · first charge ${when}`
              : "$0 today · charged at launch"}
          </p>

          {/* Card capture — backend treats this as a reservation in presale mode. */}
          <div className="mt-7">
            <EmbeddedCoachingCheckout handle={handle} coachId={coachId} />
          </div>
        </div>
      </CoachRightPanel>
    </main>
  );
}
