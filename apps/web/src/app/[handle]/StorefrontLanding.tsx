import Link from "next/link";
import { Check } from "lucide-react";

import { CoachBrandPanel, CoachRightPanel, formatMoney, type SocialLinks } from "./coachBrand";
import { CoachingStickyBuy } from "./CoachingStickyBuy";

const BENEFITS = [
  "Personalized programming built for your goals",
  "Regular check-ins and progress tracking",
  "Direct messaging with your coach",
  "Everything delivered inside the FitFo app",
];

const STEPS = [
  "Choose a plan and check out securely.",
  "Create your account and open the FitFo app.",
  "Get your program, log workouts, submit check-ins, and message your coach.",
];

export function StorefrontLanding({
  handle,
  brandName,
  displayName,
  motto,
  bio,
  specialties = [],
  certification,
  profilePhotoUrl,
  priceCents,
  currency = "usd",
  checkoutEnabled,
  socialLinks = {},
}: {
  handle: string;
  brandName: string;
  displayName?: string;
  motto?: string;
  bio?: string;
  specialties?: string[];
  certification?: string;
  profilePhotoUrl?: string | null;
  priceCents: number;
  currency?: string;
  checkoutEnabled: boolean;
  socialLinks?: SocialLinks;
}) {
  const firstName = (displayName || brandName).trim().split(/\s+/)[0] || brandName;
  const price = formatMoney(priceCents, currency);

  return (
    <main className="flex min-h-screen w-full flex-col bg-bg pb-24 lg:flex-row lg:pb-0">
      <CoachBrandPanel
        brandName={brandName}
        displayName={displayName}
        motto={motto}
        bio={bio}
        specialties={specialties}
        certification={certification}
        profilePhotoUrl={profilePhotoUrl}
        socialLinks={socialLinks}
        badgeLabel="Now enrolling"
        badgeTone="emerald"
      />

      <CoachRightPanel>
        <div className="fo-presale-rise">
          <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-primary">
            Online coaching
          </p>
          <h2
            className="mt-2 text-[32px] font-bold leading-[1.04] tracking-[-0.02em] text-text-primary sm:text-[36px]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Train with {firstName}.
          </h2>
          <p className="mt-3 text-[14.5px] leading-relaxed text-text-secondary">
            Personalized programming, weekly accountability, and direct access to your
            coach — all inside the FitFo app.
          </p>

          <div className="mt-7 flex items-baseline gap-2">
            <span
              className="text-[44px] font-bold leading-none tracking-[-0.03em] text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {price}
            </span>
            <span className="text-[15px] font-medium text-text-muted">/ month</span>
          </div>
          <p className="mt-1.5 text-[12.5px] text-text-muted">
            Cancel anytime · billed monthly
          </p>

          <ul className="mt-7 grid gap-3">
            {BENEFITS.map((b) => (
              <li key={b} className="flex items-start gap-3 text-[14px] text-text-secondary">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                  <Check size={13} strokeWidth={3} />
                </span>
                <span>{b}</span>
              </li>
            ))}
          </ul>

          {checkoutEnabled ? (
            <Link
              href={`/${handle}/checkout`}
              className="mt-7 flex h-[56px] w-full items-center justify-center rounded-full bg-primary px-6 text-[16px] font-bold text-black shadow-[0_10px_36px_-8px_rgba(255,90,20,0.75)] transition hover:opacity-90"
            >
              Get coaching
            </Link>
          ) : (
            <button
              type="button"
              disabled
              className="mt-7 flex h-[56px] w-full items-center justify-center rounded-full bg-primary px-6 text-[16px] font-bold text-black opacity-40"
            >
              Checkout coming soon
            </button>
          )}
          <p className="mt-3 flex items-center justify-center gap-1.5 text-[12.5px] text-text-muted">
            <span aria-hidden>🔒</span> Secure checkout powered by Stripe
          </p>

          <div className="mt-9 border-t border-border-soft pt-7">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
              How it works
            </p>
            <ol className="mt-4 grid gap-4">
              {STEPS.map((step, i) => (
                <li
                  key={step}
                  className="fo-presale-rise flex gap-3.5"
                  style={{ animationDelay: `${0.12 + i * 0.08}s` }}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-[12px] font-bold text-primary">
                    {i + 1}
                  </span>
                  <p className="pt-0.5 text-[14px] leading-relaxed text-text-secondary">
                    {step}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </CoachRightPanel>

      {/* Mobile-only sticky buy bar (the right panel CTA covers desktop) */}
      <div className="lg:hidden">
        <CoachingStickyBuy
          handle={handle}
          brandName={brandName}
          priceCents={priceCents}
          currency={currency}
          checkoutEnabled={checkoutEnabled}
        />
      </div>
    </main>
  );
}
