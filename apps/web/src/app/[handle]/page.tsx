import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { fetchStorefront, type CoachStorefront } from "@/lib/coachingApi";
import { OfferCard } from "./OfferCard";
import { CoachingBuyCard } from "./CoachingBuyCard";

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
  const title = `${store.brand_name} — Coaching`;
  const description =
    profile.one_line_promise ||
    profile.primary_result ||
    profile.bio ||
    `Train with ${store.brand_name}. Programs, check-ins, and coaching in the FitFo app.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      images: profile.profile_photo_url ? [profile.profile_photo_url] : undefined,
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

  return (
    <main className="flex min-h-screen flex-col bg-bg">
      {/* Hero */}
      <section className="mx-auto w-full max-w-2xl px-5 pt-20 pb-8 sm:px-8 sm:pt-28">
        {profile.profile_photo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={profile.profile_photo_url}
            alt={store.brand_name}
            className="h-20 w-20 rounded-full object-cover ring-1 ring-border-soft"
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

      {/* Offers — the one-click buy. Falls back to a flat "Buy coaching" card
          so people can always pay and unlock access, even without offers. */}
      <section className="mx-auto w-full max-w-2xl px-5 pb-12 sm:px-8">
        {store.offers.length > 0 ? (
          <div className="grid gap-4">
            {store.offers.map((offer) => (
              <OfferCard
                key={offer.id}
                offer={offer}
                handle={store.handle}
                brandName={store.brand_name}
                checkoutEnabled={store.checkout_enabled}
              />
            ))}
          </div>
        ) : store.coaching_price_cents && store.coaching_price_cents > 0 ? (
          <CoachingBuyCard
            handle={store.handle}
            brandName={store.brand_name}
            priceCents={store.coaching_price_cents}
            currency={store.coaching_currency || "usd"}
            checkoutEnabled={store.checkout_enabled}
          />
        ) : (
          <div className="rounded-2xl border border-border-soft bg-surface p-6 text-[14px] text-text-secondary">
            This coach isn&apos;t accepting clients yet. Check back soon.
          </div>
        )}
      </section>

      {/* About the coach */}
      {hasAbout ? (
        <section className="mx-auto w-full max-w-2xl px-5 pb-12 sm:px-8">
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
        </section>
      ) : null}

      {/* Testimonials */}
      {testimonials.length > 0 ? (
        <section className="mx-auto w-full max-w-2xl px-5 pb-12 sm:px-8">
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
      <section className="mx-auto w-full max-w-2xl px-5 pb-12 sm:px-8">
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
        <section className="mx-auto w-full max-w-2xl px-5 pb-20 sm:px-8">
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
    </main>
  );
}
