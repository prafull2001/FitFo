"use client";

import { wizardStateToPublicProfile } from "@fitfo/coach-profile";

import { CoachDiscoverPreview } from "./CoachDiscoverPreview";
import type { CoachOnboardingWizardState } from "./coachOnboardingShared";

export function CoachOnboardingPreview({ state }: { state: CoachOnboardingWizardState }) {
  const pub = state.publicProfile;
  const handle = pub.handle || "…";

  return (
    <CoachDiscoverPreview
      isDraft
      headerLabel="Live preview"
      headerUrl={`fitfo.app/${handle}`}
      input={{
        publicProfile: wizardStateToPublicProfile({
          publicProfile: pub,
          handle: pub.handle,
        }),
        handle: pub.handle,
        notBestFor: state.privateProfile.not_best_for,
        priceCents: state.offer.price_cents,
        pricingModel: state.offer.pricing_model,
        workoutCount: 0,
        skipDefaultBestFor: true,
      }}
    />
  );
}
