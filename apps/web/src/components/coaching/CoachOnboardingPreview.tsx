"use client";

import {
  DEFAULT_FIT_CHECK_QUESTIONS,
  PRIMARY_RESULTS,
  formatPrice,
  labelForValue,
  type CoachOnboardingWizardState,
} from "./coachOnboardingShared";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

export function CoachOnboardingPreview({ state }: { state: CoachOnboardingWizardState }) {
  const pub = state.publicProfile;
  const offer = state.offer;
  const fitCheck = state.fitCheck;

  const priceCents = offer.price_cents ?? 0;
  const priceLabel = priceCents > 0 ? `${formatPrice(priceCents)}/mo` : "Set your price";

  const stats: { num: string; label: string }[] = [];
  if (pub.years_coaching) stats.push({ num: `${pub.years_coaching}+`, label: "Years coaching" });
  if (pub.clients_helped) stats.push({ num: `${pub.clients_helped}+`, label: "Clients helped" });
  if (pub.years_training && stats.length < 3)
    stats.push({ num: `${pub.years_training}+`, label: "Years training" });

  const certs = (pub.certifications ?? []).filter((c) => c.trim());
  const testimonials = (pub.testimonials ?? []).filter((t) => t.trim());
  const primaryLabel = labelForValue(PRIMARY_RESULTS, pub.primary_result);
  const qCount = (
    fitCheck.selected_questions?.length
      ? fitCheck.selected_questions
      : DEFAULT_FIT_CHECK_QUESTIONS
  ).filter((q) => q.trim()).length;
  const handleDisplay = pub.brand_name || (pub.handle ? `@${pub.handle}` : "Your brand");

  const social = pub.social_links ?? {};
  const socialEntries = [
    social.instagram_url && "Instagram",
    social.tiktok_url && "TikTok",
    social.youtube_url && "YouTube",
    social.website_url && "Website",
  ].filter(Boolean) as string[];

  return (
    <div className="w-full max-w-[380px]">
      <div className="mb-4 flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
          Live preview
        </span>
        <span className="text-[11.5px] text-[#52525b]">
          fitfo.app/c/{pub.handle || "…"}
        </span>
      </div>

      <div className="overflow-hidden rounded-[22px] border border-white/[0.09] bg-gradient-to-b from-[#161619] to-[#0e0e10] shadow-[0_30px_70px_-30px_rgba(0,0,0,.9),inset_0_1px_0_rgba(255,255,255,.05)]">
        {/* Hero */}
        <div className="h-[74px] bg-gradient-to-br from-[rgba(255,122,60,.4)] to-[rgba(255,90,20,.15)]" />

        {/* Body */}
        <div className="-mt-[34px] px-[22px] pb-[22px]">
          {/* Avatar */}
          <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-[18px] border-[3px] border-[#0e0e10] bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] text-[22px] font-black text-[#1a0a02] shadow-[0_8px_20px_-6px_rgba(255,90,20,.5)]">
            {pub.profile_photo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={pub.profile_photo_url} alt="" className="h-full w-full object-cover" />
            ) : (
              initials(pub.display_name || "RO")
            )}
          </div>

          <p className="mt-3 text-[20px] font-extrabold leading-tight tracking-[-0.3px] text-white">
            {pub.display_name || "Your name"}
          </p>
          <p className="mt-0.5 text-[13px] text-[#71717a]">{handleDisplay}</p>
          <p
            className={`mt-3 text-[15px] font-medium leading-relaxed ${
              pub.one_line_promise ? "text-[#e4e4e7]" : "text-[#52525b]"
            }`}
          >
            {pub.one_line_promise || "Your one-line promise will appear here as you type it."}
          </p>

          {/* Price */}
          <div className="mt-3 inline-flex items-baseline gap-1.5 rounded-full border border-[rgba(255,90,20,.28)] bg-[rgba(255,90,20,.1)] px-3.5 py-1.5">
            <span className="text-[18px] font-black leading-none text-white">
              {priceCents > 0 ? formatPrice(priceCents) : "Set price"}
            </span>
            {priceCents > 0 && (
              <span className="text-[12px] font-semibold text-[#ff8a4d]">/ month</span>
            )}
          </div>

          {/* Stats */}
          {stats.length > 0 && (
            <div className="mt-4 flex gap-2.5">
              {stats.map((st) => (
                <div
                  key={st.label}
                  className="flex flex-1 flex-col items-center rounded-[12px] border border-white/[0.07] bg-white/[0.04] px-2 py-3 text-center"
                >
                  <span className="text-[19px] font-black text-[#ff8a4d]">{st.num}</span>
                  <span className="mt-0.5 text-[10.5px] leading-tight text-[#71717a]">
                    {st.label}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Specialties */}
          {(pub.training_specialties?.length ?? 0) > 0 && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {pub.training_specialties!.map((sp) => (
                <span
                  key={sp}
                  className="rounded-full border border-white/[0.09] bg-white/[0.06] px-3 py-1 text-[12px] font-semibold text-[#d4d4d8]"
                >
                  {sp}
                </span>
              ))}
            </div>
          )}

          {/* Certs */}
          {certs.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {certs.map((ct) => (
                <span
                  key={ct}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(255,90,20,.28)] bg-[rgba(255,90,20,.1)] px-3 py-1 text-[12px] font-bold text-[#ff8a4d]"
                >
                  <span className="text-[11px]">🏅</span>
                  {ct}
                </span>
              ))}
            </div>
          )}

          {/* Best for */}
          {(pub.best_for?.length ?? 0) > 0 && (
            <div className="mt-4 border-t border-white/[0.07] pt-4">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[#52525b]">
                Best for
              </p>
              <div className="flex flex-col gap-1.5">
                {pub.best_for!.slice(0, 4).map((b) => (
                  <div key={b} className="flex items-center gap-2 text-[13.5px] text-[#d4d4d8]">
                    <span className="font-bold text-primary">✓</span>
                    {b}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Proof line */}
          {pub.proof_line?.trim() && (
            <p className="mt-3 text-[11.5px] font-semibold uppercase tracking-[0.1em] text-[#ff8a4d]">
              {pub.proof_line}
            </p>
          )}

          {/* Social links */}
          {socialEntries.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {socialEntries.map((name) => (
                <span
                  key={name}
                  className="rounded-full border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#a1a1aa]"
                >
                  {name}
                </span>
              ))}
            </div>
          )}

          {/* Ideal client */}
          {pub.ideal_client?.trim() && (
            <div className="mt-4 border-t border-white/[0.07] pt-4">
              <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.1em] text-[#52525b]">
                Who this is for
              </p>
              <p className="text-[13px] leading-snug text-[#d4d4d8]">
                {pub.ideal_client}
              </p>
            </div>
          )}

          {/* Requirements */}
          {pub.client_requirements?.trim() && (
            <div className="mt-3.5 flex gap-2.5 rounded-[13px] border border-white/[0.08] bg-white/[0.03] p-3">
              <span className="shrink-0 text-sm">📋</span>
              <div>
                <p className="mb-0.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#52525b]">
                  Requirements
                </p>
                <p className="text-[13px] leading-snug text-[#d4d4d8]">
                  {pub.client_requirements}
                </p>
              </div>
            </div>
          )}

          {/* Testimonials */}
          {testimonials.length > 0 && (
            <div className="mt-4 border-t border-white/[0.07] pt-4">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[#52525b]">
                What clients say
              </p>
              <div className="flex flex-col gap-2">
                {testimonials.slice(0, 3).map((t, i) => (
                  <p
                    key={i}
                    className="rounded-[10px] border border-white/[0.06] bg-white/[0.03] px-3 py-2.5 text-[12.5px] italic leading-snug text-[#a1a1aa]"
                  >
                    &ldquo;{t}&rdquo;
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* Coaching card */}
          <div className="mt-4 rounded-[16px] border border-white/[0.08] bg-white/[0.03] p-[15px]">
            <p className="text-[14.5px] font-bold text-white">
              FitFo Coaching
            </p>
            <p className="mt-1 text-[12.5px] leading-snug text-[#a1a1aa]">
              Personalized programming, check-ins, and direct access — delivered in the FitFo app.
            </p>
            {primaryLabel && (
              <p className="mt-1.5 text-[11.5px] font-semibold text-[#ff8a4d]">
                Focus: {primaryLabel}
              </p>
            )}
          </div>

          {/* Fit Check badge */}
          {fitCheck.enable_fit_check && (
            <div className="mt-3 rounded-[14px] border border-[rgba(255,90,20,.2)] bg-[rgba(255,90,20,.06)] px-[15px] py-[13px]">
              <p className="text-[13px] font-bold text-[#ff8a4d]">Fit Check</p>
              <p className="mt-0.5 text-[12px] text-[#a1a1aa]">
                {qCount} intake questions before joining
              </p>
            </div>
          )}

          {/* Price + CTA */}
          <div className="mt-4">
            <button
              type="button"
              className="flex w-full items-center justify-center gap-2.5 rounded-[12px] border-none bg-gradient-to-br from-[#ff7a3c] to-[#ff5a14] px-5 py-3.5 text-[14px] font-extrabold text-[#1a0a02] shadow-[0_8px_20px_-8px_rgba(255,90,20,.6)]"
            >
              Get coaching · {priceLabel}
            </button>
          </div>
        </div>
      </div>

      <p className="mt-3.5 text-center text-[11.5px] text-[#3f3f46]">
        This is exactly what clients will see.
      </p>
    </div>
  );
}
