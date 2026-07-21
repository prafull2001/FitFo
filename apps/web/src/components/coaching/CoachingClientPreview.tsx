"use client";

import type { CoachDisplayInput, CoachPublicProfileJson } from "@fitfo/coach-profile";

import type { CoachOnboarding } from "@/lib/coachingApi";

import { CoachDiscoverPreview } from "./CoachDiscoverPreview";

import type { LandingCopy } from "@/lib/landingCopy";

/** Live sales-page fields while editing in the dashboard (mirrors OnboardingSummary state). */
export type SalesPagePreviewDraft = {
  promise: string;
  idealClient: string;
  proofLine: string;
  specialties: string[];
  bestFor: string[];
  certifications: string[];
  yearsCoaching: string;
  yearsTraining: string;
  clientsHelped: string;
  instagram: string;
  tiktok: string;
  youtube: string;
  website: string;
  /** Cheapest tier — used for hero "from" pricing when multiple plans exist. */
  priceCents: number | null;
  /** Subscription / bundle price points shown on the sales page. */
  offers?: {
    id: string;
    name: string;
    amount_cents: number;
    offer_type?: "subscription" | "one_time";
    billing_interval?: "month" | "year";
    billing_interval_count?: number;
    duration_weeks?: number | null;
  }[];
  vslUrl?: string;
  landingCopy?: LandingCopy | null;
};

function numOrNull(v: string): number | null {
  const trimmed = v.trim();
  const n = Number(trimmed);
  return trimmed && Number.isFinite(n) ? n : null;
}

function trimOrUndef(v: string): string | undefined {
  const t = v.trim();
  return t || undefined;
}

function cleanList(items: string[] | undefined): string[] {
  return (items ?? []).map((s) => s.trim()).filter(Boolean);
}

/** Merge profile-tab fields + saved onboarding + in-progress sales-page edits for preview. */
export function buildCoachSettingsPreviewInput(options: {
  name: string;
  brandName: string;
  handle: string;
  bio: string;
  pitch: string;
  photoUrl: string | null;
  onboarding: CoachOnboarding | null;
  salesDraft: SalesPagePreviewDraft | null;
}): CoachDisplayInput {
  const pub = (options.onboarding?.coach_public_profile ?? {}) as CoachPublicProfileJson;
  const priv = options.onboarding?.coach_private_profile ?? {};
  const draft = options.salesDraft;

  const offers =
    options.onboarding?.offers && options.onboarding.offers.length
      ? options.onboarding.offers
      : options.onboarding?.coach_offer
        ? [options.onboarding.coach_offer]
        : [];
  const pricedCents = offers
    .map((o) => o.price_cents)
    .filter((n): n is number => typeof n === "number" && n > 0);
  const savedPriceCents =
    (pricedCents.length ? Math.min(...pricedCents) : null) ??
    options.onboarding?.offer_price_cents ??
    null;

  const socialLinks: NonNullable<CoachPublicProfileJson["social_links"]> = {};
  const instagram = draft?.instagram ?? pub.social_links?.instagram_url ?? "";
  const tiktok = draft?.tiktok ?? pub.social_links?.tiktok_url ?? "";
  const youtube = draft?.youtube ?? pub.social_links?.youtube_url ?? "";
  const website = draft?.website ?? pub.social_links?.website_url ?? "";
  if (instagram.trim()) socialLinks.instagram_url = instagram.trim();
  if (tiktok.trim()) socialLinks.tiktok_url = tiktok.trim();
  if (youtube.trim()) socialLinks.youtube_url = youtube.trim();
  if (website.trim()) socialLinks.website_url = website.trim();

  const specialties = draft
    ? cleanList(draft.specialties)
    : cleanList(pub.training_specialties) ||
      cleanList(options.onboarding?.specialties ?? undefined);
  const bestFor = draft
    ? cleanList(draft.bestFor)
    : cleanList(pub.best_for) || cleanList(options.onboarding?.best_for ?? undefined);

  const publicProfile: CoachPublicProfileJson = {
    display_name: trimOrUndef(options.name) || trimOrUndef(options.brandName),
    brand_name: trimOrUndef(options.brandName),
    handle: options.handle.replace(/^@/, "").trim() || undefined,
    profile_photo_url: options.photoUrl,
    bio: trimOrUndef(options.bio),
    one_line_promise:
      trimOrUndef(draft?.promise ?? "") ||
      trimOrUndef(pub.one_line_promise ?? "") ||
      trimOrUndef(options.pitch),
    ideal_client:
      trimOrUndef(draft?.idealClient ?? "") ||
      trimOrUndef(pub.ideal_client ?? "") ||
      trimOrUndef(options.onboarding?.ideal_client ?? ""),
    proof_line: trimOrUndef(draft?.proofLine ?? pub.proof_line ?? ""),
    training_specialties: specialties.length ? specialties : undefined,
    best_for: bestFor.length ? bestFor : undefined,
    certifications: draft
      ? cleanList(draft.certifications)
      : cleanList(pub.certifications),
    testimonials:
      cleanList(pub.testimonials) ||
      cleanList(options.onboarding?.testimonials ?? undefined),
    years_coaching: draft
      ? numOrNull(draft.yearsCoaching)
      : pub.years_coaching ?? null,
    years_training: draft
      ? numOrNull(draft.yearsTraining)
      : pub.years_training ?? null,
    clients_helped: draft
      ? numOrNull(draft.clientsHelped)
      : pub.clients_helped ?? null,
    show_not_best_for_publicly: pub.show_not_best_for_publicly,
    social_links: Object.keys(socialLinks).length ? socialLinks : undefined,
  };

  const notBestFor = Array.isArray(priv.not_best_for)
    ? priv.not_best_for
    : options.onboarding?.not_best_for ?? [];

  return {
    publicProfile,
    handle: options.handle,
    notBestFor,
    priceCents: draft?.priceCents ?? savedPriceCents,
    pricingModel: offers[0]?.pricing_model ?? null,
    workoutCount: 0,
    skipDefaultBestFor: true,
  };
}

type CoachingClientPreviewProps = {
  input: CoachDisplayInput;
};

/**
 * Phone mock that mirrors the mobile Discover coach profile so coaches see how
 * they appear in the app while editing their profile.
 */
export function CoachingClientPreview({ input }: CoachingClientPreviewProps) {
  return (
    <CoachDiscoverPreview
      framed
      headerLabel="Client preview"
      input={input}
    />
  );
}
