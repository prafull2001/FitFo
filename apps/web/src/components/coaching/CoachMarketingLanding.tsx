"use client";

import Image from "next/image";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { PresaleReserveCheckout } from "@/app/[handle]/checkout/PresaleReserveCheckout";
import {
  InstagramIcon,
  formatMoney,
  instagramHandle,
  type SocialLinks,
} from "@/app/[handle]/coachBrand";
import {
  communityNameFor,
  duoPhotosFor,
  toCommunityVoice,
  type CoachingDuo,
} from "@/app/[handle]/coachingDuos";
import { FitFoAppShowcase } from "@/components/site/FitFoAppShowcase";
import {
  landingDiscountLabel,
  useLandingDiscount,
} from "@/hooks/useLandingDiscount";
import { trackJoinNowClicked } from "@/lib/analytics";
import { repairMottoPromise } from "@fitfo/coach-profile";
import {
  fillLandingTokens,
  type LandingCopy,
} from "@/lib/landingCopy";
import type { LandingPriceOffer } from "@/lib/landingPriceOffers";
import {
  isBundleOffer,
  offerCadenceLabel,
  offerIntervalCount,
  dailyPriceLabel,
  offerPriceSuffix,
  offerThenLine,
  sanitizeOfferDisplayName,
} from "@/lib/landingPriceOffers";
import { SITE_LOGO_SRC } from "@/lib/siteUrls";

export type { LandingPriceOffer } from "@/lib/landingPriceOffers";

const DISPLAY_FONT = "var(--font-sans), ui-sans-serif, system-ui, sans-serif";

function weekCopy(name: string) {
  return [
    {
      day: "Day 1",
      title: "Start in minutes",
      body: `Pay, open FitFo. ${name} locks in your first plan.`,
    },
    {
      day: "Train days",
      title: "Sessions that fit",
      body: "Built around the days you can train. Life gets busy. Next week bends.",
    },
    {
      day: "Check-ins",
      title: `${name} stays on it`,
      body: "Log weight, sessions, how you feel. They review it and adjust next week.",
    },
    {
      day: "Weekly",
      title: "Plan vs reality",
      body: `${name} reviews what you logged and adjusts.`,
    },
  ] as const;
}

function docsCopy(name: string) {
  return [
    {
      title: "Onboarding",
      body: `${name} reviews your schedule, gear, and goal, then approves the plan.`,
    },
    {
      title: "Training",
      body: "Sessions match your days and equipment. Bad week? The plan bends.",
    },
    {
      title: "Check-ins",
      body: `Quick updates. ${name} reviews what you logged on your check-in.`,
    },
    {
      title: "Nutrition",
      body: `Targets from what you logged. ${name} approves every change.`,
    },
    {
      title: "Community",
      body: `${name} posts and replies as themselves.`,
    },
    {
      title: "Membership",
      body: "Pay today, then monthly. Cancel anytime. Lives in FitFo.",
    },
  ] as const;
}

function faqsCopy(name: string) {
  return [
    {
      q: "Who builds my plan?",
      a: `${name}. They approve your plan and review your check-ins each week.`,
    },
    {
      q: "What am I charged?",
      a: "Today for your first period, then monthly. Cancel anytime.",
    },
    {
      q: "Do I need a gym?",
      a: "No. Built from your equipment, schedule, and level.",
    },
    {
      q: "How is this different from an app?",
      a: `${name} reviews what you actually did each week. The plan bends around your life.`,
    },
    {
      q: "What happens after I pay?",
      a: "Get your code, download FitFo, redeem. You’re in.",
    },
  ] as const;
}

export type CoachMarketingLandingProps = {
  handle: string;
  coachId?: string | null;
  brandName: string;
  displayName?: string;
  motto?: string;
  bio?: string;
  profilePhotoUrl?: string | null;
  priceCents: number;
  currency?: string;
  /** Multiple subscription price points; when 2+, buyers pick before checkout. */
  offers?: LandingPriceOffer[];
  socialLinks?: SocialLinks;
  vslVideoUrl?: string | null;
  vslPoster?: string | null;
  testimonials?: string[];
  specialties?: string[];
  /** Coach-edited landing overrides from the dashboard. */
  landingCopy?: LandingCopy | null;
  /** 2:1 / community config — equal layout uses community name + plural voice. */
  coachingDuo?: CoachingDuo | null;
  /** Sticky second-row link to fitfo.app/<handle>/webinar. */
  liveRsvpEnabled?: boolean;
};

function highlightPhrase(text: string, phrase: string): ReactNode {
  if (!phrase || !text.includes(phrase)) return text;
  const parts = text.split(phrase);
  return parts.flatMap((part, i) =>
    i === 0
      ? [part]
      : [
          <em key={i} className="not-italic font-medium text-[#ff6a2c]">
            {phrase}
          </em>,
          part,
        ],
  );
}

/** Duo names stay one unit so both headline lines are always 4 words. */
function heroNameUnit(name: string): string {
  return name.trim().replace(/\s+&\s+/g, "\u00a0&\u00a0");
}

/** Split copy into two lines with the same word count (ceil/floor halves). */
function splitEvenWordLines(text: string): [string, string] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return [text.trim(), ""];
  const mid = Math.ceil(words.length / 2);
  return [words.slice(0, mid).join(" "), words.slice(mid).join(" ")];
}

function BalancedHeroHeadline({
  name,
  priceLabel,
  priceTail,
}: {
  name: string;
  priceLabel: string;
  /** Completes a 4-word second line after "from {price}" — e.g. "a month". */
  priceTail: string;
}) {
  return (
    <span className="flex flex-col gap-0.5">
      <span>{heroNameUnit(name)} on your plan</span>
      <span>
        from{" "}
        <em className="not-italic font-medium text-[#ff6a2c]">{priceLabel}</em>
        {` ${priceTail}`}
      </span>
    </span>
  );
}

function useInView<T extends HTMLElement = HTMLElement>() {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      const id = requestAnimationFrame(() => setInView(true));
      return () => cancelAnimationFrame(id);
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            setInView(true);
            io.disconnect();
            break;
          }
        }
      },
      { threshold: 0.18, rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return { ref, inView };
}

function Reveal({
  children,
  delay = 0,
  className,
  style,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const { ref, inView } = useInView<HTMLDivElement>();
  return (
    <div
      ref={ref}
      className={`fo-reveal${inView ? " is-in" : ""}${className ? ` ${className}` : ""}`}
      style={{ transitionDelay: `${delay}s`, ...style }}
    >
      {children}
    </div>
  );
}

function Eyebrow({ children, center }: { children: ReactNode; center?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-[#ff8a4c] ${
        center ? "justify-center" : ""
      }`}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff6a2c]" />
      {children}
    </span>
  );
}

function CtaButton({
  onClick,
  children,
  className = "",
  size = "md",
}: {
  onClick: () => void;
  children: ReactNode;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center justify-center rounded-full bg-[#ff5a14] font-semibold text-white transition hover:brightness-110 ${
        size === "sm" ? "h-9 px-4 text-[13px]" : "h-12 px-6 text-[15px]"
      } ${className}`}
      style={{ boxShadow: "0 14px 36px -14px rgba(255,90,20,.85)" }}
    >
      {children}
    </button>
  );
}

function OfferPriceDisplay({
  offer,
  currency,
  compareAtCents,
  size = "md",
}: {
  offer: LandingPriceOffer;
  currency: string;
  compareAtCents?: number | null;
  size?: "sm" | "md" | "lg";
}) {
  const amount = formatMoney(offer.amount_cents, offer.currency || currency);
  const compareAt =
    compareAtCents && compareAtCents > offer.amount_cents
      ? formatMoney(compareAtCents, offer.currency || currency)
      : null;
  const savings =
    compareAtCents && compareAtCents > offer.amount_cents
      ? formatMoney(compareAtCents - offer.amount_cents, offer.currency || currency)
      : null;
  const amountClass =
    size === "lg" ? "text-[1.5rem]" : size === "sm" ? "text-[0.95rem]" : "text-[1.25rem]";

  return (
    <span className="flex shrink-0 flex-col items-end leading-none">
      {compareAt && savings ? (
        <span className="mb-1 flex items-center gap-1.5 text-[10.5px] font-semibold">
          <span className="text-[#71717a] line-through">{compareAt}</span>
          <span className="text-[#ff8a4c]">Save {savings}</span>
        </span>
      ) : null}
      <span
        className={`${amountClass} font-bold tracking-[-0.02em] text-[#f5f5f4]`}
        style={{ fontFamily: DISPLAY_FONT }}
      >
        {amount}
        <span className="ml-0.5 text-[0.7em] font-semibold text-[#a1a1aa]">
          {offerPriceSuffix(offer).trimStart()}
        </span>
      </span>
    </span>
  );
}

/**
 * Full-page marketing landing (Jesse-style hero + VSL). Used for solo coaches
 * and equal 2:1 communities — same component, community branding when duo set.
 */
export function CoachMarketingLanding({
  handle,
  coachId,
  brandName,
  displayName,
  motto,
  bio,
  profilePhotoUrl,
  priceCents,
  currency = "usd",
  offers = [],
  socialLinks,
  vslVideoUrl,
  vslPoster,
  testimonials = [],
  specialties: _specialties = [],
  landingCopy = null,
  coachingDuo = null,
  liveRsvpEnabled = false,
}: CoachMarketingLandingProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [modalStep, setModalStep] = useState<"plan" | "checkout">("checkout");
  const [stickyVisible, setStickyVisible] = useState(false);
  const [vslPlaying, setVslPlaying] = useState(false);
  const [vslError, setVslError] = useState(false);
  const vslRef = useRef<HTMLVideoElement>(null);

  const pricedOffers = useMemo(() => {
    const fromProps = (offers ?? []).filter((o) => o.amount_cents > 0 && o.id);
    if (fromProps.length) {
      return [...fromProps].sort((a, b) => a.amount_cents - b.amount_cents);
    }
    if (priceCents > 0) {
      return [
        {
          id: "",
          name: "Monthly coaching",
          amount_cents: priceCents,
          currency,
        },
      ];
    }
    return [];
  }, [offers, priceCents, currency]);
  const multiTier = pricedOffers.length > 1;
  const [selectedOfferId, setSelectedOfferId] = useState<string>(
    () => pricedOffers[0]?.id || "",
  );
  useEffect(() => {
    if (!pricedOffers.length) return;
    if (!pricedOffers.some((o) => o.id === selectedOfferId)) {
      setSelectedOfferId(pricedOffers[0].id);
    }
  }, [pricedOffers, selectedOfferId]);
  const selectedOffer =
    pricedOffers.find((o) => o.id === selectedOfferId) ?? pricedOffers[0] ?? null;
  const activePriceCents = selectedOffer?.amount_cents ?? priceCents;
  const selectedIsBundle = isBundleOffer(selectedOffer);
  const selectedPriceSuffix = offerPriceSuffix(selectedOffer);

  const isEqualCommunity = Boolean(
    coachingDuo &&
      (coachingDuo.layout ?? "equal") === "equal" &&
      coachingDuo.coaches.length >= 2,
  );
  const duoFirstNames = new Set(
    (coachingDuo?.coaches ?? []).map((coach) =>
      coach.name.trim().split(/\s+/)[0]?.toLowerCase(),
    ),
  );
  const isJacobNunoCommunity =
    isEqualCommunity && duoFirstNames.has("jacob") && duoFirstNames.has("nuno");
  const standardDuoMonthlyCents = isJacobNunoCommunity
    ? Math.max(
        0,
        ...pricedOffers
          .filter(
            (offer) =>
              !isBundleOffer(offer) &&
              String(offer.billing_interval || "month").toLowerCase() === "month" &&
              offerIntervalCount(offer) === 1,
          )
          .map((offer) => offer.amount_cents),
      )
    : 0;
  const communityOfferId = isJacobNunoCommunity
    ? pricedOffers
        .filter(
          (offer) =>
            !isBundleOffer(offer) &&
            String(offer.billing_interval || "month").toLowerCase() === "month" &&
            offerIntervalCount(offer) === 1,
        )
        .sort((a, b) => a.amount_cents - b.amount_cents)[0]?.id
    : null;
  const offerDisplayName = (offer: LandingPriceOffer | null | undefined) => {
    if (!offer) return "this plan";
    if (!isJacobNunoCommunity) return sanitizeOfferDisplayName(offer.name);
    if (isBundleOffer(offer) || offerIntervalCount(offer) > 1) {
      return "Bundled 2:1 Coaching";
    }
    if (offer.id === communityOfferId) return "Community";
    return "2:1 Coaching";
  };
  const offerCompareAtCents = (offer: LandingPriceOffer | null | undefined) => {
    if (!offer) return null;
    if (offer.compare_at_cents && offer.compare_at_cents > offer.amount_cents) {
      return offer.compare_at_cents;
    }
    const count = offerIntervalCount(offer);
    if (isJacobNunoCommunity && count > 1 && standardDuoMonthlyCents > 0) {
      return standardDuoMonthlyCents * count;
    }
    return null;
  };
  const selectedCompareAtCents = offerCompareAtCents(selectedOffer);
  const selectedSavingsCents =
    selectedCompareAtCents && selectedCompareAtCents > activePriceCents
      ? selectedCompareAtCents - activePriceCents
      : 0;
  const communityName = isEqualCommunity
    ? communityNameFor(coachingDuo!)
    : null;
  const duoPhotos = isEqualCommunity ? duoPhotosFor(coachingDuo!) : [];
  const coachName =
    communityName || (displayName || brandName).trim() || "your coach";
  const coachFirstName = communityName || coachName.split(/\s+/)[0] || coachName;
  const brandMark = communityName
    ? communityName
    : coachName.split(/\s+/)[0] || "Coach";
  const photo =
    profilePhotoUrl?.trim() ||
    duoPhotos.find((p) => p.photoUrl)?.photoUrl ||
    (handle.toLowerCase() === "gabeoreki" ? "/assets/team/gabe.jpg" : null);
  const vslSrc = (vslVideoUrl || "").trim();
  const vslPosterSrc = (vslPoster || photo || "").trim();
  const landingDiscount = useLandingDiscount(handle, activePriceCents);
  const isIntroWeek = Boolean(landingDiscount?.isIntroWeek);
  const fullMonthlyLabel = formatMoney(activePriceCents, currency);
  const fromPriceLabel = multiTier
    ? formatMoney(pricedOffers[0]?.amount_cents ?? activePriceCents, currency)
    : fullMonthlyLabel;
  // Percent-off: CTAs show the discounted monthly rate. Intro-week: CTAs show
  // the coach-set intro price today, with full monthly as the "then" rate.
  const monthlyLabel =
    landingDiscount &&
    !isIntroWeek &&
    landingDiscount.discountedPriceCents > 0
      ? formatMoney(landingDiscount.discountedPriceCents, currency)
      : fullMonthlyLabel;
  const todayLabel =
    isIntroWeek && landingDiscount?.intro_price_cents === 0
      ? "Free"
      : isIntroWeek && landingDiscount?.intro_price_cents != null
        ? formatMoney(landingDiscount.intro_price_cents, currency)
        : monthlyLabel;
  // The ongoing rate broken down per day — $125/mo reads as ~$4 a day, which is
  // the number people actually price against (a coffee, a protein shake).
  const recurringCents =
    landingDiscount && !isIntroWeek && landingDiscount.discountedPriceCents > 0
      ? landingDiscount.discountedPriceCents
      : activePriceCents;
  const dailyLabel = dailyPriceLabel(recurringCents, currency, selectedOffer);
  const dailyLine = dailyLabel ? `About ${dailyLabel} a day.` : null;
  const ctaPriceLabel = todayLabel;
  const discountBadge = landingDiscount
    ? landingDiscountLabel(landingDiscount)
    : null;
  // Avoid "for from $X" when templates say "for {pricePhrase}".
  const freeTrial = isIntroWeek && landingDiscount?.intro_price_cents === 0;
  const introDays =
    landingDiscount?.intro_days && landingDiscount.intro_days > 0
      ? landingDiscount.intro_days
      : 7;
  const heroPricePhrase = freeTrial
    ? introDays === 7
      ? "free your first week"
      : `free for ${introDays} days`
    : isIntroWeek
      ? `${todayLabel} your first week`
      : multiTier
        ? `starting from ${fromPriceLabel}`
        : `${ctaPriceLabel} to start`;
  const tokens = {
    name: coachName,
    firstName: coachFirstName,
    price: multiTier ? fromPriceLabel : ctaPriceLabel,
    pricePhrase: heroPricePhrase,
    monthly: multiTier ? fromPriceLabel : monthlyLabel,
    fullMonthly: fullMonthlyLabel,
  };
  const fill = (template: string | undefined, fallback: string) => {
    const raw = (template || "").trim();
    return raw ? fillLandingTokens(raw, tokens) : fallback;
  };
  const ctaPrefix = fill(landingCopy?.cta_label, "Join now");
  const ctaButtonLabel = freeTrial
    ? `${ctaPrefix} free first week`
    : isIntroWeek
      ? `${ctaPrefix} ${todayLabel} first week`
      : `${ctaPrefix} ${ctaPriceLabel}`;
  const thenLine = fill(
    landingCopy?.then_line,
    selectedIsBundle && isIntroWeek
      ? freeTrial
        ? `Free ${introDays}-day trial, then ${fullMonthlyLabel} for the bundle.`
        : `Intro price today, then ${fullMonthlyLabel} for the bundle.`
      : isIntroWeek && !selectedIsBundle
        ? freeTrial
          ? `Free for ${introDays} days. ${offerThenLine(selectedOffer, fullMonthlyLabel)}`
          : offerThenLine(selectedOffer, fullMonthlyLabel)
        : offerThenLine(selectedOffer, monthlyLabel),
  );
  const customHeadlineRaw = (landingCopy?.headline || "").trim()
    ? fillLandingTokens(landingCopy!.headline!.trim(), tokens)
    : null;
  const customHeadline = customHeadlineRaw
    ? customHeadlineRaw
        .replace(/\bfor\s+starting from\b/gi, "starting from")
        .replace(/\bfor\s+from\b/gi, "starting from")
        .replace(/,\s*for\s+/gi, ", ")
    : null;
  const igUrl =
    socialLinks?.instagram_url?.trim() ||
    (handle.trim() ? `https://instagram.com/${handle.replace(/^@/, "")}` : null);
  const igHandle =
    instagramHandle(igUrl || undefined) ||
    (handle.trim() ? `@${handle.replace(/^@/, "")}` : null);
  const heroLineRaw =
    fill(landingCopy?.subcopy, "") ||
    motto?.trim() ||
    coachingDuo?.tagline?.trim() ||
    bio?.trim() ||
    null;
  const heroLine = heroLineRaw
    ? repairMottoPromise(
        (isEqualCommunity ? toCommunityVoice(heroLineRaw) : heroLineRaw) ||
          heroLineRaw,
      )
    : null;
  const defaultWeek = weekCopy(coachFirstName);
  const week =
    landingCopy?.week && landingCopy.week.length > 0
      ? landingCopy.week.map((w, i) => ({
          day: fill(w.day, defaultWeek[i]?.day ?? `Day ${i + 1}`),
          title: fill(w.title, defaultWeek[i]?.title ?? ""),
          body: fill(w.body, defaultWeek[i]?.body ?? ""),
        }))
      : defaultWeek;
  const defaultDocs = docsCopy(coachFirstName);
  const docs =
    landingCopy?.features && landingCopy.features.length > 0
      ? landingCopy.features.map((f, i) => ({
          title: fill(f.title, defaultDocs[i]?.title ?? ""),
          body: fill(f.body, defaultDocs[i]?.body ?? ""),
        }))
      : defaultDocs;
  const defaultFaqs = faqsCopy(coachFirstName);
  const baseFaqs =
    landingCopy?.faq && landingCopy.faq.length > 0
      ? landingCopy.faq
          .filter((f) => (f.q || "").trim())
          .map((f) => ({
            q: fill(f.q, ""),
            a: fill(f.a, ""),
          }))
      : defaultFaqs;
  // Spell the daily rate out here too — it's the first thing people convert the
  // monthly price into, so answering it beats leaving them to do the math.
  const faqs: readonly { q: string; a: string }[] = dailyLabel
    ? [
        ...baseFaqs,
        {
          q: "What does that work out to per day?",
          a: `About ${dailyLabel} a day. ${offerCadenceLabel(selectedOffer)}.`,
        },
      ]
    : baseFaqs;
  const weekHeading = fill(
    landingCopy?.week_heading,
    `You train. The plan keeps up. ${coachFirstName} stays on it.`,
  );
  const featuresHeading = fill(
    landingCopy?.features_heading,
    "Plain answers, feature by feature.",
  );
  const recordHeading = fill(
    landingCopy?.record_heading,
    `${coachFirstName} actually sees your week.`,
  );
  const recordBullets =
    landingCopy?.record_bullets && landingCopy.record_bullets.length > 0
      ? landingCopy.record_bullets.map((b) => fill(b, b))
      : [
          `${coachFirstName} reads your intake and approves your plan.`,
          `Rough week? ${coachFirstName} adjusts next week’s plan.`,
          "Weekly adjustments from what you logged.",
        ];
  const pricingHeading = fill(
    landingCopy?.pricing_heading,
    multiTier ? "Pick the plan that fits." : "Everything included. One price.",
  );
  const joinTitle = fill(landingCopy?.join_title, `Join ${coachFirstName}.`);
  const joinBlurb = fill(
    landingCopy?.join_blurb,
    "Pay today. Get your code. Start in FitFo.",
  );
  const winQuotes =
    landingCopy?.testimonials && landingCopy.testimonials.length > 0
      ? landingCopy.testimonials
      : testimonials;

  const openModal = useCallback(() => {
    trackJoinNowClicked({
      handle,
      source: handle,
      coach_id: coachId,
      page: "creator_storefront",
      cta: "marketing_landing",
    });
    setModalStep(multiTier ? "plan" : "checkout");
    setModalOpen(true);
  }, [multiTier, handle, coachId]);
  const closeModal = useCallback(() => {
    setModalOpen(false);
    setModalStep("checkout");
  }, []);

  useEffect(() => {
    const onScroll = () => setStickyVisible(window.scrollY > 420);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [modalOpen, closeModal]);

  const wins = winQuotes.filter(Boolean).slice(0, 6);
  const pricingIncludes =
    landingCopy?.pricing_includes && landingCopy.pricing_includes.length > 0
      ? landingCopy.pricing_includes.map((line) => fill(line, line))
      : [
          `Plan approved by ${coachFirstName}`,
          "Weekly training + nutrition reviews",
          "Weekly check-ins reviewed by your coaches",
          "Form feedback and plan changes",
          "Community in FitFo",
        ];

  return (
    <div className="relative min-h-screen w-full bg-[#070608] text-[#f5f5f4]">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#070608]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1100px] items-center justify-between px-5 py-3.5 sm:px-8">
          <Link href="/" className="flex items-center gap-2.5 no-underline">
            <Image
              src={SITE_LOGO_SRC}
              alt=""
              width={26}
              height={26}
              className="h-[26px] w-[26px] object-contain"
            />
            <span className="text-[15px] font-bold tracking-[-0.01em] text-[#f5f5f4]">
              {isEqualCommunity ? "Coaching" : (
                <>
                  <span className="text-[#ff6a2c]">{brandMark}</span>{" "}
                  <span>Coaching</span>
                </>
              )}
            </span>
          </Link>
          <CtaButton onClick={openModal} size="sm">
            {ctaButtonLabel}
          </CtaButton>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 70% 50% at 20% 0%, rgba(255,90,20,.22), transparent 60%), radial-gradient(ellipse 50% 40% at 90% 20%, rgba(255,120,40,.1), transparent 55%)",
          }}
        />
        <div className="relative mx-auto grid max-w-[1100px] gap-8 px-5 pb-16 pt-10 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-12 lg:pt-16">
          <div className="w-full max-w-[460px] justify-self-center lg:max-w-none lg:justify-self-stretch">
            <div className="overflow-hidden rounded-[28px] border border-white/12 bg-[#0c0a0b]/90 shadow-[0_28px_80px_-40px_rgba(0,0,0,0.9)] backdrop-blur-sm">
              <div className="flex flex-col gap-5 border-b border-white/[0.07] px-5 py-5 sm:gap-6 sm:px-6 sm:py-6">
                {discountBadge ? (
                  <span className="inline-flex w-fit rounded-full border border-[#ff6a2c]/40 bg-[#ff5a14]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                    {landingDiscount?.code} {discountBadge}
                  </span>
                ) : null}
                <div className="flex flex-col gap-2.5">
                  <h1
                    className="text-[clamp(1.5rem,3.4vw,2.2rem)] font-bold leading-[1.2] tracking-[-0.03em]"
                    style={{ fontFamily: DISPLAY_FONT }}
                  >
                    {customHeadline ? (
                      (() => {
                        const [line1, line2] = splitEvenWordLines(customHeadline);
                        const priceNeedle = multiTier
                          ? `starting from ${fromPriceLabel}`
                          : heroPricePhrase;
                        return (
                          <span className="flex flex-col gap-0.5">
                            <span>{line1}</span>
                            {line2 ? (
                              <span>{highlightPhrase(line2, priceNeedle)}</span>
                            ) : null}
                          </span>
                        );
                      })()
                    ) : (
                      <BalancedHeroHeadline
                        name={coachFirstName}
                        priceLabel={
                          multiTier
                            ? fromPriceLabel
                            : isIntroWeek
                              ? todayLabel
                              : ctaPriceLabel
                        }
                        priceTail={
                          isIntroWeek
                            ? "this week"
                            : multiTier
                              ? "a month"
                              : "to start"
                        }
                      />
                    )}
                  </h1>
                  {heroLine ? (
                    <p
                      className="text-[14px] leading-snug text-[#a1a1aa]"
                      style={{ fontFamily: DISPLAY_FONT }}
                    >
                      {heroLine}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-col items-stretch gap-2 sm:items-start">
                  <CtaButton onClick={openModal} size="sm" className="w-full sm:w-auto">
                    {ctaButtonLabel} →
                  </CtaButton>
                  {liveRsvpEnabled ? (
                    <Link
                      href={`/${handle}/webinar`}
                      className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full border border-[#ff6a2c]/45 bg-[#ff5a14]/10 px-4 text-[13px] font-semibold text-[#ff8a4c] no-underline transition hover:bg-[#ff5a14]/20 sm:w-auto"
                    >
                      Free live call →
                    </Link>
                  ) : null}
                  <p className="text-center text-[12px] leading-none text-[#71717a] sm:text-left">
                    {thenLine}
                  </p>
                  {dailyLine ? (
                    <p className="text-center text-[12px] leading-none text-[#a1a1aa] sm:text-left">
                      <span className="font-semibold text-[#ff8a4c]">{dailyLine}</span>
                    </p>
                  ) : null}
                </div>
              </div>

              {pricedOffers.length > 0 ? (
                <div className="flex flex-col gap-2.5 px-3 py-3.5 sm:px-4 sm:py-4">
                  <div
                    className={multiTier ? "flex flex-col gap-2" : undefined}
                    role={multiTier ? "list" : undefined}
                  >
                    {(multiTier ? pricedOffers : pricedOffers.slice(0, 1)).map(
                      (offer) => {
                        const selected = offer.id === selectedOfferId;
                        return (
                          <button
                            key={offer.id}
                            type="button"
                            role={multiTier ? "listitem" : undefined}
                            onClick={() => {
                              setSelectedOfferId(offer.id);
                              openModal();
                            }}
                            className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition ${
                              selected || !multiTier
                                ? "border-[#ff6a2c]/55 bg-[#ff5a14]/12"
                                : "border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.05]"
                            }`}
                          >
                            <span className="min-w-0">
                              <span className="block text-[12.5px] font-semibold leading-snug text-[#f5f5f4]">
                                {offerDisplayName(offer)}
                              </span>
                              <span className="mt-0.5 block text-[11px] leading-snug text-[#a1a1aa]">
                                {offerCadenceLabel(offer)}
                              </span>
                            </span>
                            <OfferPriceDisplay
                              offer={offer}
                              currency={currency}
                              compareAtCents={offerCompareAtCents(offer)}
                              size="sm"
                            />
                          </button>
                        );
                      },
                    )}
                  </div>
                  <ul className="space-y-2 px-1">
                    {pricingIncludes.slice(0, 5).map((item) => (
                      <li
                        key={item}
                        className="flex gap-2 text-[12px] leading-snug text-[#d4d4d8]"
                      >
                        <span className="mt-0.5 shrink-0 text-[#ff6a2c]">✓</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {igHandle && igUrl ? (
                <div className="border-t border-white/[0.07] px-5 py-3 sm:px-6">
                  <a
                    href={igUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-[13px] font-medium leading-none text-[#a1a1aa] transition hover:text-[#ff8a4c]"
                  >
                    <InstagramIcon size={14} />
                    {igHandle}
                  </a>
                </div>
              ) : null}
            </div>
          </div>

          <div
            id="vslFrame"
            className="relative mx-auto aspect-[9/16] w-full max-w-[320px] overflow-hidden rounded-[28px] border border-white/12 bg-[#050406] text-left shadow-[0_40px_90px_-40px_rgba(0,0,0,.95)]"
          >
            {vslSrc ? (
              <>
                <video
                  key={vslSrc}
                  ref={vslRef}
                  src={vslSrc}
                  poster={vslPosterSrc || undefined}
                  playsInline
                  controls={vslPlaying && !vslError}
                  preload={vslPosterSrc ? "none" : "metadata"}
                  className="absolute inset-0 h-full w-full object-cover"
                  onPlay={() => {
                    setVslError(false);
                    setVslPlaying(true);
                  }}
                  onEnded={() => setVslPlaying(false)}
                  onError={() => {
                    setVslPlaying(false);
                    setVslError(true);
                  }}
                />
                {!vslPlaying || vslError ? (
                  <button
                    type="button"
                    onClick={() => {
                      setVslError(false);
                      const el = vslRef.current;
                      if (!el) return;
                      el.load();
                      void el
                        .play()
                        .then(() => setVslPlaying(true))
                        .catch(() => setVslError(true));
                    }}
                    className="absolute inset-0 z-[1] flex flex-col items-center justify-center gap-3 px-6"
                    aria-label="Play video"
                  >
                    {vslPosterSrc ? (
                      <span
                        aria-hidden
                        className="absolute inset-0 bg-cover bg-center"
                        style={{
                          backgroundImage: `url(${vslPosterSrc})`,
                          filter: "brightness(0.45)",
                        }}
                      />
                    ) : null}
                    <span className="relative z-[1] flex h-16 w-16 items-center justify-center rounded-full bg-[#ff5a14] text-2xl text-white shadow-[0_12px_40px_-8px_rgba(255,90,20,.9)] transition hover:scale-105">
                      ▶
                    </span>
                    <p className="relative z-[1] text-[13px] font-medium text-[#f5f5f4]">
                      {vslError ? "Can't play here. Try Safari, or re-upload as MP4." : "Watch the video"}
                    </p>
                  </button>
                ) : null}
              </>
            ) : (
              <button
                type="button"
                onClick={openModal}
                className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center"
                aria-label="VSL placeholder. Join to start"
              >
                {photo ? (
                  <span
                    aria-hidden
                    className="absolute inset-0 bg-cover bg-center opacity-25"
                    style={{
                      backgroundImage: `url(${photo})`,
                      filter: "saturate(0.7) brightness(0.35)",
                    }}
                  />
                ) : null}
                <span className="relative z-[1] flex h-16 w-16 items-center justify-center rounded-full bg-[#ff5a14] text-2xl text-white shadow-[0_12px_40px_-8px_rgba(255,90,20,.9)]">
                  ▶
                </span>
                <p className="relative z-[1] max-w-[200px] text-[13px] leading-relaxed text-[#a1a1aa]">
                  Watch the video
                </p>
              </button>
            )}

            {duoPhotos.length >= 2 && !vslSrc ? (
              <div className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center">
                <div className="flex -space-x-6">
                  {duoPhotos.slice(0, 2).map((p, i) =>
                    p.photoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={`${p.name}-${i}`}
                        src={p.photoUrl}
                        alt=""
                        className="h-28 w-28 rounded-full border-2 border-[#070608] object-cover shadow-xl sm:h-32 sm:w-32"
                        style={{ zIndex: duoPhotos.length - i }}
                      />
                    ) : null,
                  )}
                </div>
              </div>
            ) : null}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-black/90 via-black/55 to-transparent p-5 pt-20">
              <p
                className="text-[15px] font-semibold text-white"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                {freeTrial
                  ? "Join free first week"
                  : isIntroWeek
                    ? `Join ${ctaPriceLabel} first week`
                    : `Join ${ctaPriceLabel}${selectedPriceSuffix}`}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section id="week" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal>
            <Eyebrow>What a week looks like</Eyebrow>
            <h2
              className="mt-3 max-w-[640px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold leading-tight tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              {weekHeading}
            </h2>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {week.map((w, i) => (
              <Reveal key={`${w.day}-${w.title}-${i}`} delay={i * 0.05}>
                <div className="h-full rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                    {w.day}
                  </div>
                  <h3 className="mt-2 text-[16px] font-bold text-[#f5f5f4]">{w.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#a1a1aa]">{w.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section
        id="app"
        className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8"
      >
        <div className="mx-auto max-w-[1100px]">
          <Reveal className="mx-auto max-w-[560px] text-center">
            <Eyebrow center>See the app</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              This is what it looks like inside.
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#a1a1aa]">
              Train, check in, get plan updates from {coachFirstName}. All in FitFo.
            </p>
          </Reveal>
          <FitFoAppShowcase className="mt-10" />
        </div>
      </section>

      <section id="how" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal>
            <Eyebrow>What the app actually does</Eyebrow>
            <h2
              className="mt-3 max-w-[560px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              {featuresHeading}
            </h2>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {docs.map((d, i) => (
              <Reveal key={`${d.title}-${i}`} delay={i * 0.04}>
                <div className="h-full rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                  <h3 className="text-[16px] font-bold text-[#f5f5f4]">{d.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#a1a1aa]">{d.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
          <div className="mt-12 flex flex-col items-center gap-2">
            <CtaButton onClick={openModal}>{ctaButtonLabel} →</CtaButton>
            <p className="text-[13px] text-[#71717a]">{thenLine}</p>
          </div>
        </div>
      </section>

      <section className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto grid max-w-[1100px] gap-10 lg:grid-cols-2 lg:items-center">
          <Reveal>
            <Eyebrow>{coachFirstName}, on record</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.5rem,3.2vw,2.2rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              {recordHeading}
            </h2>
            <ul className="mt-6 space-y-4">
              {recordBullets.map((line) => (
                <li
                  key={line}
                  className="flex gap-3 text-[14.5px] leading-relaxed text-[#d4d4d8]"
                >
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#ff5a14] text-[11px] font-black text-[#0a0604]">
                    ✓
                  </span>
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </Reveal>
          <Reveal delay={0.08}>
            <div className="rounded-2xl border border-white/[0.1] bg-[#100e11] p-5 shadow-[0_30px_70px_-40px_rgba(0,0,0,.9)]">
              <div className="mb-4 flex items-center justify-between">
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#71717a]">
                  Weekly check-in
                </div>
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                  Reviewed by {coachName}
                </div>
              </div>
              <div className="mb-3 rounded-xl bg-white/[0.06] px-4 py-3 text-[13.5px] leading-relaxed text-[#d4d4d8]">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#71717a]">
                  Member note
                </div>
                Rough week. Only got 2 sessions in and ate out a lot.
              </div>
              <div className="rounded-xl bg-[#ff5a14]/15 px-4 py-3 text-[13.5px] leading-relaxed text-[#f5f5f4]">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                  Plan update
                </div>
                That&apos;s a normal week, not a failed one. Thursday&apos;s session moved and
                Friday volume pulled down. Get Monday in and you&apos;re back on pace.
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {wins.length > 0 ? (
        <section id="wins" className="px-5 py-20 sm:px-8">
          <div className="mx-auto max-w-[1100px]">
            <Reveal>
              <Eyebrow>Client wins</Eyebrow>
              <h2
                className="mt-3 max-w-[560px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                What clients say.
              </h2>
            </Reveal>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {wins.map((quote, i) => (
                <Reveal key={`${i}-${quote.slice(0, 24)}`} delay={i * 0.04}>
                  <article className="flex h-full flex-col rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                    <p className="flex-1 text-[15px] leading-relaxed text-[#d4d4d8]">
                      “{quote}”
                    </p>
                  </article>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <section
        id="pricing"
        className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8"
      >
        <div className="mx-auto max-w-[520px] text-center">
          <Reveal>
            <Eyebrow center>{multiTier ? "Choose a plan" : "One membership"}</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              {pricingHeading}
            </h2>
          </Reveal>
          <Reveal delay={0.06}>
            <div className="mt-10 rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-left shadow-[0_40px_80px_-48px_rgba(0,0,0,.9)] sm:p-9">
              {multiTier ? (
                <div className="space-y-2" role="radiogroup" aria-label="Subscription plans">
                  {pricedOffers.map((offer) => {
                    const selected = offer.id === selectedOfferId;
                    return (
                      <button
                        key={offer.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setSelectedOfferId(offer.id)}
                        className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-left transition ${
                          selected
                            ? "border-[#ff6a2c]/55 bg-[#ff5a14]/10"
                            : "border-white/10 bg-white/[0.02] hover:border-white/20"
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block text-[14px] font-semibold text-[#f5f5f4]">
                            {offerDisplayName(offer)}
                          </span>
                          <span className="mt-0.5 block text-[12px] text-[#a1a1aa]">
                            {offerCadenceLabel(offer)}
                          </span>
                        </span>
                        <OfferPriceDisplay
                          offer={offer}
                          currency={currency}
                          compareAtCents={offerCompareAtCents(offer)}
                        />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div>
                  {selectedOffer ? (
                    <div className="mb-4">
                      <p className="text-[15px] font-semibold text-[#f5f5f4]">
                        {offerDisplayName(selectedOffer)}
                      </p>
                      <p className="mt-0.5 text-[12.5px] text-[#a1a1aa]">
                        {offerCadenceLabel(selectedOffer)}
                      </p>
                    </div>
                  ) : null}
                  <div
                    className="text-[clamp(2.4rem,6vw,3.2rem)] font-bold tracking-[-0.03em]"
                    style={{ fontFamily: DISPLAY_FONT }}
                  >
                    {isIntroWeek ? (
                      <>
                        {ctaPriceLabel}
                        <span className="block text-[1.1rem] font-semibold text-[#a1a1aa]">
                          {freeTrial
                            ? `${introDays}-day trial, then ${fullMonthlyLabel}`
                            : `first week, then ${fullMonthlyLabel}`}
                          {selectedPriceSuffix}
                        </span>
                      </>
                    ) : (
                      <>
                        {landingDiscount && monthlyLabel !== fullMonthlyLabel ? (
                          <span className="mr-2 text-[1.25rem] font-semibold text-[#71717a] line-through">
                            {fullMonthlyLabel}
                          </span>
                        ) : null}
                        {monthlyLabel}
                        <span className="text-[1.1rem] font-semibold text-[#a1a1aa]">
                          {selectedPriceSuffix}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )}
              {multiTier && selectedOffer ? (
                <div
                  className="mt-5 text-[clamp(1.8rem,4vw,2.4rem)] font-bold tracking-[-0.03em]"
                  style={{ fontFamily: DISPLAY_FONT }}
                >
                  {isIntroWeek ? (
                    <>
                      {ctaPriceLabel}
                      <span className="block text-[1rem] font-semibold text-[#a1a1aa]">
                        {freeTrial
                          ? `${introDays}-day trial, then ${fullMonthlyLabel}`
                          : `first week, then ${fullMonthlyLabel}`}
                        {selectedPriceSuffix}
                      </span>
                    </>
                  ) : (
                    <>
                      {selectedCompareAtCents && selectedSavingsCents > 0 ? (
                        <>
                          <span className="mr-2 text-[1.1rem] font-semibold text-[#71717a] line-through">
                            {formatMoney(selectedCompareAtCents, currency)}
                          </span>
                          <span className="mr-2 text-[0.85rem] font-semibold text-[#ff8a4c]">
                            Save {formatMoney(selectedSavingsCents, currency)}
                          </span>
                        </>
                      ) : null}
                      {landingDiscount && monthlyLabel !== fullMonthlyLabel ? (
                        <span className="mr-2 text-[1.1rem] font-semibold text-[#71717a] line-through">
                          {fullMonthlyLabel}
                        </span>
                      ) : null}
                      {monthlyLabel}
                      <span className="text-[1rem] font-semibold text-[#a1a1aa]">
                        {selectedPriceSuffix}
                      </span>
                    </>
                  )}
                </div>
              ) : null}
              {dailyLabel ? (
                <p className="mt-2 text-[15px] font-semibold text-[#ff8a4c]">
                  About {dailyLabel} a day.
                </p>
              ) : null}
              <div className="mt-2 inline-flex rounded-full border border-[#ff6a2c]/40 bg-[#ff5a14]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
                {discountBadge
                  ? `${landingDiscount?.code} ${discountBadge}`
                  : "Charged today"}
              </div>
              <ul className="mt-6 space-y-3">
                {pricingIncludes.map((item) => (
                  <li
                    key={item}
                    className="flex gap-3 text-[14px] leading-snug text-[#d4d4d8]"
                  >
                    <span className="mt-0.5 text-[#ff6a2c]">✓</span>
                    {item}
                  </li>
                ))}
              </ul>
              <CtaButton onClick={openModal} className="mt-7 w-full">
                {ctaButtonLabel} →
              </CtaButton>
              <p className="mt-3 text-center text-[13px] text-[#71717a]">
                {thenLine}
              </p>
            </div>
          </Reveal>
        </div>
      </section>

      <section id="join" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[640px]">
          <div className="rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-center sm:p-10">
            <Eyebrow center>Start today</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.5rem,3.5vw,2.1rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              {joinTitle}
            </h2>
            <p className="mx-auto mt-3 max-w-[420px] text-[15px] leading-relaxed text-[#a1a1aa]">
              {joinBlurb}
              {dailyLabel ? (
                <>
                  {" "}
                  <span className="font-semibold text-[#ff8a4c]">
                    About {dailyLabel} a day.
                  </span>
                </>
              ) : null}
            </p>
            <CtaButton onClick={openModal} className="mt-7 w-full max-w-[360px]">
              {ctaButtonLabel} →
            </CtaButton>
          </div>

          <div className="mt-16">
            <h2
              className="text-center text-[clamp(1.4rem,3vw,1.9rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Questions
            </h2>
            <div className="mt-6 space-y-2">
              {faqs.map((f) => (
                <details
                  key={f.q}
                  className="group rounded-2xl border border-white/[0.08] bg-white/[0.02] px-5 py-1 open:bg-white/[0.04]"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-4 text-left text-[15px] font-semibold text-[#f5f5f4] [&::-webkit-details-marker]:hidden">
                    {f.q}
                    <span className="text-[#71717a] transition group-open:rotate-45">+</span>
                  </summary>
                  <p className="pb-4 text-[14px] leading-relaxed text-[#a1a1aa]">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-white/[0.06] px-5 py-10 sm:px-8">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center justify-between gap-4 sm:flex-row">
          <span className="text-[14px] font-bold">
            <span className="text-[#ff6a2c]">{brandMark}</span> Coaching
          </span>
          <small className="text-[12px] text-[#52525b]">
            © {new Date().getFullYear()} Vaayu Athletics Inc
          </small>
        </div>
      </footer>

      <div
        className={`fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#070608]/95 px-4 py-2.5 backdrop-blur-xl transition ${
          stickyVisible
            ? "translate-y-0 opacity-100"
            : "pointer-events-none translate-y-4 opacity-0"
        }`}
        style={{ paddingBottom: "max(10px, env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col items-stretch gap-1">
          <div className="flex w-full items-center justify-between gap-3">
            <span className="hidden min-w-0 flex-1 truncate text-[12.5px] leading-none text-[#a1a1aa] sm:block">
              <b className="font-semibold text-[#f5f5f4]">
                {freeTrial
                  ? "Free first week."
                  : `${ctaPriceLabel} ${isIntroWeek ? "first week." : "today."}`}
              </b>{" "}
              {offerThenLine(
                selectedOffer,
                isIntroWeek ? fullMonthlyLabel : monthlyLabel,
              ).replace(/\.$/, "")}
              {dailyLabel ? (
                <span className="text-[#ff8a4c]"> · about {dailyLabel}/day</span>
              ) : null}
            </span>
            <CtaButton onClick={openModal} size="sm" className="w-full shrink-0 sm:w-auto">
              {ctaButtonLabel}
            </CtaButton>
          </div>
          {liveRsvpEnabled ? (
            <Link
              href={`/${handle}/webinar`}
              className="mx-auto text-center text-[11px] font-normal tracking-wide text-[#52525b] underline-offset-2 transition hover:text-[#a1a1aa] hover:underline"
            >
              Free live call
            </Link>
          ) : null}
        </div>
      </div>

      {modalOpen ? (
        <div
          onClick={closeModal}
          className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-6"
          style={{ background: "rgba(3,2,4,.72)" }}
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[min(92vh,720px)] w-full max-w-[440px] overflow-y-auto rounded-t-[24px] border border-white/10 bg-[#0e0c0d] p-6 shadow-[0_24px_80px_-20px_rgba(0,0,0,.85)] sm:rounded-[24px] sm:p-8"
          >
            <button
              type="button"
              onClick={closeModal}
              aria-label="Close"
              className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-[#71717a] transition hover:bg-white/8 hover:text-white"
            >
              ✕
            </button>
            {multiTier && modalStep === "plan" ? (
              <>
                <h2
                  className="pr-8 text-[clamp(22px,5vw,26px)] font-bold leading-tight tracking-[-0.02em] text-[#f5f5f4]"
                  style={{ fontFamily: DISPLAY_FONT }}
                >
                  Choose your plan
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#a1a1aa]">
                  Pick a plan or bundle with {coachFirstName}, then continue to checkout.
                </p>
                <div
                  className="mt-6 space-y-2"
                  role="radiogroup"
                  aria-label="Plans and bundles"
                >
                  {pricedOffers.map((offer) => {
                    const selected = offer.id === selectedOfferId;
                    return (
                      <button
                        key={offer.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setSelectedOfferId(offer.id)}
                        className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-left transition ${
                          selected
                            ? "border-[#ff6a2c]/55 bg-[#ff5a14]/10"
                            : "border-white/10 bg-white/[0.02] hover:border-white/20"
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-[14px] font-semibold text-[#f5f5f4]">
                            {offerDisplayName(offer)}
                          </span>
                          <span className="mt-0.5 block text-[12px] text-[#a1a1aa]">
                            {offerCadenceLabel(offer)}
                          </span>
                        </span>
                        <OfferPriceDisplay
                          offer={offer}
                          currency={currency}
                          compareAtCents={offerCompareAtCents(offer)}
                        />
                      </button>
                    );
                  })}
                </div>
                <CtaButton
                  onClick={() => setModalStep("checkout")}
                  className="mt-6 w-full"
                >
                  Continue with {offerDisplayName(selectedOffer)} →
                </CtaButton>
              </>
            ) : (
              <>
                {multiTier ? (
                  <button
                    type="button"
                    onClick={() => setModalStep("plan")}
                    className="mb-3 text-[12.5px] font-semibold text-[#ff8a4c] hover:underline"
                  >
                    ← Change plan
                  </button>
                ) : null}
                <h2
                  className="pr-8 text-[clamp(22px,5vw,26px)] font-bold leading-tight tracking-[-0.02em] text-[#f5f5f4]"
                  style={{ fontFamily: DISPLAY_FONT }}
                >
                  Join {coachName}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#a1a1aa]">
                  {selectedOffer?.name && multiTier ? (
                    <>
                      <strong className="text-[#e7e5e4]">
                        {offerDisplayName(selectedOffer)}
                      </strong>
                      {" · "}
                    </>
                  ) : null}
                  You&apos;ll pay{" "}
                  {isIntroWeek ? (
                    <strong className="text-[#e7e5e4]">
                      {freeTrial ? (
                        <>
                          nothing today{" "}
                          <span className="text-[#ff8a4c]">
                            for your {introDays}-day trial
                          </span>
                        </>
                      ) : (
                        <>
                          {ctaPriceLabel}{" "}
                          <span className="text-[#ff8a4c]">for your first week</span>
                        </>
                      )}
                    </strong>
                  ) : (
                    <>
                      <strong className="text-[#e7e5e4]">
                        {ctaPriceLabel} today
                      </strong>
                      {discountBadge ? (
                        <span className="text-[#ff8a4c]"> ({discountBadge})</span>
                      ) : null}
                    </>
                  )}
                  {`. ${offerThenLine(
                    selectedOffer,
                    isIntroWeek ? fullMonthlyLabel : monthlyLabel,
                  )}`}
                </p>
                <div className="mt-6">
                  <PresaleReserveCheckout
                    handle={handle}
                    coachId={coachId}
                    coachName={coachName}
                    chargeNow
                    offerId={selectedOffer?.id || null}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
