import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { fetchStorefront, type CoachStorefront } from "@/lib/coachingApi";
import { TrackLandingPageOpened } from "@/components/analytics/TrackLandingPageOpened";
import { CaptureReferralParam } from "@/components/coaching/CaptureReferralParam";
import { CoachMarketingLanding } from "@/components/coaching/CoachMarketingLanding";
import { CoachingStickyBuy } from "./CoachingStickyBuy";
import { PresaleLanding } from "./PresaleLanding";
import { bundledCreatorsFor } from "./creatorBundles";
import {
  coachingDuoFor,
  communityNameFor,
  normalizeStoredDuo,
} from "./coachingDuos";
import { resolveVslProps } from "./vslOverrides";

// Static routes (/admin, /coaching, /app, …) always win over this dynamic
// segment in Next.js. This set is a fast-path 404 for asset-ish paths that
// could otherwise hit the API needlessly.
const RESERVED = new Set([
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
  "well-known",
]);

async function load(handle: string): Promise<CoachStorefront | null> {
  if (RESERVED.has(handle.toLowerCase())) return null;
  try {
    return await fetchStorefront(handle);
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ handle: string }>;
}): Promise<Metadata> {
  const { handle } = await params;
  const store = await load(handle);
  if (!store) return { title: "Not found", robots: { index: false } };

  const profile = store.public_profile;
  // Community (equal co-host) pages bill both coaches by name in the hero, so
  // the tab/share title should match — e.g. "Suraj & Justin Coaching".
  const duo =
    normalizeStoredDuo(store.coaching_duo, store.coach_id) ??
    coachingDuoFor(handle);
  const isEqualDuo = Boolean(duo && (duo.layout ?? "equal") === "equal");
  const titleName = isEqualDuo && duo ? communityNameFor(duo) : store.brand_name;
  const title = `${titleName} Coaching`;
  const description =
    profile.one_line_promise ||
    profile.primary_result ||
    profile.bio ||
    `Train with ${store.brand_name}. Programs, check-ins, and coaching in the FitFo app.`;

  // Share image is this route's own coach: share_photo_url stays the URL coach's
  // photo even when the page mirrors a community (Justin's link shows Justin).
  const sharePhoto = store.share_photo_url || profile.profile_photo_url;
  const ogImages = sharePhoto ? [sharePhoto] : undefined;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      images: ogImages,
    },
  };
}

export default async function CoachStorefrontPage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  const store = await load(handle);
  if (!store) notFound();

  const profile = store.public_profile;
  const promise = profile.one_line_promise || profile.primary_result;
  const testimonials = (profile.testimonials || []).filter(Boolean);
  const specialties = (profile.training_specialties || []).filter(Boolean);
  const bestFor = (profile.best_for || []).filter(Boolean);
  const certifications = (profile.certifications || []).filter(Boolean);
  const displayName = profile.display_name || store.name || undefined;

  const stats = [
    profile.years_coaching
      ? { value: `${profile.years_coaching}+`, label: "Yrs coaching" }
      : null,
    profile.years_training
      ? { value: `${profile.years_training}+`, label: "Yrs training" }
      : null,
    profile.clients_helped
      ? { value: `${profile.clients_helped}+`, label: "Clients helped" }
      : null,
  ].filter(Boolean) as { value: string; label: string }[];

  const social = profile.social_links || {};
  const socialLinks = [
    social.instagram_url && { label: "Instagram", href: social.instagram_url },
    social.tiktok_url && { label: "TikTok", href: social.tiktok_url },
    social.youtube_url && { label: "YouTube", href: social.youtube_url },
    social.website_url && { label: "Website", href: social.website_url },
  ].filter(Boolean) as { label: string; href: string }[];

  const hasAbout = Boolean(profile.bio || profile.ideal_client || bestFor.length);
  const requirements = profile.client_requirements?.trim();

  const coachingPriceCents = store.coaching_price_cents ?? 0;
  const coachingCurrency = store.coaching_currency || "usd";
  const pricedOffers = (store.offers || [])
    .filter((o) => o.amount_cents > 0 && !o.requires_application)
    .map((o) => {
      const durationMatch = String(o.description || "").match(/(\d+)\s*weeks?/i);
      const metaCount = o.metadata?.billing_interval_count;
      const intervalCount =
        typeof o.billing_interval_count === "number" && o.billing_interval_count > 0
          ? o.billing_interval_count
          : typeof metaCount === "number" && metaCount > 0
            ? metaCount
            : 1;
      return {
        id: o.id,
        name: o.name,
        amount_cents: o.amount_cents,
        currency: o.currency || coachingCurrency,
        offer_type: o.offer_type,
        billing_interval: o.billing_interval,
        billing_interval_count: intervalCount,
        duration_weeks: durationMatch ? Number(durationMatch[1]) : null,
        duration_label: durationMatch ? `${durationMatch[1]} weeks` : null,
      };
    });
  const isPresale = Boolean(store.presale_enabled);
  // Dashboard-built 2-on-1/community config wins over the hardcoded fallback.
  const coachingDuo =
    normalizeStoredDuo(store.coaching_duo, store.coach_id) ??
    coachingDuoFor(handle);
  const vsl = resolveVslProps(handle, profile.vsl_video_url);
  const canBuy =
    store.checkout_enabled && coachingPriceCents > 0 && !isPresale;
  const launchAt = store.launch_at;
  // Live + presale both use the quiz → name/phone/email → checkout funnel
  // (PresaleLanding cardReserve). Direct "Get coaching" storefront is retired
  // so every paid signup captures lead answers the same way.
  const liveRsvpEnabled = Boolean(store.webinar?.enabled);
  const reserveReady =
    store.checkout_enabled && coachingPriceCents > 0;
  if (reserveReady) {
    // Solo / lead pages use the JN-style marketing landing. Equal duo /
    // community pages (2+ coaches) keep the split PresaleLanding layout.
    const isEqualCommunityDuo = Boolean(
      coachingDuo &&
        (coachingDuo.layout ?? "equal") === "equal" &&
        coachingDuo.coaches.length >= 2,
    );
    const useMarketingLanding = !isEqualCommunityDuo;
    return (
      <>
        <CaptureReferralParam />
        <TrackLandingPageOpened
          page="creator_storefront"
          props={{
            handle,
            coach_id: store.coach_id,
            card_reserve: true,
            marketing_landing: useMarketingLanding,
          }}
        />
        {useMarketingLanding ? (
          <CoachMarketingLanding
            handle={handle}
            coachId={store.coach_id}
            brandName={store.brand_name}
            displayName={displayName}
            motto={profile.one_line_promise || promise}
            bio={profile.bio}
            profilePhotoUrl={profile.profile_photo_url}
            priceCents={coachingPriceCents}
            currency={coachingCurrency}
            offers={pricedOffers}
            socialLinks={profile.social_links || {}}
            vslVideoUrl={vsl.vslVideoUrl}
            vslPoster={vsl.vslPoster}
            testimonials={testimonials}
            specialties={specialties}
            landingCopy={profile.landing_copy ?? null}
          />
        ) : (
          <PresaleLanding
            handle={handle}
            coachId={store.coach_id}
            brandName={store.brand_name}
            displayName={displayName}
            motto={profile.one_line_promise || promise}
            bio={profile.bio}
            specialties={specialties}
            certification={certifications[0]}
            profilePhotoUrl={profile.profile_photo_url}
            priceCents={coachingPriceCents}
            currency={coachingCurrency}
            offers={pricedOffers}
            launchAt={launchAt}
            socialLinks={profile.social_links || {}}
            bundledCreators={bundledCreatorsFor(handle)}
            cardReserve
            depositCents={0}
            coachingDuo={coachingDuo}
            vslVideoUrl={vsl.vslVideoUrl}
            vslPoster={vsl.vslPoster}
            vslTitle={vsl.vslTitle}
            vslDurationLabel={vsl.vslDurationLabel}
            vslCaption={vsl.vslCaption}
            vslAspectRatio={vsl.vslAspectRatio}
            liveRsvpEnabled={liveRsvpEnabled}
          />
        )}
      </>
    );
  }

  // Pre-launch waitlist when checkout/price isn't ready yet.
  if (isPresale) {
    return (
      <>
        <CaptureReferralParam />
        <PresaleLanding
          handle={handle}
          coachId={store.coach_id}
          brandName={store.brand_name}
          displayName={displayName}
          motto={profile.one_line_promise || promise}
          bio={profile.bio}
          specialties={specialties}
          certification={certifications[0]}
          profilePhotoUrl={profile.profile_photo_url}
          priceCents={coachingPriceCents || undefined}
          currency={coachingCurrency}
          offers={pricedOffers}
          socialLinks={profile.social_links || {}}
          bundledCreators={bundledCreatorsFor(handle)}
          coachingDuo={coachingDuo}
          launchAt={store.launch_at}
          vslVideoUrl={vsl.vslVideoUrl}
          vslPoster={vsl.vslPoster}
          vslTitle={vsl.vslTitle}
          vslDurationLabel={vsl.vslDurationLabel}
          vslCaption={vsl.vslCaption}
          vslAspectRatio={vsl.vslAspectRatio}
          liveRsvpEnabled={liveRsvpEnabled}
        />
      </>
    );
  }

  return (
    <main className="flex min-h-screen flex-col bg-bg pb-28">
        <TrackLandingPageOpened
          page="creator_storefront"
          props={{ handle, coach_id: store.coach_id }}
        />
      {/* Hero */}
      <section className="mx-auto w-full max-w-3xl px-5 pt-20 pb-8 sm:px-8 sm:pt-28">
        {profile.profile_photo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={profile.profile_photo_url}
            alt={store.brand_name}
            className="h-20 w-20 rounded-full object-cover ring-1 ring-border-soft"
            referrerPolicy="no-referrer"
          />
        ) : null}

        <h1
          className="mt-6 text-[2.4rem] font-bold leading-[1.05] tracking-[-0.04em] text-text-primary sm:text-5xl"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {store.brand_name}
        </h1>

        {displayName && displayName !== store.brand_name ? (
          <p className="mt-2 text-[14px] font-medium text-text-muted">
            with {displayName}
          </p>
        ) : null}

        {promise ? (
          <p className="mt-4 text-[17px] leading-relaxed text-text-secondary">
            {promise}
          </p>
        ) : null}

        {profile.proof_line ? (
          <p className="mt-3 text-[13px] font-medium uppercase tracking-[0.14em] text-primary">
            {profile.proof_line}
          </p>
        ) : null}

        {canBuy ? (
          <div className="mt-5 inline-flex items-baseline gap-2 rounded-full border border-primary/30 bg-primary/10 px-4 py-2">
            <span className="text-[20px] font-bold tracking-tight text-text-primary">
              {new Intl.NumberFormat("en-US", {
                style: "currency",
                currency: coachingCurrency.toUpperCase(),
                minimumFractionDigits: coachingPriceCents % 100 === 0 ? 0 : 2,
              }).format(coachingPriceCents / 100)}
            </span>
            <span className="text-[13px] font-medium text-primary">/ month</span>
          </div>
        ) : isPresale ? (
          <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-4 py-2">
            <span className="text-[13px] font-semibold uppercase tracking-[0.14em] text-primary">
              Launching soon
            </span>
          </div>
        ) : null}

        {specialties.length > 0 ? (
          <div className="mt-5 flex flex-wrap gap-2">
            {specialties.map((s) => (
              <span
                key={s}
                className="rounded-full border border-border-soft bg-surface px-3 py-1 text-[12px] font-medium text-text-secondary"
              >
                {s}
              </span>
            ))}
          </div>
        ) : null}

        {stats.length > 0 ? (
          <div className="mt-6 flex flex-wrap gap-6">
            {stats.map((st) => (
              <div key={st.label}>
                <div className="text-[22px] font-bold tracking-tight text-text-primary">
                  {st.value}
                </div>
                <div className="text-[12px] uppercase tracking-[0.12em] text-text-muted">
                  {st.label}
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {/* About the coach */}
      {hasAbout ? (
        <section className="mx-auto w-full max-w-3xl px-5 pb-12 sm:px-8">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.16em] text-text-muted">
            About {displayName || store.brand_name}
          </h2>
          {profile.bio ? (
            <p className="mt-4 whitespace-pre-line text-[15px] leading-relaxed text-text-secondary">
              {profile.bio}
            </p>
          ) : null}

          {profile.ideal_client ? (
            <div className="mt-5">
              <h3 className="text-[14px] font-semibold text-text-primary">
                Who this is for
              </h3>
              <p className="mt-2 text-[14px] leading-relaxed text-text-secondary">
                {profile.ideal_client}
              </p>
            </div>
          ) : null}

          {bestFor.length > 0 ? (
            <ul className="mt-5 grid gap-2">
              {bestFor.map((b) => (
                <li
                  key={b}
                  className="flex items-start gap-2 text-[14px] leading-relaxed text-text-secondary"
                >
                  <span className="mt-[2px] text-primary">✓</span>
                  <span>{b}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {certifications.length > 0 ? (
            <div className="mt-5 flex flex-wrap gap-2">
              {certifications.map((c) => (
                <span
                  key={c}
                  className="rounded-md border border-border-soft bg-surface-muted px-2.5 py-1 text-[12px] text-text-muted"
                >
                  {c}
                </span>
              ))}
            </div>
          ) : null}

          {requirements ? (
            <div className="mt-5 flex gap-3 rounded-2xl border border-border-soft bg-surface-muted p-4">
              <span className="shrink-0 text-base">📋</span>
              <div>
                <h3 className="text-[13px] font-semibold text-text-primary">Requirements</h3>
                <p className="mt-1 text-[14px] leading-relaxed text-text-secondary">
                  {requirements}
                </p>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Testimonials */}
      {testimonials.length > 0 ? (
        <section className="mx-auto w-full max-w-3xl px-5 pb-12 sm:px-8">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.16em] text-text-muted">
            What clients say
          </h2>
          <div className="mt-4 grid gap-3">
            {testimonials.map((t, i) => (
              <blockquote
                key={i}
                className="rounded-2xl border border-border-soft bg-surface p-5 text-[14px] leading-relaxed text-text-secondary"
              >
                “{t}”
              </blockquote>
            ))}
          </div>
        </section>
      ) : null}

      {/* How it works — sets the app expectation (delivery happens in FitFo) */}
      <section className="mx-auto w-full max-w-3xl px-5 pb-12 sm:px-8">
        <div className="rounded-2xl border border-border-soft bg-surface-muted p-6">
          <h2 className="text-[15px] font-semibold text-text-primary">
            How it works
          </h2>
          <ol className="mt-4 space-y-3 text-[14px] leading-relaxed text-text-secondary">
            <li>
              <span className="font-semibold text-text-primary">1.</span> Choose a
              plan and check out securely.
            </li>
            <li>
              <span className="font-semibold text-text-primary">2.</span> Create your
              account and open the FitFo app.
            </li>
            <li>
              <span className="font-semibold text-text-primary">3.</span> Get your
              program, log workouts, submit check-ins, and message your coach.
            </li>
          </ol>
        </div>
      </section>

      {/* Social proof links */}
      {socialLinks.length > 0 ? (
        <section className="mx-auto w-full max-w-3xl px-5 pb-20 sm:px-8">
          <div className="flex flex-wrap gap-3">
            {socialLinks.map((l) => (
              <a
                key={l.label}
                href={l.href}
                target="_blank"
                rel="noreferrer noopener"
                className="rounded-full border border-border-soft bg-surface px-4 py-2 text-[13px] font-medium text-text-secondary transition-colors hover:text-text-primary"
              >
                {l.label}
              </a>
            ))}
          </div>
        </section>
      ) : null}

      {/* Sticky one-click buy bar (suppressed in presale mode — the form is the CTA) */}
      {canBuy ? (
        <CoachingStickyBuy
          handle={handle}
          brandName={store.brand_name}
          priceCents={coachingPriceCents}
          currency={coachingCurrency}
          checkoutEnabled={store.checkout_enabled}
          liveRsvpEnabled={liveRsvpEnabled}
        />
      ) : isPresale ? null : (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border-soft bg-bg/85 px-5 py-4 text-center text-[13px] text-text-muted backdrop-blur-lg">
          This coach isn&apos;t accepting clients yet. Check back soon.
        </div>
      )}
    </main>
  );
}
