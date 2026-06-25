"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Check, Lock, X } from "lucide-react";

import { joinPresale } from "@/lib/coachingApi";
import { track } from "@/lib/analytics";
import {
  CoachBrandPanel,
  CoachRightPanel,
  InstagramIcon,
  formatMoney,
  instagramHandle,
  type SocialLinks,
} from "./coachBrand";
import { BundledCreators } from "./BundledCreators";
import type { BundledCreator } from "./creatorBundles";

export type PresaleLandingProps = {
  handle: string;
  coachId?: string | null;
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
  bundledCreators?: BundledCreator[];
};

const STEPS = [
  {
    title: "We text you at launch",
    body: "Get first access before anyone else.",
  },
  {
    title: "Check out & join",
    body: "Lock in your rate and open the app.",
  },
  {
    title: "Start training",
    body: "Get your program and train.",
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
  coachId,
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
  bundledCreators = [],
}: PresaleLandingProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    track("presale_viewed", { handle, coach_id: coachId });
  }, [handle, coachId]);

  const closeModal = useCallback(() => setModalOpen(false), []);
  const openModal = useCallback(() => {
    setModalOpen(true);
    track("presale_form_opened", { handle, coach_id: coachId });
  }, [handle, coachId]);

  // Lock body scroll + close on Escape while the modal is open.
  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [modalOpen, closeModal]);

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
  const firstName = (displayName || brandName).trim().split(/\s+/)[0] || brandName;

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
      track("presale_phone_submitted", {
        handle,
        coach_id: coachId,
        source: "storefront",
      });
      setStatus("done");
      setModalOpen(false);
    } catch {
      setError("Something went wrong. Try again.");
      setStatus("idle");
    }
  }

  return (
    <main className="flex min-h-screen w-full flex-col bg-bg pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:flex-row lg:pb-0">
      <CoachBrandPanel
        brandName={brandName}
        displayName={displayName}
        motto={motto}
        bio={bio}
        specialties={specialties}
        certification={certification}
        profilePhotoUrl={profilePhotoUrl}
        socialLinks={socialLinks}
      />

      <CoachRightPanel>
        {status === "done" ? (
          <Confirmation
            brandName={brandName}
            founding={founding}
            followHref={followHref}
            followLabel={followLabel}
            bundledCreators={bundledCreators}
            firstName={firstName}
          />
        ) : (
          <div className="fo-presale-rise">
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
              {brandName} is launching soon. Read what&apos;s included, then leave
              your number and we&apos;ll text you the second it opens.
            </p>

            <button
              type="button"
              onClick={openModal}
              className="mt-5 hidden h-[54px] w-full items-center justify-center gap-2 rounded-full bg-primary px-6 text-[15px] font-bold text-black shadow-[0_8px_30px_-8px_rgba(255,90,20,0.7)] transition hover:opacity-90 sm:flex"
            >
              Get early access
              <ArrowRight size={17} />
            </button>
            <p className="mt-3 hidden items-center gap-1.5 text-[12.5px] text-text-muted sm:flex">
              <Lock size={13} /> No payment now.
            </p>

            {/* Bonus: bundled creator access */}
            {bundledCreators.length > 0 ? (
              <div className="mt-9">
                <BundledCreators
                  creators={bundledCreators}
                  coachFirstName={firstName}
                />
              </div>
            ) : null}

            {/* Founding-rate pricing card */}
            {founding ? (
              <div className="mt-9">
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
                  Pricing
                </p>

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
                  <Lock size={12} /> Lock in this rate for life.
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
          </div>
        )}
      </CoachRightPanel>

      {/* Always-visible sticky CTA (hidden once they've joined) */}
      {status !== "done" ? (
        <div className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-4 sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={openModal}
            className="mx-auto flex h-14 w-full max-w-3xl select-none items-center justify-center gap-2 rounded-full bg-primary px-6 text-[16px] font-bold text-black shadow-[0_10px_30px_-8px_rgba(255,90,20,0.7)] backdrop-blur-2xl transition-transform duration-150 hover:opacity-90 active:scale-[0.98] sm:h-12 sm:text-[15px]"
          >
            Get early access
            <ArrowRight size={18} />
          </button>
        </div>
      ) : null}

      {/* Phone-capture modal */}
      {modalOpen ? (
        <PresaleModal
          brandName={brandName}
          name={name}
          phone={phone}
          status={status}
          error={error}
          onName={setName}
          onPhone={setPhone}
          onSubmit={onSubmit}
          onClose={closeModal}
        />
      ) : null}
    </main>
  );
}

function PresaleModal({
  brandName,
  name,
  phone,
  status,
  error,
  onName,
  onPhone,
  onSubmit,
  onClose,
}: {
  brandName: string;
  name: string;
  phone: string;
  status: "idle" | "loading" | "done";
  error: string | null;
  onName: (v: string) => void;
  onPhone: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Get early access"
    >
      <div
        className="fo-presale-rise relative w-full max-w-md rounded-3xl border border-border-soft bg-surface p-6 shadow-2xl sm:p-7"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-text-muted transition hover:bg-white/10 hover:text-text-primary"
        >
          <X size={18} />
        </button>

        <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-primary">
          Early access
        </p>
        <h2
          className="mt-2 text-[26px] font-bold leading-[1.1] tracking-[-0.02em] text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Get on the list
        </h2>
        <p className="mt-2 text-[14px] leading-relaxed text-text-secondary">
          Add your name and number to apply. It&apos;s free. We&apos;ll text you
          the moment your spot opens.
        </p>

        <form onSubmit={onSubmit} className="mt-5 grid gap-3">
          <input
            value={name}
            onChange={(e) => onName(e.target.value)}
            placeholder="Your name (optional)"
            autoComplete="name"
            className="h-[52px] w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70"
          />
          <input
            value={phone}
            onChange={(e) => onPhone(e.target.value)}
            inputMode="tel"
            autoComplete="tel"
            placeholder="Phone number"
            autoFocus
            className="h-[52px] w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70"
          />

          {error ? <p className="text-[13px] text-red-400">{error}</p> : null}

          <button
            type="submit"
            disabled={status === "loading"}
            className="mt-1 flex h-[54px] w-full items-center justify-center gap-2 rounded-full bg-primary px-6 text-[15px] font-bold text-black shadow-[0_8px_30px_-8px_rgba(255,90,20,0.7)] transition hover:opacity-90 disabled:opacity-50"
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
          <p className="flex items-center justify-center gap-1.5 text-[12.5px] text-text-muted">
            <Lock size={13} /> No payment now.
          </p>
        </form>
      </div>
    </div>
  );
}

function Confirmation({
  brandName,
  founding,
  followHref,
  followLabel,
  bundledCreators = [],
  firstName,
}: {
  brandName: string;
  founding: string | null;
  followHref?: string;
  followLabel: string | null;
  bundledCreators?: BundledCreator[];
  firstName?: string;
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
        We&apos;ll text you when {brandName} opens. You&apos;re first in line.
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
              Founding rate locked · {founding}
            </p>
            <p className="text-[12.5px] text-text-secondary">
              Your early price is reserved for life.
            </p>
          </div>
        </div>
      ) : null}

      {bundledCreators.length > 0 ? (
        <div className="fo-presale-rise mt-6" style={{ animationDelay: "0.14s" }}>
          <BundledCreators creators={bundledCreators} coachFirstName={firstName} />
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
