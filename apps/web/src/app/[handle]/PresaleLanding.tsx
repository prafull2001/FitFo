"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Check, Lock, X } from "lucide-react";

import { joinPresale } from "@/lib/coachingApi";
import {
  track,
  trackEmailPhoneCaptured,
  trackLandingPageOpened,
  trackPresaleQuizCompleted,
} from "@/lib/analytics";
import { PresaleAudienceQuiz } from "@/components/coaching/PresaleAudienceQuiz";
import type { PresaleQuizQuestionId } from "@/lib/presaleAudienceQuiz";
import { PresaleReserveCheckout } from "./checkout/PresaleReserveCheckout";
import {
  CoachBrandPanel,
  CoachRightPanel,
  InstagramIcon,
  formatMoney,
  instagramHandle,
  type SocialLinks,
} from "./coachBrand";
import { BundledCreators } from "./BundledCreators";
import { CoachVslPlayer } from "./CoachVslPlayer";
import type { BundledCreator } from "./creatorBundles";
import { communityNameFor, type CoachingDuo } from "./coachingDuos";
import {
  CountryPicker,
  countryByCode,
  isValidE164,
  toE164,
} from "@/components/coaching/phoneInput";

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
  /** When set, the page is presented as a 2-on-1 co-coaching duo (one plan). */
  coachingDuo?: CoachingDuo | null;
  /** When set, shown on the waitlist page so leads know when billing starts. */
  launchAt?: string | null;
  /** Card-on-file reserve flow — same landing page, checkout opens in a modal. */
  cardReserve?: boolean;
  /** One-time deposit charged today on reserve (cents). 0 = $0 today. */
  depositCents?: number;
  /** Shown in hero copy, e.g. "Helping 24+ people right now". */
  clientsHelped?: number | null;
  /** Real reserved / waitlist headcount (progress bar). */
  presaleInCount?: number;
  /** Marketing "in" — rounded to 50 / 100 buckets. */
  presaleDisplayIn?: number;
  /** Soft fill target (50 → 100 → +100). */
  presaleSpotCap?: number;
  /** Optional sales/VSL video — only rendered when set. */
  vslVideoUrl?: string | null;
  vslPoster?: string | null;
  vslTitle?: string | null;
  vslDurationLabel?: string | null;
  vslCaption?: string | null;
  vslAspectRatio?: "16/9" | "9/16";
};

function formatLaunchDate(iso: string): string | null {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  return t.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatDepositToday(depositCents: number): string {
  if (depositCents <= 0) return "$0 today";
  if (depositCents % 100 === 0) return `$${depositCents / 100} today`;
  return `$${(depositCents / 100).toFixed(2)} today`;
}

function formatDepositAmount(depositCents: number): string {
  if (depositCents <= 0) return "$0";
  if (depositCents % 100 === 0) return `$${depositCents / 100}`;
  return `$${(depositCents / 100).toFixed(2)}`;
}

function presaleSteps(
  launchWhen: string | null,
  cardReserve = false,
  chargeNow = false,
  depositCents = 0,
) {
  if (cardReserve && chargeNow) {
    return [
      {
        title: "Join now",
        body: "Pay today, lock in the founding rate, and get access right away.",
      },
      {
        title: "Set up FitFo",
        body: "Create your account with the access code we email you.",
      },
      {
        title: "Start training",
        body: "Your program, check-ins, and coach access are ready in the app.",
      },
    ];
  }
  if (cardReserve && launchWhen) {
    const todayLabel = formatDepositToday(depositCents);
    return [
      {
        title: depositCents > 0 ? `Pay ${formatDepositAmount(depositCents)} today` : "Save your card",
        body:
          depositCents > 0
            ? `${todayLabel}. Lock in the founding rate and reserve your spot.`
            : "$0 today. Lock in the founding rate and reserve your spot.",
      },
      {
        title: `Charged ${launchWhen}`,
        body: "Billing starts automatically and coaching unlocks that day.",
      },
      {
        title: "Start training",
        body: "Get your custom program, check-ins, and direct access in FitFo.",
      },
    ];
  }
  if (launchWhen) {
    return [
      {
        title: "Join the waitlist",
        body: "Leave your name and number. It's free today.",
      },
      {
        title: "Save your card before launch",
        body: `We'll text you to reserve your spot and lock in the founding rate. $0 until ${launchWhen}.`,
      },
      {
        title: `Coaching starts ${launchWhen}`,
        body: "Your first payment hits and your program drops in the FitFo app.",
      },
    ];
  }
  return [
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
}

const PRICING_FEATURES = [
  "Custom training program",
  "Weekly check-ins",
  "Form reviews on your lifts",
  "Direct message access",
];

/**
 * Rephrase a coach's one-line promise in the plural for community pages, so a
 * two-coach page reads "We're going to get you shredded" instead of "I'm…".
 */
function toCommunityVoice(motto?: string): string | undefined {
  if (!motto) return motto;
  return motto
    .replace(/\bI'm\b/gi, "We're")
    .replace(/\bI'll\b/gi, "We'll")
    .replace(/\bI've\b/gi, "We've")
    .replace(/\bI'd\b/gi, "We'd")
    .replace(/\bI\b/g, "We")
    .replace(/\bMy\b/g, "Our")
    .replace(/\bmy\b/g, "our")
    .replace(/\bme\b/g, "us")
    .replace(/\bmine\b/g, "ours");
}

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
  coachingDuo = null,
  launchAt,
  cardReserve = false,
  depositCents = 0,
  clientsHelped = null,
  presaleInCount = 0,
  presaleDisplayIn = 0,
  presaleSpotCap = 50,
  vslVideoUrl = null,
  vslPoster = null,
  vslTitle = null,
  vslDurationLabel = null,
  vslCaption = null,
  vslAspectRatio = "16/9",
}: PresaleLandingProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [countryCode, setCountryCode] = useState("US");
  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    trackLandingPageOpened(cardReserve ? "creator_presale" : "creator_presale", {
      handle,
      coach_id: coachId,
      card_reserve: cardReserve,
    });
    if (cardReserve) {
      track("presale_reserve_viewed", { handle, coach_id: coachId });
    }
  }, [handle, coachId, cardReserve]);

  const closeModal = useCallback(() => setModalOpen(false), []);
  const openModal = useCallback(() => {
    setModalOpen(true);
    track(cardReserve ? "presale_reserve_opened" : "presale_form_opened", {
      handle,
      coach_id: coachId,
    });
  }, [handle, coachId, cardReserve]);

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
  const launchWhen = launchAt ? formatLaunchDate(launchAt) : null;
  const launchInstant = launchAt ? new Date(launchAt) : null;
  const chargeNow = Boolean(
    cardReserve &&
      (!launchInstant ||
        Number.isNaN(launchInstant.getTime()) ||
        launchInstant.getTime() <= Date.now()),
  );
  const spotCap = Math.max(50, presaleSpotCap || 50);
  const inCount = Math.max(0, presaleInCount || 0);
  const displayIn = Math.max(0, presaleDisplayIn || 0);
  const fillPct = Math.min(100, Math.round((inCount / spotCap) * 100));
  const helpingLine =
    !chargeNow
      ? displayIn > 0
        ? `${displayIn.toLocaleString("en-US")} in · filling ${spotCap.toLocaleString("en-US")} spots`
        : `We're filling ${spotCap.toLocaleString("en-US")} spots before launch`
      : clientsHelped != null && clientsHelped >= 20
        ? `Join ${clientsHelped.toLocaleString()}+ more rn`
        : "Join 20+ more rn";
  const steps = presaleSteps(launchWhen, cardReserve, chargeNow, depositCents);
  const todayLabel = formatDepositToday(depositCents);
  const isDuo = Boolean(coachingDuo && coachingDuo.coaches.length >= 1);
  const duoLayout = coachingDuo?.layout ?? "equal";
  const duoPhotos = isDuo
    ? coachingDuo!.coaches.map((c) => ({ name: c.name, photoUrl: c.photoUrl }))
    : undefined;
  // Equal co-hosts share top billing: the hero title becomes their combined name.
  const communityName =
    isDuo && duoLayout === "equal" ? communityNameFor(coachingDuo!) : null;
  const heroName = communityName ?? brandName;
  // Only pluralize the motto when both coaches share top billing. A host +
  // squad layout still centers one coach ("I'm…"), not the community ("We're…").
  const heroMotto = communityName ? toCommunityVoice(motto) : motto;
  // Community pages announce both coaches by name (and read in the plural).
  const launchSubject = communityName ?? (displayName || brandName).trim();
  const launchVerb = communityName ? "are" : "is";
  const planTitle = isDuo ? "Coaching Community" : "Monthly Coaching";
  const planSubtitle = isDuo
    ? "Two coaches, one community, all in the FitFo app"
    : "Full online coaching in the FitFo app";
  const pricingFeatures = isDuo
    ? ["Two coaches in your corner", ...PRICING_FEATURES.slice(1)]
    : PRICING_FEATURES;

  async function onSubmit(
    e: FormEvent,
    audienceQuiz: Record<PresaleQuizQuestionId, string>,
  ) {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError("Enter your name.");
      return;
    }
    const e164 = toE164(phone, countryByCode(countryCode).dial);
    if (!isValidE164(e164)) {
      setError("Enter a valid phone number with area code.");
      return;
    }
    setStatus("loading");
    setError(null);
    try {
      await joinPresale({
        handle,
        name: name.trim(),
        phone: e164,
        source: "storefront",
        audience_quiz: audienceQuiz,
      });
      trackEmailPhoneCaptured({
        handle,
        coach_id: coachId,
        source: "storefront",
        page: "creator_presale",
        has_phone: true,
        has_email: false,
      });
      setStatus("done");
      setModalOpen(false);
    } catch {
      setError("Something went wrong. Try again.");
      setStatus("idle");
    }
  }

  return (
    <main
      className={`flex min-h-screen w-full flex-col bg-bg lg:flex-row ${
        status !== "done"
          ? "pb-[calc(7.5rem+env(safe-area-inset-bottom))]"
          : "pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
      }`}
    >
      <CoachBrandPanel
        brandName={heroName}
        displayName={communityName ? undefined : displayName}
        motto={heroMotto}
        bio={bio}
        specialties={specialties}
        certification={certification}
        profilePhotoUrl={profilePhotoUrl}
        socialLinks={socialLinks}
        duoPhotos={duoPhotos}
        duoLayout={duoLayout}
      />

      <CoachRightPanel align="start">
        {status === "done" ? (
          <Confirmation
            brandName={brandName}
            founding={founding}
            followHref={followHref}
            followLabel={followLabel}
            bundledCreators={bundledCreators}
            firstName={firstName}
            launchWhen={launchWhen}
          />
        ) : (
          <div className="fo-presale-rise">
            {/* Phone: video first. Desktop: copy first, video under the pitch. */}
            <div className="flex flex-col">
              <CoachVslPlayer
                url={vslVideoUrl}
                poster={vslPoster}
                title={vslTitle ?? undefined}
                durationLabel={vslDurationLabel}
                caption={vslCaption}
                aspectRatio={vslAspectRatio}
                className="order-1 mt-0 lg:order-2 lg:mt-7"
              />

              <div
                className={`order-2 lg:order-1 ${
                  vslVideoUrl ? "mt-7 lg:mt-0" : ""
                }`}
              >
                <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-primary">
                  {chargeNow ? "Open now" : launchWhen ? `Opens ${launchWhen}` : "Coming soon"}
                </p>
                <h2
                  className="mt-2 text-[30px] font-bold leading-[1.05] tracking-[-0.02em] text-text-primary sm:text-[34px]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {chargeNow ? "Join now" : cardReserve ? "Reserve your spot" : "Get early access"}
                </h2>
                <p className="mt-2 text-[13px] font-semibold text-text-secondary">
                  {helpingLine}
                </p>
                {!chargeNow ? (
                  <div className="mt-3">
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-500"
                        style={{ width: `${Math.max(fillPct, inCount > 0 ? 4 : 0)}%` }}
                      />
                    </div>
                    <p className="mt-1.5 text-[11px] font-medium tabular-nums text-text-muted">
                      {inCount > 0
                        ? `${inCount.toLocaleString("en-US")} in · ${spotCap.toLocaleString("en-US")} this wave`
                        : `${spotCap.toLocaleString("en-US")} spots this wave`}
                    </p>
                  </div>
                ) : null}
                <p className="mt-3 text-[14.5px] leading-relaxed text-text-secondary">
                  {chargeNow
                    ? `${launchSubject} ${launchVerb} live. Read what's included, then join${founding ? ` at ${founding}` : ""}. Charged today.`
                    : launchWhen
                      ? cardReserve
                        ? `${launchSubject} opens ${launchWhen}. ${
                            depositCents > 0
                              ? `Pay ${formatDepositAmount(depositCents)} today to lock your spot`
                              : "Save your card to lock your spot"
                          }${founding ? ` at ${founding}` : ""}. ${todayLabel} — you're charged ${launchWhen}.`
                        : `${launchSubject} ${launchVerb} launching ${launchWhen}. Join the waitlist now. It's free today${founding ? `, and founding coaching is ${founding} starting that day` : ""}.`
                      : `${launchSubject} ${launchVerb} launching soon. Read what's included, then leave your number and we'll text you the second it opens.`}
                </p>
              </div>
            </div>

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
                        {planTitle}
                      </p>
                      <p className="mt-0.5 text-[13px] text-text-secondary">
                        {planSubtitle}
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
                    {pricingFeatures.map((f) => (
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
                  <Lock size={12} />{" "}
                  {chargeNow
                    ? `Founding rate · ${founding} billed today`
                    : launchWhen
                      ? `${todayLabel} · you're charged ${launchWhen} · lock in this rate for life`
                      : "Lock in this rate for life."}
                </p>
              </div>
            ) : null}

            {/* How it works */}
            <div className="mt-9 border-t border-border-soft pt-7">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-text-muted">
                How it works
              </p>
              <ol className="mt-4 grid gap-4">
                {steps.map((step, i) => (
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
        <div
          className="fixed inset-x-0 bottom-0 z-40 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:pb-5 sm:pt-4"
          style={{
            background:
              "linear-gradient(180deg, rgba(255,255,255,0) 0%, rgba(255,255,255,.03) 55%, rgba(255,255,255,.05) 100%)",
            backdropFilter: "blur(32px) saturate(190%)",
            WebkitBackdropFilter: "blur(32px) saturate(190%)",
            borderTop: "1px solid rgba(255,255,255,.12)",
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,.12), 0 -18px 44px -28px rgba(0,0,0,.7)",
          }}
        >
          <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-2.5">
            <button
              type="button"
              onClick={openModal}
              className="group relative flex h-14 w-full select-none items-center justify-center gap-2 overflow-hidden rounded-2xl px-6 text-[16px] font-bold tracking-[-0.01em] text-white transition-transform duration-150 hover:-translate-y-0.5 active:scale-[0.98] sm:h-[60px] sm:text-[17px]"
              style={{
                background: "#ff5a14",
                boxShadow: "0 16px 44px -14px rgba(255,90,20,.9)",
              }}
            >
              <span
                aria-hidden
                className="fo-presale-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/40"
              />
              <span className="relative z-1 flex items-center gap-2">
                {chargeNow ? "Join now" : cardReserve ? "Reserve your spot" : "Get early access"}
                <ArrowRight size={18} />
              </span>
            </button>
            <p className="text-center text-[12px] leading-relaxed text-text-muted">
              {chargeNow && founding ? (
                <>
                  <span className="font-semibold text-text-secondary">
                    {founding} charged today.
                  </span>
                </>
              ) : cardReserve && launchWhen ? (
                <>
                  {todayLabel}.{" "}
                  <span className="font-semibold text-text-secondary">
                    {founding
                      ? `You're charged ${launchWhen} · ${founding} after.`
                      : `You're charged ${launchWhen}.`}
                  </span>
                </>
              ) : launchWhen ? (
                <>
                  Free to join.{" "}
                  <span className="font-semibold text-text-secondary">
                    {founding
                      ? `${founding} starts ${launchWhen}.`
                      : `Billing starts ${launchWhen}.`}
                  </span>
                </>
              ) : (
                <>
                  Free to apply.{" "}
                  <span className="font-semibold text-text-secondary">No payment now.</span>
                </>
              )}
            </p>
          </div>
        </div>
      ) : null}

      {/* Phone-capture modal */}
      {modalOpen ? (
        cardReserve ? (
          <PresaleReserveModal
            handle={handle}
            coachId={coachId}
            coachName={launchSubject}
            chargeNow={chargeNow}
            depositCents={depositCents}
            founding={founding}
            launchWhen={launchWhen}
            onClose={closeModal}
          />
        ) : (
          <PresaleModal
            brandName={brandName}
            handle={handle}
            coachId={coachId}
            name={name}
            phone={phone}
            countryCode={countryCode}
            status={status}
            error={error}
            launchWhen={launchWhen}
            founding={founding}
            onName={setName}
            onPhone={setPhone}
            onCountry={setCountryCode}
            onSubmit={onSubmit}
            onClose={closeModal}
          />
        )
      ) : null}
    </main>
  );
}

function PresaleReserveModal({
  handle,
  coachId,
  coachName,
  chargeNow,
  depositCents = 0,
  launchWhen,
  founding,
  onClose,
}: {
  handle: string;
  coachId?: string | null;
  coachName?: string | null;
  chargeNow: boolean;
  depositCents?: number;
  launchWhen: string | null;
  founding: string | null;
  onClose: () => void;
}) {
  const [audienceQuiz, setAudienceQuiz] = useState<Record<
    PresaleQuizQuestionId,
    string
  > | null>(null);
  const todayLabel = formatDepositToday(depositCents);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Reserve your spot"
    >
      <div
        className="fo-presale-rise relative flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-border-soft bg-surface shadow-2xl sm:max-h-[88dvh] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 border-b border-border-soft px-6 pb-4 pt-6 sm:p-7 sm:pb-5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-text-muted transition hover:bg-white/10 hover:text-text-primary"
          >
            <X size={18} />
          </button>

         
          <h2
            className="mt-2 text-[26px] font-bold leading-[1.1] tracking-[-0.02em] text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {chargeNow ? "Join now" : "Reserve your spot"}
          </h2>
          <p className="mt-2 text-[14px] leading-relaxed text-text-secondary">
            {chargeNow
              ? `Pay${founding ? ` ${founding}` : ""} today to lock in the founding rate and start coaching right away.`
              : launchWhen
                ? depositCents > 0
                  ? `Pay ${formatDepositAmount(depositCents)} today to lock in the founding rate${founding ? ` (${founding})` : ""}. You're charged ${launchWhen}.`
                  : `Save your card to lock in the founding rate${founding ? ` (${founding})` : ""}. ${todayLabel}. You're charged ${launchWhen}.`
                : depositCents > 0
                  ? `Pay ${formatDepositAmount(depositCents)} today to lock in the founding rate.`
                  : "Save your card to lock in the founding rate. You won't be charged today."}
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5 sm:px-7 sm:pb-7">
          {!audienceQuiz ? (
            <PresaleAudienceQuiz
              variant="light"
              onComplete={(answers) => {
                setAudienceQuiz(answers);
                trackPresaleQuizCompleted({
                  handle,
                  coach_id: coachId,
                  source: "storefront_reserve",
                  page: "creator_presale",
                  ...answers,
                });
              }}
            />
          ) : (
            <PresaleReserveCheckout
              handle={handle}
              coachId={coachId}
              coachName={coachName}
              chargeNow={chargeNow}
              depositCents={depositCents}
              launchWhen={launchWhen}
              audienceQuiz={audienceQuiz}
              onBackToQuiz={() => setAudienceQuiz(null)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function PresaleModal({
  brandName,
  handle,
  coachId,
  name,
  phone,
  countryCode,
  status,
  error,
  launchWhen,
  founding,
  onName,
  onPhone,
  onCountry,
  onSubmit,
  onClose,
}: {
  brandName: string;
  handle: string;
  coachId?: string | null;
  name: string;
  phone: string;
  countryCode: string;
  status: "idle" | "loading" | "done";
  error: string | null;
  launchWhen: string | null;
  founding: string | null;
  onName: (v: string) => void;
  onPhone: (v: string) => void;
  onCountry: (v: string) => void;
  onSubmit: (
    e: FormEvent,
    audienceQuiz: Record<PresaleQuizQuestionId, string>,
  ) => void;
  onClose: () => void;
}) {
  const [countryOpen, setCountryOpen] = useState(false);
  const [step, setStep] = useState<"quiz" | "contact">("quiz");
  const [audienceQuiz, setAudienceQuiz] = useState<Record<
    PresaleQuizQuestionId,
    string
  > | null>(null);
  const country = countryByCode(countryCode);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm sm:p-6"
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
          {step === "quiz"
            ? "Four quick taps so we can tailor coaching to you, then add your name and number."
            : launchWhen
              ? `Add your name and number. It's free today${founding ? `. Founding coaching is ${founding} starting ${launchWhen}` : `. Billing starts ${launchWhen}`}. We'll text you before launch to save your card.`
              : "Add your name and number to apply. It's free. We'll text you the moment your spot opens."}
        </p>

        {step === "quiz" ? (
          <div className="mt-5">
            <PresaleAudienceQuiz
              variant="light"
              onComplete={(answers) => {
                setAudienceQuiz(answers);
                trackPresaleQuizCompleted({
                  handle,
                  coach_id: coachId,
                  source: "storefront",
                  page: "creator_presale",
                  ...answers,
                });
                setStep("contact");
              }}
            />
          </div>
        ) : (
        <form
          onSubmit={(e) => {
            if (!audienceQuiz) return;
            onSubmit(e, audienceQuiz);
          }}
          className="mt-5 grid gap-3"
        >
          <button
            type="button"
            onClick={() => setStep("quiz")}
            className="text-left text-[13px] text-text-muted underline-offset-2 hover:text-text-secondary hover:underline"
          >
            ← Back to quiz
          </button>
          <input
            value={name}
            onChange={(e) => onName(e.target.value)}
            placeholder="Your name"
            autoComplete="name"
            required
            autoFocus
            className="h-[52px] w-full rounded-xl border border-border-soft bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setCountryOpen(true)}
              aria-haspopup="dialog"
              aria-label={`Country: ${country.name} (+${country.dial})`}
              className="flex h-[52px] shrink-0 items-center gap-1.5 rounded-xl border border-border-soft bg-surface-muted px-3.5 text-[15px] text-text-primary outline-none transition hover:bg-white/[0.06] focus:border-primary"
            >
              <span className="text-[17px] leading-none">{country.flag}</span>
              <span className="font-medium">+{country.dial}</span>
              <span aria-hidden className="text-[9px] text-text-muted">
                ▼
              </span>
            </button>
            <input
              value={phone}
              onChange={(e) => onPhone(e.target.value)}
              inputMode="tel"
              autoComplete="tel"
              placeholder="Phone number"
              required
              className="h-[52px] w-full flex-1 rounded-xl border border-border-soft bg-surface-muted px-4 text-[15px] text-text-primary outline-none transition focus:border-primary placeholder:text-text-muted/70"
            />
          </div>

          {error ? <p className="text-[13px] text-red-400">{error}</p> : null}

          <button
            type="submit"
            disabled={status === "loading"}
            className="group relative mt-1 flex h-[54px] w-full items-center justify-center gap-2 overflow-hidden rounded-2xl px-6 text-[15px] font-bold tracking-[-0.01em] text-white transition hover:-translate-y-0.5 disabled:opacity-50"
            style={{
              background: "#ff5a14",
              boxShadow: "0 12px 36px -12px rgba(255,90,20,.85)",
            }}
          >
            <span
              aria-hidden
              className="fo-presale-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/40"
            />
            {status === "loading" ? (
              <span className="relative z-1 h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            ) : (
              <span className="relative z-1 flex items-center gap-2">
                Notify me at launch
                <ArrowRight size={17} />
              </span>
            )}
          </button>
          <p className="flex items-center justify-center gap-1.5 text-[12.5px] text-text-muted">
            <Lock size={13} />{" "}
            {launchWhen
              ? `$0 today · ${founding ? `${founding} starts ${launchWhen}` : `billing starts ${launchWhen}`}`
              : "No payment now."}
          </p>
        </form>
        )}
      </div>

      {countryOpen ? (
        <CountryPicker
          selected={country}
          onSelect={(code) => {
            onCountry(code);
            setCountryOpen(false);
          }}
          onClose={() => setCountryOpen(false)}
        />
      ) : null}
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
  launchWhen,
}: {
  brandName: string;
  founding: string | null;
  followHref?: string;
  followLabel: string | null;
  bundledCreators?: BundledCreator[];
  firstName?: string;
  launchWhen?: string | null;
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
        {launchWhen
          ? `We'll text you before ${launchWhen} to save your card and lock your spot. Coaching${founding ? ` (${founding})` : ""} starts that day.`
          : `We'll text you when ${brandName} opens. You're first in line.`}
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
        {presaleSteps(launchWhen ?? null).map((step, i) => (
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
            className="group relative mt-3 flex h-[54px] w-full items-center justify-center gap-2 overflow-hidden rounded-2xl px-6 text-[15px] font-bold tracking-[-0.01em] text-white transition hover:-translate-y-0.5"
            style={{
              background: "#ff5a14",
              boxShadow: "0 12px 36px -12px rgba(255,90,20,.85)",
            }}
          >
            <span
              aria-hidden
              className="fo-presale-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/40"
            />
            <span className="relative z-1 flex items-center gap-2">
              <InstagramIcon size={14} />
              {followLabel}
            </span>
          </a>
        </div>
      ) : null}
    </div>
  );
}
