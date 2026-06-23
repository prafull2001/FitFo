"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Check, Lock } from "lucide-react";

import { joinPresale } from "@/lib/coachingApi";
import {
  CoachBrandPanel,
  CoachRightPanel,
  InstagramIcon,
  formatMoney,
  instagramHandle,
  type SocialLinks,
} from "./coachBrand";

export type PresaleLandingProps = {
  handle: string;
  brandName: string;
  displayName?: string;
  motto?: string;
  bio?: string;
  specialties?: string[];
  certification?: string;
  profilePhotoUrl?: string | null;
  priceCents?: number;
  currency?: string;
  socialLinks?: SocialLinks;
};

const STEPS = [
  {
    title: "We text you at launch",
    body: "First access the moment coaching opens — before anyone else.",
  },
  {
    title: "Check out & create your account",
    body: "Lock in your founding rate and open the FitFo app.",
  },
  {
    title: "Start training",
    body: "Get your program, log workouts, submit check-ins, and message your coach.",
  },
];

const PRICING_FEATURES = [
  "Custom training program",
  "Weekly check-ins",
  "Form reviews on your lifts",
  "Direct message access",
];

export function PresaleLanding({
  handle,
  brandName,
  displayName,
  motto,
  bio,
  specialties = [],
  certification,
  profilePhotoUrl,
  priceCents,
  currency = "usd",
  socialLinks = {},
}: PresaleLandingProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  const hasPrice = Boolean(priceCents && priceCents > 0);
  const foundingPrice = hasPrice ? formatMoney(priceCents!, currency) : null;
  const founding = foundingPrice ? `${foundingPrice}/mo` : null;
  // Founding rate is framed as a discount off the regular launch price. We don't
  // store a separate "regular" price, so anchor it $50 above the founding rate.
  const regularPrice = hasPrice ? formatMoney(priceCents! + 5000, currency) : null;
  const ig = instagramHandle(socialLinks.instagram_url);
  const followHref =
    socialLinks.instagram_url ||
    socialLinks.tiktok_url ||
    socialLinks.youtube_url ||
    socialLinks.website_url;
  const followLabel = ig ? `Follow ${ig}` : followHref ? "Follow along" : null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (phone.trim().length < 7) {
      setError("Enter a valid phone number.");
      return;
    }
    setStatus("loading");
    setError(null);
    try {
      await joinPresale({
        handle,
        name: name.trim() || undefined,
        phone: phone.trim(),
        source: "storefront",
      });
      setStatus("done");
    } catch {
      setError("Something went wrong. Try again.");
      setStatus("idle");
    }
  }

  return (
    <main className="flex min-h-screen w-full flex-col bg-bg lg:flex-row">
      <CoachBrandPanel
        brandName={brandName}
        displayName={displayName}
        motto={motto}
        bio={bio}
        specialties={specialties}
        certification={certification}
        profilePhotoUrl={profilePhotoUrl}
        socialLinks={socialLinks}
        badgeLabel="Launching soon"
        badgeTone="primary"
      />

      <CoachRightPanel>
        {status === "done" ? (
          <Confirmation
            brandName={brandName}
            founding={founding}
            followHref={followHref}
            followLabel={followLabel}
          />
        ) : (
          <form onSubmit={onSubmit} className="fo-presale-rise">
            <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-primary">
              Coming soon
            </p>
            <h2
              className="mt-2 text-[30px] font-bold leading-[1.05] tracking-[-0.02em] text-text-primary sm:text-[34px]"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Get early access
            </h2>
            <p className="mt-3 text-[14.5px] leading-relaxed text-text-secondary">
              Drop your number and we&apos;ll text you the second {brandName} opens —{" "}
              <span className="font-semibold text-text-primary">
                first access, best pricing.
              </span>
            </p>

            <div className="mt-5 grid gap-3">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name (optional)"
                autoComplete="name"
                className="h-[50px] w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70"
              />
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                inputMode="tel"
                autoComplete="tel"
                placeholder="Phone number"
                className="h-[50px] w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70"
              />
            </div>

            {error ? <p className="mt-2.5 text-[13px] text-red-400">{error}</p> : null}

            <button
              type="submit"
              disabled={status === "loading"}
              className="mt-4 flex h-[54px] w-full items-center justify-center gap-2 rounded-full bg-primary px-6 text-[15px] font-bold text-black shadow-[0_8px_30px_-8px_rgba(255,90,20,0.7)] transition hover:opacity-90 disabled:opacity-50"
            >
              {status === "loading" ? (
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-black/30 border-t-black" />
              ) : (
                <>
                  Notify me at launch
                  <ArrowRight size={17} />
                </>
              )}
            </button>
            <p className="mt-3 flex items-center justify-center gap-1.5 text-[12.5px] text-text-muted">
              <Lock size={13} /> No payment now. You only pay when coaching goes live.
            </p>

            {/* Founding-rate pricing card */}
            {founding ? (
              <div className="mt-9">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
                    Pricing
                  </p>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-primary">
                    <span aria-hidden>★</span> Founding rate
                  </span>
                </div>

                <div className="mt-4 rounded-2xl border border-primary/25 bg-linear-to-br from-primary/8 to-transparent p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[15px] font-semibold text-text-primary">
                        Monthly Coaching
                      </p>
                      <p className="mt-0.5 text-[13px] text-text-secondary">
                        Full online coaching in the FitFo app
                      </p>
                    </div>
                    <div className="text-right">
                      {regularPrice ? (
                        <span className="block text-[13px] font-medium text-text-muted line-through">
                          {regularPrice}
                        </span>
                      ) : null}
                      <span className="text-[30px] font-bold leading-none tracking-tight text-text-primary">
                        {foundingPrice}
                      </span>
                      <span className="text-[13px] font-medium text-text-muted">/mo</span>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-2.5 sm:grid-cols-2">
                    {PRICING_FEATURES.map((f) => (
                      <div
                        key={f}
                        className="flex items-center gap-2 text-[13px] text-text-secondary"
                      >
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                          <Check size={11} strokeWidth={3} />
                        </span>
                        {f}
                      </div>
                    ))}
                  </div>
                </div>
                <p className="mt-2.5 flex items-center gap-1.5 text-[12px] text-text-muted">
                  <Lock size={12} /> Founding members lock in this rate for life.
                </p>
              </div>
            ) : null}

            {/* How it works */}
            <div className="mt-9 border-t border-border-soft pt-7">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
                How it works
              </p>
              <ol className="mt-4 grid gap-4">
                {STEPS.map((step, i) => (
                  <li key={step.title} className="flex gap-3.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-[12px] font-bold text-primary">
                      {i + 1}
                    </span>
                    <div>
                      <p className="text-[14px] font-semibold text-text-primary">
                        {step.title}
                      </p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-text-secondary">
                        {step.body}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </form>
        )}
      </CoachRightPanel>
    </main>
  );
}

function Confirmation({
  brandName,
  founding,
  followHref,
  followLabel,
}: {
  brandName: string;
  founding: string | null;
  followHref?: string;
  followLabel: string | null;
}) {
  return (
    <div className="fo-presale-rise">
      <div className="relative mb-7 inline-flex">
        <span className="pointer-events-none absolute -inset-3 rounded-full bg-primary/30 blur-2xl fo-join-glow" />
        <span className="fo-check-pop relative flex h-16 w-16 items-center justify-center rounded-full bg-primary text-black shadow-[0_8px_30px_-6px_rgba(255,90,20,0.8)]">
          <Check size={30} strokeWidth={3} />
        </span>
      </div>

      <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-primary">
        You&apos;re in
      </p>
      <h2
        className="mt-2 text-[34px] font-bold leading-[1.02] tracking-[-0.02em] text-text-primary sm:text-[40px]"
        style={{ fontFamily: "var(--font-display)" }}
      >
        You&apos;re on the list.
      </h2>
      <p className="mt-3 text-[14.5px] leading-relaxed text-text-secondary">
        We&apos;ll text you the second {brandName} opens —{" "}
        <span className="font-semibold text-text-primary">
          you&apos;re first in line, before the public.
        </span>
      </p>

      {founding ? (
        <div
          className="fo-presale-rise mt-6 flex items-center gap-3.5 rounded-2xl border border-primary/25 bg-primary/10 p-4"
          style={{ animationDelay: "0.1s" }}
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Lock size={18} />
          </span>
          <div>
            <p className="text-[14px] font-semibold text-text-primary">
              Founding rate locked — {founding}
            </p>
            <p className="text-[12.5px] text-text-secondary">
              Your early price is reserved for life.
            </p>
          </div>
        </div>
      ) : null}

      <p className="mt-8 text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
        What happens next
      </p>
      <ol className="mt-4 grid gap-4">
        {STEPS.map((step, i) => (
          <li
            key={step.title}
            className="fo-presale-rise flex gap-3.5"
            style={{ animationDelay: `${0.18 + i * 0.08}s` }}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-[12px] font-bold text-primary">
              {i + 1}
            </span>
            <div>
              <p className="text-[14px] font-semibold text-text-primary">{step.title}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-text-secondary">
                {step.body}
              </p>
            </div>
          </li>
        ))}
      </ol>

      {followHref && followLabel ? (
        <div
          className="fo-presale-rise mt-9 border-t border-border-soft pt-7"
          style={{ animationDelay: "0.46s" }}
        >
          <p className="text-[13px] text-text-secondary">
            Follow along while you wait <span aria-hidden>👇</span>
          </p>
          <a
            href={followHref}
            target="_blank"
            rel="noreferrer noopener"
            className="mt-3 flex h-[54px] w-full items-center justify-center gap-2.5 rounded-full bg-primary px-6 text-[15px] font-bold text-black shadow-[0_8px_30px_-8px_rgba(255,90,20,0.7)] transition hover:opacity-90"
          >
            <InstagramIcon size={18} />
            {followLabel}
          </a>
        </div>
      ) : null}
    </div>
  );
}
