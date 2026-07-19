"use client";

import { Check } from "lucide-react";

import { CoachBrandPanel, CoachRightPanel, formatMoney, type SocialLinks } from "./coachBrand";
import { CoachVslPlayer } from "./CoachVslPlayer";
import { CoachingStickyBuy } from "./CoachingStickyBuy";
import { communityNameFor, duoPricingOutcomes, type CoachingDuo } from "./coachingDuos";
import {
  landingDiscountLabel,
  landingDiscountShortLabel,
  useLandingDiscount,
} from "@/hooks/useLandingDiscount";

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
  isDuo = false,
}: {
  firstName: string;
  specialties: string[];
  bestFor: string[];
  primaryResult?: string;
  isDuo?: boolean;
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
    "Nutrition tracking inside the FitFo app",
    isDuo ? "Weekly check-ins with your coaches" : `Weekly check-ins with ${firstName}`,
    isDuo ? "Message your coaches directly anytime" : `Message ${firstName} directly anytime`,
    isDuo ? "Two coaches in your corner" : fit,
  ];
}

function toCommunityVoice(motto?: string): string | undefined {
  if (!motto) return motto;
  return motto
    .replace(/\bI'm\b/gi, "We're")
    .replace(/\bI'll\b/gi, "We'll")
    .replace(/\bI've\b/gi, "We've")
    .replace(/\bI'd\b/gi, "We'd")
    .replace(/\bI\b/g, "We")
    .replace(/\bMy\b/g, "Our")
    .replace(/\bmy\b/g, "our")
    .replace(/\bme\b/g, "us")
    .replace(/\bmine\b/g, "ours");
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
  coachingDuo = null,
  vslVideoUrl = null,
  vslPoster = null,
  vslTitle = null,
  vslDurationLabel = null,
  vslCaption = null,
  vslAspectRatio = "16/9",
  liveRsvpEnabled = false,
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
  coachingDuo?: CoachingDuo | null;
  /** Optional sales/VSL video — only rendered when set. */
  vslVideoUrl?: string | null;
  vslPoster?: string | null;
  vslTitle?: string | null;
  vslDurationLabel?: string | null;
  vslCaption?: string | null;
  vslAspectRatio?: "16/9" | "9/16";
  /** Show sticky link to fitfo.app/<handle>/webinar. */
  liveRsvpEnabled?: boolean;
}) {
  const isDuo = Boolean(coachingDuo && coachingDuo.coaches.length >= 1);
  const duoLayout = coachingDuo?.layout ?? "equal";
  const duoPhotos = isDuo
    ? coachingDuo!.coaches.map((c) => ({ name: c.name, photoUrl: c.photoUrl }))
    : undefined;
  const communityName =
    isDuo && duoLayout === "equal" ? communityNameFor(coachingDuo!) : null;
  const heroName = communityName ?? brandName;
  // Only pluralize when both coaches share top billing (equal co-hosts).
  const heroMotto = communityName ? toCommunityVoice(motto) : motto;
  const firstName = (displayName || brandName).trim().split(/\s+/)[0] || brandName;
  const headlineName = communityName ?? firstName;
  const landingDiscount = useLandingDiscount(handle, priceCents);
  const isIntroWeek = Boolean(landingDiscount?.isIntroWeek);
  const displayPriceCents =
    landingDiscount && landingDiscount.discountedPriceCents > 0 && !isIntroWeek
      ? landingDiscount.discountedPriceCents
      : priceCents;
  const price = formatMoney(displayPriceCents, currency);
  const originalPrice =
    landingDiscount && !isIntroWeek ? formatMoney(priceCents, currency) : null;
  const benefits = isDuo
    ? [
        "Nutrition tracking inside the FitFo app",
        ...duoPricingOutcomes(coachingDuo),
      ]
    : buildBenefits({
        firstName,
        specialties,
        bestFor,
        primaryResult,
        isDuo: false,
      });

  return (
    <main className="flex min-h-screen w-full flex-col bg-bg pb-[calc(7rem+env(safe-area-inset-bottom))] lg:h-screen lg:flex-row lg:overflow-hidden lg:pb-0">
      <CoachBrandPanel
        brandName={heroName}
        displayName={communityName ? undefined : displayName}
        motto={heroMotto}
        bio={bio}
        specialties={specialties}
        certification={certification}
        profilePhotoUrl={profilePhotoUrl}
        socialLinks={socialLinks}
        duoPhotos={duoPhotos}
        duoLayout={duoLayout}
      />

      <CoachRightPanel fitViewport>
        <div className="fo-presale-rise">
          {/* Phone: video first. Desktop: copy first, video under the pitch. */}
          <div className="flex flex-col">
            <CoachVslPlayer
              url={vslVideoUrl}
              poster={vslPoster}
              title={vslTitle ?? undefined}
              durationLabel={vslDurationLabel}
              caption={vslCaption}
              aspectRatio={vslAspectRatio}
              className="order-1 mt-0 lg:order-2 lg:mt-7"
            />

            <div
              className={`order-2 lg:order-1 ${
                vslVideoUrl ? "mt-7 lg:mt-0" : ""
              }`}
            >
              <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-primary">
                {landingDiscount
                  ? `${landingDiscount.code} · ${landingDiscountShortLabel(landingDiscount)}`
                  : isDuo
                    ? "Coaching community"
                    : "Online coaching"}
              </p>
              <h2
                className="mt-2 text-[32px] font-bold leading-[1.04] tracking-[-0.02em] text-text-primary sm:text-[36px]"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {isDuo ? `Train with ${headlineName}.` : `Train with ${firstName}.`}
              </h2>
              <p className="mt-3 text-[14.5px] leading-relaxed text-text-secondary">
                {landingDiscount
                  ? `Your link locks in ${landingDiscountLabel(landingDiscount)}.`
                  : isDuo
                    ? coachingDuo?.tagline ||
                      "Custom programming and direct coaching from both coaches, inside the FitFo app."
                    : "Custom programming and direct coaching, inside the FitFo app."}
              </p>
            </div>
          </div>

          <div className="mt-7 flex items-baseline gap-2">
            {originalPrice ? (
              <span className="text-[20px] font-medium text-text-muted line-through">
                {originalPrice}
              </span>
            ) : null}
            <span
              className="text-[44px] font-bold leading-none tracking-[-0.03em] text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {price}
            </span>
            <span className="text-[15px] font-medium text-text-muted">/ month</span>
          </div>
          <p className="mt-1.5 text-[12.5px] text-text-muted">
            {landingDiscount
              ? `${landingDiscount.code} applied · cancel anytime`
              : "Cancel anytime · billed monthly"}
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
            <p className="mt-5 text-[12px] leading-relaxed text-text-muted">
              If you don&apos;t get a code, email{" "}
              <a
                href="mailto:support@fitfo.app"
                className="font-medium text-text-secondary underline-offset-2 hover:text-primary hover:underline"
              >
                support@fitfo.app
              </a>
              .
            </p>
          </div>
        </div>
      </CoachRightPanel>

      {/* Sticky buy bar pinned to the bottom on every screen size */}
      <CoachingStickyBuy
        handle={handle}
        coachId={coachId}
        brandName={heroName}
        priceCents={displayPriceCents}
        currency={currency}
        checkoutEnabled={checkoutEnabled}
        liveRsvpEnabled={liveRsvpEnabled}
      />
    </main>
  );
}
