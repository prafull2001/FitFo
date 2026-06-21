"use client";

import { Dumbbell } from "lucide-react";

import {
  labelForValue,
  formatPrice,
  pricingSuffix,
  CTA_OPTIONS,
  PRIMARY_RESULTS,
  type CoachOnboardingWizardState,
} from "./coachOnboardingShared";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

export function CoachOnboardingPreview({
  state,
  large = false,
}: {
  state: CoachOnboardingWizardState;
  large?: boolean;
}) {
  const pub = state.publicProfile;
  const offer = state.offer;
  const fitCheck = state.fitCheck;
  const isFree =
    offer.pricing_model === "free" || offer.pricing_model === "application";

  return (
    <div
      className={`mt-6 rounded-3xl border border-border-soft bg-surface ${large ? "p-6" : "p-5"}`}
    >
      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-primary">
        Public page preview
      </p>

      <div className="mt-4 flex items-start gap-3 border-b border-border-soft pb-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-soft text-sm font-bold">
          {pub.profile_photo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pub.profile_photo_url} alt="" className="h-full w-full object-cover" />
          ) : (
            initials(pub.display_name)
          )}
        </div>
        <div>
          <h3 className="text-lg font-bold text-text-primary">{pub.display_name}</h3>
          {pub.brand_name ? (
            <p className="text-[13px] text-text-muted">{pub.brand_name}</p>
          ) : null}
          <p className="mt-1 text-[14px] text-text-secondary">{pub.one_line_promise}</p>
          {pub.proof_line ? (
            <p className="mt-1 text-[13px] text-text-muted">{pub.proof_line}</p>
          ) : null}
        </div>
      </div>

      {pub.best_for?.length ? (
        <div className="mt-4">
          <p className="text-[13px] font-semibold text-text-primary">Best for</p>
          <p className="mt-1 text-[13px] text-text-muted">{pub.best_for.join(" · ")}</p>
        </div>
      ) : null}

      <div className="mt-4 flex gap-3 rounded-2xl border border-border-soft bg-surface-muted/50 p-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
          <Dumbbell size={18} />
        </span>
        <div>
          <p className="font-semibold text-text-primary">{offer.offer_name}</p>
          <p className="text-[12px] text-text-muted">
            {labelForValue(
              PRIMARY_RESULTS,
              pub.primary_result,
            )}
            {offer.offer_duration ? ` · ${offer.offer_duration}` : ""}
          </p>
          {offer.offer_description ? (
            <p className="mt-1 text-[13px] text-text-secondary">{offer.offer_description}</p>
          ) : null}
        </div>
      </div>

      {offer.includes?.length ? (
        <div className="mt-4">
          <p className="text-[13px] font-semibold text-text-primary">What&apos;s included</p>
          <ul className="mt-1 list-inside list-disc text-[13px] text-text-muted">
            {offer.includes.slice(0, 6).map((item) => (
              <li key={item}>{item}</li>
            ))}
            {offer.includes.length > 6 ? (
              <li>+{offer.includes.length - 6} more</li>
            ) : null}
          </ul>
        </div>
      ) : null}

      {fitCheck.enable_fit_check && fitCheck.selected_questions?.length ? (
        <div className="mt-4 rounded-xl border border-border-soft bg-surface-muted/40 p-3">
          <p className="text-[13px] font-semibold text-text-primary">Fit Check</p>
          <p className="mt-1 text-[12px] text-text-muted">
            {fitCheck.selected_questions.length} intake questions before joining
          </p>
        </div>
      ) : null}

      <div className="mt-4 flex items-center justify-between rounded-xl border border-primary/30 bg-primary/10 px-4 py-3">
        <div>
          <p className="text-[12px] text-text-muted">
            {isFree ? "Free" : formatPrice(offer.price_cents) + pricingSuffix(offer.pricing_model)}
          </p>
        </div>
        <span className="rounded-full bg-primary px-3 py-1.5 text-[12px] font-bold text-black">
          {labelForValue(CTA_OPTIONS, offer.cta_text)}
        </span>
      </div>
    </div>
  );
}
