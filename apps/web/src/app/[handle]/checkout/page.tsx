import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { fetchStorefront, type CoachStorefront } from "@/lib/coachingApi";
import { EmbeddedCoachingCheckout } from "./EmbeddedCoachingCheckout";

async function load(handle: string): Promise<CoachStorefront | null> {
  try {
    return await fetchStorefront(handle);
  } catch {
    return null;
  }
}

export const metadata: Metadata = {
  title: "Checkout · FitFo Coaching",
  robots: { index: false },
};

function formatPrice(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

const INCLUDED = [
  "Personalized programming built for your goals",
  "Nutrition tracking inside the FitFo app",
  "Regular check-ins and progress tracking",
  "Direct messaging with your coach",
  "Everything delivered inside the FitFo app",
];

export default async function CheckoutPage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  const store = await load(handle);
  if (!store) notFound();

  const profile = store.public_profile;
  const priceCents = store.coaching_price_cents ?? 0;
  const currency = store.coaching_currency || "usd";
  if (priceCents <= 0 || !store.checkout_enabled) notFound();

  const price = formatPrice(priceCents, currency);
  // Storefront is always a live sale — never the $0 card-hold reserve copy.
  const presaleReserve = false;

  return (
    <main className="flex min-h-screen w-full flex-col bg-bg lg:flex-row">
      {/* Left — FitFo-branded order summary (fills its half; content hugs center) */}
      <section className="relative flex flex-col overflow-hidden bg-linear-to-br from-[#1a1208] via-[#15100c] to-[#0e0e10] px-6 py-10 sm:px-10 lg:min-h-screen lg:w-1/2 lg:px-14 lg:py-16">
        {/* Glow accents */}
        <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-primary/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -right-10 h-64 w-64 rounded-full bg-primary/10 blur-3xl" />

        <div className="relative flex w-full flex-1 flex-col lg:mx-auto lg:max-w-md">
          <Link href={`/${handle}`} className="inline-flex items-center gap-2.5">
            <Image
              src="/Fitfo-VectorTrace-512.png"
              alt="FitFo"
              width={32}
              height={32}
              className="h-8 w-8"
              priority
            />
            <span className="text-[18px] font-bold tracking-tight text-white">FitFo</span>
          </Link>

          {/* Offer block, vertically centered in the panel */}
          <div className="flex flex-1 flex-col justify-center py-12">
            <Link
              href={`/${handle}`}
              className="inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-text-muted transition-colors hover:text-text-primary"
            >
              ← Back to {store.brand_name}
            </Link>

            <p className="mt-8 text-[13px] font-medium uppercase tracking-[0.16em] text-primary">
              Coaching with {store.brand_name}
            </p>
            <div className="mt-3 flex items-baseline gap-2">
              <span
                className="text-[52px] font-bold leading-none tracking-[-0.03em] text-white"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {price}
              </span>
              <span className="text-[15px] font-medium text-text-muted">/ month</span>
            </div>
            {presaleReserve ? (
              <p className="mt-2 text-[14px] font-semibold text-primary">
                $0 due today. Card saved now, billed at launch.
              </p>
            ) : null}
            {profile.one_line_promise ? (
              <p className="mt-4 text-[15px] leading-relaxed text-text-secondary">
                {profile.one_line_promise}
              </p>
            ) : null}

            <ul className="mt-9 grid gap-3.5">
              {INCLUDED.map((item) => (
                <li key={item} className="flex items-start gap-3 text-[14px] text-text-secondary">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-bold text-primary">
                    ✓
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

        </div>
      </section>

      {/* Right — payment (fills its half; content hugs center, vertically centered) */}
      <section className="flex flex-1 flex-col justify-center px-5 py-10 sm:px-10 lg:min-h-screen lg:w-1/2 lg:px-14 lg:py-16">
        <div className="mx-auto w-full max-w-md">
          <h1 className="text-[24px] font-bold tracking-[-0.02em] text-text-primary">
            Complete your purchase
          </h1>
          <p className="mt-1.5 text-[14px] leading-relaxed text-text-secondary">
            {handle.toLowerCase() === "jesse"
              ? "$0 today with a 3-day free trial — card saved now, first charge after the trial. Coaching unlocks in the app."
              : "Tell us if you already use FitFo, then pay securely. Coaching unlocks in the app."}
          </p>

          <div className="mt-7">
            <Suspense
              fallback={
                <div className="flex min-h-[200px] items-center justify-center text-[14px] text-text-muted">
                  Loading checkout…
                </div>
              }
            >
              <EmbeddedCoachingCheckout handle={handle} coachId={store.coach_id} />
            </Suspense>
          </div>
        </div>
      </section>
    </main>
  );
}
