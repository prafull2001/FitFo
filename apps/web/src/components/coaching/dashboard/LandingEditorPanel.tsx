"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ExternalLink } from "lucide-react";

import { CoachMarketingLanding } from "@/components/coaching/CoachMarketingLanding";
import {
  fetchCoachOnboarding,
  type CoachOnboarding,
  type LinkedCreatorProfile,
} from "@/lib/coachingApi";
import { SITE_URL } from "@/lib/siteUrls";
import type { SalesPagePreviewDraft } from "../CoachingClientPreview";
import { OnboardingSummary } from "./ProfilePanel";
import { DASHBOARD } from "./dashboardTheme";

type LandingCoach = {
  id: string;
  name?: string | null;
  brand_name?: string | null;
  handle?: string | null;
  bio?: string | null;
  pitch?: string | null;
  photo_url?: string | null;
};

type LandingEditorPanelProps = {
  coach: LandingCoach;
  creator?: LinkedCreatorProfile | null;
  onBack: () => void;
  onSaved?: () => void;
};

const PREVIEW_SCALE = 0.5;

function coachField(v: unknown): string {
  if (v == null) return "";
  const s = String(v);
  return s === "—" ? "" : s;
}

/**
 * Full-page landing editor: offer/copy form on the left, live storefront
 * preview on the right.
 */
export function LandingEditorPanel({
  coach,
  creator = null,
  onBack,
  onSaved,
}: LandingEditorPanelProps) {
  const [onboarding, setOnboarding] = useState<CoachOnboarding | null>(null);
  const [draft, setDraft] = useState<SalesPagePreviewDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewHeight, setPreviewHeight] = useState(0);
  const previewContentRef = useRef<HTMLDivElement>(null);

  const handle = coachField(coach.handle).replace(/^@/, "") ||
    coachField(creator?.handle).replace(/^@/, "");
  const displayName =
    coachField(coach.name) || coachField(creator?.display_name) || "Coach";
  const brandName =
    coachField(coach.brand_name) || coachField(creator?.display_name) || displayName;
  const photoUrl =
    coachField(coach.photo_url) || coachField(creator?.avatar_url) || null;
  const liveUrl = handle
    ? `${SITE_URL.replace(/\/$/, "")}/${handle}`
    : null;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void fetchCoachOnboarding()
      .then((res) => {
        if (!cancelled) {
          setOnboarding(res.onboarding);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load landing.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const previewOffers = useMemo(() => {
    if (draft?.offers?.length) {
      return draft.offers.filter((o) => o.amount_cents > 0);
    }
    const offers = onboarding?.offers?.length
      ? onboarding.offers
      : onboarding?.coach_offer
        ? [onboarding.coach_offer]
        : [];
    return offers
      .filter((o) => (o.price_cents ?? 0) > 0)
      .map((o, i) => {
        const model = String(o.pricing_model || "").toLowerCase();
        const isBundle =
          model === "one_time" || model === "once" || model === "bundle";
        const weeksMatch = String(o.offer_duration || "").match(/(\d+)/);
        const weeks = weeksMatch ? Number(weeksMatch[1]) : null;
        const intervalCount =
          typeof o.billing_interval_count === "number" && o.billing_interval_count > 0
            ? o.billing_interval_count
            : model === "quarterly"
              ? 3
              : 1;
        return {
          id: (o.id || o.type || `plan_${i + 1}`).trim(),
          name: (o.name || o.offer_name || `Plan ${i + 1}`).trim(),
          amount_cents: o.price_cents as number,
          offer_type: isBundle ? ("one_time" as const) : ("subscription" as const),
          billing_interval: model === "yearly" || model === "year" ? ("year" as const) : ("month" as const),
          billing_interval_count: intervalCount,
          duration_weeks: weeks,
          duration_label: o.offer_duration?.trim() || null,
        };
      });
  }, [draft?.offers, onboarding]);

  const priceCents = useMemo(() => {
    if (previewOffers.length) {
      return Math.min(...previewOffers.map((o) => o.amount_cents));
    }
    if (draft?.priceCents && draft.priceCents > 0) return draft.priceCents;
    const cents = onboarding?.offer_price_cents ?? 0;
    return typeof cents === "number" && cents > 0 ? cents : 10000;
  }, [previewOffers, draft?.priceCents, onboarding?.offer_price_cents]);

  const motto =
    draft?.promise?.trim() ||
    onboarding?.coach_public_profile?.one_line_promise ||
    onboarding?.one_line_promise ||
    coachField(coach.pitch) ||
    null;

  const landingCopy =
    draft?.landingCopy ?? onboarding?.coach_public_profile?.landing_copy ?? null;

  const socialLinks = {
    instagram_url:
      draft?.instagram ||
      onboarding?.coach_public_profile?.social_links?.instagram_url,
    tiktok_url:
      draft?.tiktok || onboarding?.coach_public_profile?.social_links?.tiktok_url,
    youtube_url:
      draft?.youtube ||
      onboarding?.coach_public_profile?.social_links?.youtube_url,
    website_url:
      draft?.website ||
      onboarding?.coach_public_profile?.social_links?.website_url,
  };

  const specialties =
    draft?.specialties?.length
      ? draft.specialties
      : onboarding?.coach_public_profile?.training_specialties ??
        onboarding?.specialties ??
        [];

  const testimonials =
    landingCopy?.testimonials?.length
      ? landingCopy.testimonials
      : onboarding?.coach_public_profile?.testimonials ??
        onboarding?.testimonials ??
        [];

  const vslUrl =
    draft?.vslUrl ||
    onboarding?.coach_public_profile?.vsl_video_url ||
    null;

  const handleSaved = useCallback(() => {
    onSaved?.();
  }, [onSaved]);

  // CSS scale doesn't shrink layout height — measure real content and size the
  // scroll spacer so the whole landing is scrollable at preview scale.
  useEffect(() => {
    const el = previewContentRef.current;
    if (!el) return;
    const measure = () => setPreviewHeight(el.scrollHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [
    draft,
    onboarding,
    motto,
    priceCents,
    previewOffers,
    landingCopy,
    specialties,
    testimonials,
    vslUrl,
    photoUrl,
    brandName,
    displayName,
  ]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-6"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
      >
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-bold transition hover:bg-white/5"
            style={{
              borderColor: DASHBOARD.borderStrong,
              color: DASHBOARD.text,
              background: DASHBOARD.elevated,
            }}
          >
            <ArrowLeft size={14} />
            Profile
          </button>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-bold" style={{ color: DASHBOARD.text }}>
              Landing page
            </p>
            <p className="truncate text-[12px]" style={{ color: DASHBOARD.textMuted }}>
              {handle
                ? `Drop your sales video · fitfo.app/${handle}`
                : "Drop your sales video to get started"}
            </p>
          </div>
        </div>
        {liveUrl ? (
          <a
            href={liveUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-bold no-underline transition hover:bg-white/5"
            style={{
              borderColor: DASHBOARD.borderStrong,
              color: DASHBOARD.text,
            }}
          >
            <ExternalLink size={13} />
            View live
          </a>
        ) : null}
      </div>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(320px,420px)_1fr]">
        <div
          className="min-h-0 overflow-y-auto border-b px-4 py-5 sm:px-5 lg:border-b-0 lg:border-r"
          style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
        >
          {loading ? (
            <p className="text-[13px]" style={{ color: DASHBOARD.textMuted }}>
              Loading…
            </p>
          ) : error ? (
            <p className="text-[13px]" style={{ color: DASHBOARD.red }}>
              {error}
            </p>
          ) : onboarding ? (
            <OnboardingSummary
              handle={handle}
              onboarding={onboarding}
              onChange={setOnboarding}
              onPreviewDraftChange={setDraft}
              onSaved={handleSaved}
              variant="full"
            />
          ) : (
            <p className="text-[13px]" style={{ color: DASHBOARD.textMuted }}>
              Finish onboarding to edit your landing page.
            </p>
          )}
        </div>

        <div
          className="relative min-h-[480px] overflow-hidden lg:min-h-0"
          style={{ background: "#070608" }}
        >
          <div className="pointer-events-none absolute left-4 top-4 z-10 max-w-[240px] rounded-xl border border-white/10 bg-black/55 px-3 py-2 backdrop-blur-sm">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#a1a1aa]">
              Live preview
            </p>
            {!vslUrl ? (
              <p className="mt-1 text-[12px] leading-snug text-[#a1a1aa]">
                Upload a sales video on the left. It appears here right away.
              </p>
            ) : null}
          </div>
          <div className="h-full overflow-y-auto overflow-x-hidden overscroll-contain">
            <div
              className="relative w-full"
              style={{
                height: previewHeight > 0 ? previewHeight * PREVIEW_SCALE : "100%",
              }}
            >
              <div
                ref={previewContentRef}
                className="pointer-events-none absolute left-0 top-0 origin-top-left select-none"
                style={{
                  width: `${100 / PREVIEW_SCALE}%`,
                  transform: `scale(${PREVIEW_SCALE})`,
                }}
              >
                <CoachMarketingLanding
                  handle={handle || "coach"}
                  coachId={coach.id}
                  brandName={brandName}
                  displayName={displayName}
                  motto={motto ?? undefined}
                  bio={coachField(coach.bio) || undefined}
                  profilePhotoUrl={photoUrl}
                  priceCents={priceCents}
                  offers={previewOffers}
                  socialLinks={socialLinks}
                  vslVideoUrl={vslUrl}
                  vslPoster={photoUrl}
                  testimonials={testimonials.filter(Boolean)}
                  specialties={(specialties ?? []).filter(Boolean)}
                  landingCopy={landingCopy}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
