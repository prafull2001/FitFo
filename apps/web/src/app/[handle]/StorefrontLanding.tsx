import { Check } from "lucide-react";

import { CoachBrandPanel, CoachRightPanel, formatMoney, type SocialLinks } from "./coachBrand";
import { CoachingStickyBuy } from "./CoachingStickyBuy";

const STEPS = [
  "Check out securely.",
  "Open the FitFo app.",
  "Get your program and train.",
];

const PRIMARY_RESULT_VERB: Record<string, string> = {
  bodybuilding_prep: "prep for the stage",
  athletic_coach: "perform like an athlete",
  hybrid_training: "train hybrid",
  powerlifting: "get stronger on the platform",
  strength_coaching: "get stronger",
  fat_loss: "lose fat",
  general_fitness: "get fitter",
  build_muscle: "build muscle",
  lose_fat: "lose fat",
  get_stronger: "get stronger",
  stay_consistent: "stay consistent",
  athletic_performance: "perform better",
};

const MAIN_GOALS = new Set([
  "Bodybuilding",
  "Hybrid athlete",
  "Powerlifting",
  "Muscle growth",
  "Fat loss",
  "Strength",
  "Consistency",
]);
const EXPERIENCE_LEVELS = new Set([
  "Beginners",
  "Intermediate lifters",
  "Advanced lifters",
  "Any experience level",
  "All lifting levels",
]);

/**
 * Benefits written from the coach's own profile (name, specialty, who it's for)
 * so each storefront reads personal instead of boilerplate. Falls back to
 * sensible generics when a coach hasn't filled everything in.
 */
function buildBenefits({
  firstName,
  specialties,
  bestFor,
  primaryResult,
}: {
  firstName: string;
  specialties: string[];
  bestFor: string[];
  primaryResult?: string;
}): string[] {
  const spec = specialties[0];
  const goalVerb = primaryResult ? PRIMARY_RESULT_VERB[primaryResult] : undefined;

  const programming = spec
    ? `Custom ${spec.toLowerCase()} programming`
    : goalVerb
      ? `Programming designed to ${goalVerb}`
      : "Custom programming for your goals";

  const level = bestFor.find((b) => EXPERIENCE_LEVELS.has(b));
  const goal = bestFor.find((b) => MAIN_GOALS.has(b));
  const fit =
    level && goal
      ? `Built for ${level.toLowerCase()} chasing ${goal.toLowerCase()}`
      : level
        ? `Built for ${level.toLowerCase()}`
        : goal
          ? `Focused on ${goal.toLowerCase()}`
          : "Everything inside the FitFo app";

  return [
    programming,
    `Weekly check-ins with ${firstName}`,
    `Message ${firstName} directly anytime`,
    fit,
  ];
}

export function StorefrontLanding({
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
  checkoutEnabled,
  socialLinks = {},
  bestFor = [],
  primaryResult,
}: {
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
  checkoutEnabled: boolean;
  socialLinks?: SocialLinks;
  bestFor?: string[];
  primaryResult?: string;
}) {
  const firstName = (displayName || brandName).trim().split(/\s+/)[0] || brandName;
  const price = formatMoney(priceCents, currency);
  const benefits = buildBenefits({ firstName, specialties, bestFor, primaryResult });

  return (
    <main className="flex min-h-screen w-full flex-col bg-bg pb-[calc(7rem+env(safe-area-inset-bottom))] lg:h-screen lg:flex-row lg:overflow-hidden lg:pb-0">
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

      <CoachRightPanel fitViewport>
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
            Custom programming and direct coaching, inside the FitFo app.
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
            {benefits.map((b) => (
              <li key={b} className="flex items-start gap-3 text-[14px] text-text-secondary">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                  <Check size={13} strokeWidth={3} />
                </span>
                <span>{b}</span>
              </li>
            ))}
          </ul>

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

      {/* Sticky buy bar pinned to the bottom on every screen size */}
      <CoachingStickyBuy
        handle={handle}
        coachId={coachId}
        brandName={brandName}
        priceCents={priceCents}
        currency={currency}
        checkoutEnabled={checkoutEnabled}
      />
    </main>
  );
}
