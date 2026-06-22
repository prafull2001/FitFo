import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { fetchStorefront, type CoachStorefront } from "@/lib/coachingApi";
import { OfferCard } from "./OfferCard";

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

  return (
    <main className="flex min-h-screen flex-col bg-bg">
      {/* Hero */}
      <section className="mx-auto w-full max-w-2xl px-5 pt-20 pb-10 sm:px-8 sm:pt-28">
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

        {promise ? (
          <p className="mt-4 text-[16px] leading-relaxed text-text-secondary">
            {promise}
          </p>
        ) : null}

        {profile.proof_line ? (
          <p className="mt-3 text-[13px] font-medium uppercase tracking-[0.14em] text-primary">
            {profile.proof_line}
          </p>
        ) : null}
      </section>

      {/* Offers */}
      <section className="mx-auto w-full max-w-2xl px-5 pb-12 sm:px-8">
        {store.offers.length === 0 ? (
          <div className="rounded-2xl border border-border-soft bg-surface p-6 text-[14px] text-text-secondary">
            This coach hasn&apos;t published any offers yet. Check back soon.
          </div>
        ) : (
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
        )}
      </section>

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
      <section className="mx-auto w-full max-w-2xl px-5 pb-20 sm:px-8">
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
    </main>
  );
}
