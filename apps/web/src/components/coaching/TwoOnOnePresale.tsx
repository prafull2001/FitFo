"use client";

import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";

import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";
import {
  fetchCheckoutStatus,
  start2on1PresaleCheckout,
  CoachingApiError,
} from "@/lib/coachingApi";
import {
  identifyCheckoutContact,
  trackCheckoutStarted,
  trackCardHoldPaymentCompleted,
  trackEmailPhoneCaptured,
  trackJoinNowClicked,
  trackLandingPageOpened,
} from "@/lib/analytics";
import { InstagramIcon } from "@/app/[handle]/coachBrand";
import { APP_STORE_URL, OPEN_APP_WEB_PATH, SITE_LOGO_SRC, buildRedeemAppUrl } from "@/lib/siteUrls";

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

// Every plan starts with a 3-day free trial. Keep in sync with the backend
// TWOON1_FREE_TRIAL_DAYS. Card is saved at checkout, $0 today, full price bills
// when the trial ends unless the member cancels.
const FREE_TRIAL_DAYS = 3;
const CHECKOUT_CONTACT_KEY = "fitfo:2on1:checkout-contact";

const MODAL_FIELD =
  "h-12 w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 text-left text-[15px] text-[#f5f5f4] outline-none transition placeholder:text-[#71717a] focus:border-primary/60 focus:bg-white/[0.06]";

const COACHES = [
  {
    name: "Jacob",
    handle: "@jacoboestreichercoaching",
    src: "/assets/team/jacob1.jpeg",
    alt: "Jacob, competitive physique coach",
    objectPosition: "center 12%",
  },
  {
    name: "Nuno",
    handle: "@nunoliftz",
    src: "/assets/team/nuno1.jpeg",
    alt: "Nuno, hypertrophy & physique coach",
    objectPosition: "38% 20%",
  },
] as const;

type TierId = "starter" | "coaching" | "bundle";

type Tier = {
  id: TierId;
  name: string;
  tagline: string;
  price: string;
  cadence: string;
  perDay: string;
  description: string;
  perks: string[];
  addOn?: string;
  recurring: string;
  cta: string;
  featured?: boolean;
};

const TIERS: Tier[] = [
  {
    id: "starter",
    name: "The Community",
    tagline: "Self-guided in the app. A coach-built program you run yourself, plus the members room.",
    price: "$29.99",
    cadence: "/mo",
    perDay: "About $0.99 a day.",
    description:
      "A program that keeps up with your week. Built by Jacob and Nuno from your intake, and it adapts to your daily check-ins.",
    perks: [
      "Program built from your intake",
      "Adapts to your week and your daily check-ins",
      "Calorie and macro targets set for you",
      "Set-by-set tracking with your last numbers",
      "Food and cardio in one place",
      "The members room with Jacob and Nuno",
    ],
    addOn: "Written meal plans: +$15/mo",
    recurring: "$29.99/mo",
    cta: "Start free · then $29.99/mo",
  },
  {
    id: "coaching",
    name: "VIP Community",
    tagline: "Coaching built around you. Jacob and Nuno write your training and your nutrition themselves, revise both as your results move, and coach you live every week.",
    price: "$124.99",
    cadence: "/mo",
    perDay: "About $4 a day.",
    description:
      "Two coaches on your goal, month to month. Jacob and Nuno write your programming and nutrition, and rewrite both around your results.",
    perks: [
      "Everything in The Community",
      "Programming written privately by Jacob and Nuno",
      "Rewritten by both coaches as your results move",
      "Nutrition written for you, adjusted to your results",
      "Time set aside for you every week",
      "Group coaching calls",
    ],
    recurring: "$124.99/mo",
    cta: "Start free · then $124.99/mo",
    featured: true,
  },
  {
    id: "bundle",
    name: "VIP Community, 3 months",
    tagline: "The full arc, coached end to end. Three months for $249.99 (reg $375), about $3 a day. Your training and nutrition authored by both coaches, then rebuilt around what your results actually do.",
    price: "$249.99",
    cadence: "/3 mo",
    perDay: "About $3 a day.",
    description:
      "The full arc, coached end to end. Same private programming and nutrition from Jacob and Nuno, billed once every 3 months.",
    perks: [
      "Everything in VIP Community",
      "Private programming and nutrition",
      "Weekly time plus coaching calls",
      "One payment covers 3 months",
    ],
    recurring: "$249.99 every 3 months",
    cta: "Start free · then $249.99/3 mo",
  },
];

// Default the join flow to the VIP tier: the transformation offer we want
// most people to land on.
const DEFAULT_TIER: TierId = "coaching";

function tierById(id: TierId): Tier {
  return TIERS.find((t) => t.id === id) ?? TIERS[1]!;
}

function priceToNumber(price: string): number {
  const n = Number.parseFloat(price.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
}

// Half-off code. Keep in sync with the backend TWOON1_HALF_OFF_CODES (the
// server is the source of truth for what's actually charged).
const HALF_OFF_CODE = "HALFOFF";

// Halve every "$N" in a price string, so "$125/mo" → "$62.50/mo" and
// "$250 every 3 months" → "$125 every 3 months".
function halveMoney(text: string): string {
  return text.replace(/\$(\d+(?:\.\d+)?)/g, (_, n: string) => {
    const v = Number(n) / 2;
    return `$${Number.isInteger(v) ? v : v.toFixed(2)}`;
  });
}

// Cheapest way in - drives the "starts at" hero copy so it always reflects the
// lowest available plan instead of a hard-coded price.
const LOWEST_TIER: Tier = TIERS.reduce(
  (lowest, tier) => (priceToNumber(tier.price) < priceToNumber(lowest.price) ? tier : lowest),
  TIERS[0]!,
);

// The offer the hero leads with: full coaching directly with both coaches
// (weekly check-ins, group calls, accountability). This is the promise the
// value-prop headline describes, so its price anchors the hero CTA.
const HERO_TIER: Tier = tierById("coaching");

// Human date the free trial converts to a paid charge, e.g. "August 3".
// Shown as "then $X on <date>" so the buyer knows exactly when billing starts.
function trialEndLabel(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

// Creator video explaining exactly what members receive. Set to a real embed
// URL (YouTube/Vimeo/Mux) or an MP4 in /public to show it. Empty string hides
// the video block so we never ship a broken/empty player.
// TODO(jacob/nuno): drop in the walkthrough video URL.
const CREATOR_VIDEO_URL: string = "";

// "What members receive" pillars — truthful, drawn from the actual product.
const MEMBER_PILLARS: { title: string; body: string }[] = [
  {
    title: "A program written for you",
    body: "Jacob and Nuno build your training and nutrition from your intake, then rewrite both as your results move.",
  },
  {
    title: "Weekly check-ins",
    body: "Log weight, food, and training in the app. Your coaches review it every week and adjust.",
  },
  {
    title: "Group coaching calls",
    body: "Live calls plus a members room where both coaches answer questions and keep you accountable.",
  },
  {
    title: "Two coaches, one plan",
    body: "You get Jacob and Nuno together on your goal, not a hand-off to a junior coach.",
  },
];

type Testimonial = {
  name: string;
  result: string;
  quote: string;
  beforeSrc?: string;
  afterSrc?: string;
};

// Real client results only. Leave empty until Jacob & Nuno provide approved
// before/after photos and quotes — the section is hidden while this is empty so
// the page never shows fabricated proof.
// TODO(jacob/nuno): add approved client testimonials + before/after images.
const TESTIMONIALS: Testimonial[] = [];

// FAQ covering the four questions buyers actually stall on: cancellation,
// commitment, coaching access, and who it is for.
const FAQS: { q: string; a: string }[] = [
  {
    q: "How does the free trial and cancellation work?",
    a: `You pay $0 today. Your card is saved to start a ${FREE_TRIAL_DAYS}-day free trial, and you can cancel anytime before it ends and never be charged. After the trial, your plan bills automatically until you cancel, which you can do in a couple of taps in the app.`,
  },
  {
    q: "Is there a long commitment or contract?",
    a: "No contract. Monthly plans bill month to month and you can cancel anytime. The 3-month VIP block is one prepaid period, not an ongoing lock-in.",
  },
  {
    q: "Do I actually get both Jacob and Nuno?",
    a: "Yes. Jacob & Nuno Coaching means both coaches are on your plan together, writing and revising your training and nutrition and answering you in the members room and on calls.",
  },
  {
    q: "Who is this for?",
    a: "Anyone serious about changing their physique who wants a plan built for them and real accountability, from complete beginners to experienced lifters who want expert eyes on their programming and nutrition.",
  },
];

type Country = { code: string; name: string; dial: string; flag: string };

function buildE164Phone(raw: string, country: Country): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("+")) {
    const digits = trimmed.slice(1).replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("11")) {
      return `+1${digits.slice(2)}`;
    }
    return `+${digits}`;
  }
  if (/^00\d/.test(trimmed.replace(/[\s-]/g, ""))) {
    const digits = trimmed.replace(/\D/g, "").replace(/^00/, "");
    if (digits.length === 12 && digits.startsWith("11")) {
      return `+1${digits.slice(2)}`;
    }
    return `+${digits}`;
  }
  let digits = trimmed.replace(/\D/g, "");
  const dial = country.dial;
  if (dial && digits.startsWith(dial) && digits.length > dial.length + 6) {
    digits = digits.slice(dial.length);
  }
  if (dial === "1" && digits.length === 11 && digits.startsWith("1")) {
    digits = digits.slice(1);
  }
  const combined = `${dial}${digits}`;
  if (combined.length === 12 && combined.startsWith("11")) {
    return `+1${combined.slice(2)}`;
  }
  return `+${combined}`;
}

const COUNTRIES: Country[] = [
  // Pinned common markets first; the rest are a full A–Z list so signups work
  // worldwide (search filters by name or dial code).
  { code: "US", name: "United States", dial: "1", flag: "🇺🇸" },
  { code: "CA", name: "Canada", dial: "1", flag: "🇨🇦" },
  { code: "GB", name: "United Kingdom", dial: "44", flag: "🇬🇧" },
  { code: "AU", name: "Australia", dial: "61", flag: "🇦🇺" },

  { code: "AF", name: "Afghanistan", dial: "93", flag: "🇦🇫" },
  { code: "AL", name: "Albania", dial: "355", flag: "🇦🇱" },
  { code: "DZ", name: "Algeria", dial: "213", flag: "🇩🇿" },
  { code: "AD", name: "Andorra", dial: "376", flag: "🇦🇩" },
  { code: "AO", name: "Angola", dial: "244", flag: "🇦🇴" },
  { code: "AR", name: "Argentina", dial: "54", flag: "🇦🇷" },
  { code: "AM", name: "Armenia", dial: "374", flag: "🇦🇲" },
  { code: "AW", name: "Aruba", dial: "297", flag: "🇦🇼" },
  { code: "AT", name: "Austria", dial: "43", flag: "🇦🇹" },
  { code: "AZ", name: "Azerbaijan", dial: "994", flag: "🇦🇿" },
  { code: "BS", name: "Bahamas", dial: "1", flag: "🇧🇸" },
  { code: "BH", name: "Bahrain", dial: "973", flag: "🇧🇭" },
  { code: "BD", name: "Bangladesh", dial: "880", flag: "🇧🇩" },
  { code: "BB", name: "Barbados", dial: "1", flag: "🇧🇧" },
  { code: "BY", name: "Belarus", dial: "375", flag: "🇧🇾" },
  { code: "BE", name: "Belgium", dial: "32", flag: "🇧🇪" },
  { code: "BZ", name: "Belize", dial: "501", flag: "🇧🇿" },
  { code: "BJ", name: "Benin", dial: "229", flag: "🇧🇯" },
  { code: "BT", name: "Bhutan", dial: "975", flag: "🇧🇹" },
  { code: "BO", name: "Bolivia", dial: "591", flag: "🇧🇴" },
  { code: "BA", name: "Bosnia & Herzegovina", dial: "387", flag: "🇧🇦" },
  { code: "BW", name: "Botswana", dial: "267", flag: "🇧🇼" },
  { code: "BR", name: "Brazil", dial: "55", flag: "🇧🇷" },
  { code: "BN", name: "Brunei", dial: "673", flag: "🇧🇳" },
  { code: "BG", name: "Bulgaria", dial: "359", flag: "🇧🇬" },
  { code: "BF", name: "Burkina Faso", dial: "226", flag: "🇧🇫" },
  { code: "BI", name: "Burundi", dial: "257", flag: "🇧🇮" },
  { code: "KH", name: "Cambodia", dial: "855", flag: "🇰🇭" },
  { code: "CM", name: "Cameroon", dial: "237", flag: "🇨🇲" },
  { code: "CV", name: "Cape Verde", dial: "238", flag: "🇨🇻" },
  { code: "CL", name: "Chile", dial: "56", flag: "🇨🇱" },
  { code: "CN", name: "China", dial: "86", flag: "🇨🇳" },
  { code: "CO", name: "Colombia", dial: "57", flag: "🇨🇴" },
  { code: "KM", name: "Comoros", dial: "269", flag: "🇰🇲" },
  { code: "CG", name: "Congo - Brazzaville", dial: "242", flag: "🇨🇬" },
  { code: "CD", name: "Congo - Kinshasa", dial: "243", flag: "🇨🇩" },
  { code: "CR", name: "Costa Rica", dial: "506", flag: "🇨🇷" },
  { code: "CI", name: "Côte d’Ivoire", dial: "225", flag: "🇨🇮" },
  { code: "HR", name: "Croatia", dial: "385", flag: "🇭🇷" },
  { code: "CU", name: "Cuba", dial: "53", flag: "🇨🇺" },
  { code: "CY", name: "Cyprus", dial: "357", flag: "🇨🇾" },
  { code: "CZ", name: "Czechia", dial: "420", flag: "🇨🇿" },
  { code: "DK", name: "Denmark", dial: "45", flag: "🇩🇰" },
  { code: "DJ", name: "Djibouti", dial: "253", flag: "🇩🇯" },
  { code: "DO", name: "Dominican Republic", dial: "1", flag: "🇩🇴" },
  { code: "EC", name: "Ecuador", dial: "593", flag: "🇪🇨" },
  { code: "EG", name: "Egypt", dial: "20", flag: "🇪🇬" },
  { code: "SV", name: "El Salvador", dial: "503", flag: "🇸🇻" },
  { code: "EE", name: "Estonia", dial: "372", flag: "🇪🇪" },
  { code: "ET", name: "Ethiopia", dial: "251", flag: "🇪🇹" },
  { code: "FJ", name: "Fiji", dial: "679", flag: "🇫🇯" },
  { code: "FI", name: "Finland", dial: "358", flag: "🇫🇮" },
  { code: "FR", name: "France", dial: "33", flag: "🇫🇷" },
  { code: "GA", name: "Gabon", dial: "241", flag: "🇬🇦" },
  { code: "GM", name: "Gambia", dial: "220", flag: "🇬🇲" },
  { code: "GE", name: "Georgia", dial: "995", flag: "🇬🇪" },
  { code: "DE", name: "Germany", dial: "49", flag: "🇩🇪" },
  { code: "GH", name: "Ghana", dial: "233", flag: "🇬🇭" },
  { code: "GR", name: "Greece", dial: "30", flag: "🇬🇷" },
  { code: "GT", name: "Guatemala", dial: "502", flag: "🇬🇹" },
  { code: "GN", name: "Guinea", dial: "224", flag: "🇬🇳" },
  { code: "GY", name: "Guyana", dial: "592", flag: "🇬🇾" },
  { code: "HT", name: "Haiti", dial: "509", flag: "🇭🇹" },
  { code: "HN", name: "Honduras", dial: "504", flag: "🇭🇳" },
  { code: "HK", name: "Hong Kong", dial: "852", flag: "🇭🇰" },
  { code: "HU", name: "Hungary", dial: "36", flag: "🇭🇺" },
  { code: "IS", name: "Iceland", dial: "354", flag: "🇮🇸" },
  { code: "IN", name: "India", dial: "91", flag: "🇮🇳" },
  { code: "ID", name: "Indonesia", dial: "62", flag: "🇮🇩" },
  { code: "IR", name: "Iran", dial: "98", flag: "🇮🇷" },
  { code: "IQ", name: "Iraq", dial: "964", flag: "🇮🇶" },
  { code: "IE", name: "Ireland", dial: "353", flag: "🇮🇪" },
  { code: "IL", name: "Israel", dial: "972", flag: "🇮🇱" },
  { code: "IT", name: "Italy", dial: "39", flag: "🇮🇹" },
  { code: "JM", name: "Jamaica", dial: "1", flag: "🇯🇲" },
  { code: "JP", name: "Japan", dial: "81", flag: "🇯🇵" },
  { code: "JO", name: "Jordan", dial: "962", flag: "🇯🇴" },
  { code: "KZ", name: "Kazakhstan", dial: "7", flag: "🇰🇿" },
  { code: "KE", name: "Kenya", dial: "254", flag: "🇰🇪" },
  { code: "KW", name: "Kuwait", dial: "965", flag: "🇰🇼" },
  { code: "KG", name: "Kyrgyzstan", dial: "996", flag: "🇰🇬" },
  { code: "LA", name: "Laos", dial: "856", flag: "🇱🇦" },
  { code: "LV", name: "Latvia", dial: "371", flag: "🇱🇻" },
  { code: "LB", name: "Lebanon", dial: "961", flag: "🇱🇧" },
  { code: "LS", name: "Lesotho", dial: "266", flag: "🇱🇸" },
  { code: "LR", name: "Liberia", dial: "231", flag: "🇱🇷" },
  { code: "LY", name: "Libya", dial: "218", flag: "🇱🇾" },
  { code: "LI", name: "Liechtenstein", dial: "423", flag: "🇱🇮" },
  { code: "LT", name: "Lithuania", dial: "370", flag: "🇱🇹" },
  { code: "LU", name: "Luxembourg", dial: "352", flag: "🇱🇺" },
  { code: "MO", name: "Macau", dial: "853", flag: "🇲🇴" },
  { code: "MG", name: "Madagascar", dial: "261", flag: "🇲🇬" },
  { code: "MW", name: "Malawi", dial: "265", flag: "🇲🇼" },
  { code: "MY", name: "Malaysia", dial: "60", flag: "🇲🇾" },
  { code: "MV", name: "Maldives", dial: "960", flag: "🇲🇻" },
  { code: "ML", name: "Mali", dial: "223", flag: "🇲🇱" },
  { code: "MT", name: "Malta", dial: "356", flag: "🇲🇹" },
  { code: "MR", name: "Mauritania", dial: "222", flag: "🇲🇷" },
  { code: "MU", name: "Mauritius", dial: "230", flag: "🇲🇺" },
  { code: "MX", name: "Mexico", dial: "52", flag: "🇲🇽" },
  { code: "MD", name: "Moldova", dial: "373", flag: "🇲🇩" },
  { code: "MC", name: "Monaco", dial: "377", flag: "🇲🇨" },
  { code: "MN", name: "Mongolia", dial: "976", flag: "🇲🇳" },
  { code: "ME", name: "Montenegro", dial: "382", flag: "🇲🇪" },
  { code: "MA", name: "Morocco", dial: "212", flag: "🇲🇦" },
  { code: "MZ", name: "Mozambique", dial: "258", flag: "🇲🇿" },
  { code: "MM", name: "Myanmar", dial: "95", flag: "🇲🇲" },
  { code: "NA", name: "Namibia", dial: "264", flag: "🇳🇦" },
  { code: "NP", name: "Nepal", dial: "977", flag: "🇳🇵" },
  { code: "NL", name: "Netherlands", dial: "31", flag: "🇳🇱" },
  { code: "NZ", name: "New Zealand", dial: "64", flag: "🇳🇿" },
  { code: "NI", name: "Nicaragua", dial: "505", flag: "🇳🇮" },
  { code: "NE", name: "Niger", dial: "227", flag: "🇳🇪" },
  { code: "NG", name: "Nigeria", dial: "234", flag: "🇳🇬" },
  { code: "MK", name: "North Macedonia", dial: "389", flag: "🇲🇰" },
  { code: "NO", name: "Norway", dial: "47", flag: "🇳🇴" },
  { code: "OM", name: "Oman", dial: "968", flag: "🇴🇲" },
  { code: "PK", name: "Pakistan", dial: "92", flag: "🇵🇰" },
  { code: "PS", name: "Palestine", dial: "970", flag: "🇵🇸" },
  { code: "PA", name: "Panama", dial: "507", flag: "🇵🇦" },
  { code: "PG", name: "Papua New Guinea", dial: "675", flag: "🇵🇬" },
  { code: "PY", name: "Paraguay", dial: "595", flag: "🇵🇾" },
  { code: "PE", name: "Peru", dial: "51", flag: "🇵🇪" },
  { code: "PH", name: "Philippines", dial: "63", flag: "🇵🇭" },
  { code: "PL", name: "Poland", dial: "48", flag: "🇵🇱" },
  { code: "PT", name: "Portugal", dial: "351", flag: "🇵🇹" },
  { code: "QA", name: "Qatar", dial: "974", flag: "🇶🇦" },
  { code: "RO", name: "Romania", dial: "40", flag: "🇷🇴" },
  { code: "RU", name: "Russia", dial: "7", flag: "🇷🇺" },
  { code: "RW", name: "Rwanda", dial: "250", flag: "🇷🇼" },
  { code: "SA", name: "Saudi Arabia", dial: "966", flag: "🇸🇦" },
  { code: "SN", name: "Senegal", dial: "221", flag: "🇸🇳" },
  { code: "RS", name: "Serbia", dial: "381", flag: "🇷🇸" },
  { code: "SG", name: "Singapore", dial: "65", flag: "🇸🇬" },
  { code: "SK", name: "Slovakia", dial: "421", flag: "🇸🇰" },
  { code: "SI", name: "Slovenia", dial: "386", flag: "🇸🇮" },
  { code: "SO", name: "Somalia", dial: "252", flag: "🇸🇴" },
  { code: "ZA", name: "South Africa", dial: "27", flag: "🇿🇦" },
  { code: "KR", name: "South Korea", dial: "82", flag: "🇰🇷" },
  { code: "ES", name: "Spain", dial: "34", flag: "🇪🇸" },
  { code: "LK", name: "Sri Lanka", dial: "94", flag: "🇱🇰" },
  { code: "SD", name: "Sudan", dial: "249", flag: "🇸🇩" },
  { code: "SE", name: "Sweden", dial: "46", flag: "🇸🇪" },
  { code: "CH", name: "Switzerland", dial: "41", flag: "🇨🇭" },
  { code: "SY", name: "Syria", dial: "963", flag: "🇸🇾" },
  { code: "TW", name: "Taiwan", dial: "886", flag: "🇹🇼" },
  { code: "TZ", name: "Tanzania", dial: "255", flag: "🇹🇿" },
  { code: "TH", name: "Thailand", dial: "66", flag: "🇹🇭" },
  { code: "TT", name: "Trinidad & Tobago", dial: "1", flag: "🇹🇹" },
  { code: "TN", name: "Tunisia", dial: "216", flag: "🇹🇳" },
  { code: "TR", name: "Turkey", dial: "90", flag: "🇹🇷" },
  { code: "TM", name: "Turkmenistan", dial: "993", flag: "🇹🇲" },
  { code: "UG", name: "Uganda", dial: "256", flag: "🇺🇬" },
  { code: "UA", name: "Ukraine", dial: "380", flag: "🇺🇦" },
  { code: "AE", name: "United Arab Emirates", dial: "971", flag: "🇦🇪" },
  { code: "UY", name: "Uruguay", dial: "598", flag: "🇺🇾" },
  { code: "UZ", name: "Uzbekistan", dial: "998", flag: "🇺🇿" },
  { code: "VE", name: "Venezuela", dial: "58", flag: "🇻🇪" },
  { code: "VN", name: "Vietnam", dial: "84", flag: "🇻🇳" },
  { code: "YE", name: "Yemen", dial: "967", flag: "🇾🇪" },
  { code: "ZM", name: "Zambia", dial: "260", flag: "🇿🇲" },
  { code: "ZW", name: "Zimbabwe", dial: "263", flag: "🇿🇼" },
];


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

export function TwoOnOnePresale({
  source = "jacob-and-nuno",
}: {
  source?: string;
} = {}) {
  const searchParams = useSearchParams();
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedTier, setSelectedTier] = useState<TierId>(DEFAULT_TIER);
  const [paidSuccess, setPaidSuccess] = useState(false);
  const [accessCode, setAccessCode] = useState<string | null>(null);
  const [stickyVisible, setStickyVisible] = useState(false);
  // VIP Community billing toggle: monthly (2:1 coaching) vs. the 3-month block
  // (the bundle, which saves $125 vs. paying month to month).
  const [vipCycle, setVipCycle] = useState<"monthly" | "quarterly">("quarterly");

  // Capture the return-from-checkout params into state BEFORE cleaning the URL.
  // Next patches history.replaceState to re-derive useSearchParams, so an
  // effect that both strips the URL and polls on [searchParams] cancels its own
  // poller after one attempt — fatal for Commas, where fulfillment is
  // webhook-driven and the first poll always answers "not ready yet".
  const [pollSessionId, setPollSessionId] = useState<string | null>(null);
  // Fire free_trial_started / purchase_completed at most once per browser tab
  // (and once per Stripe session_id across refreshes). Without this, returning
  // to ?paid=1 or Strict Mode remounts inflate "Started free trial" events.
  const paidTrackedRef = useRef(false);

  useEffect(() => {
    if (searchParams.get("paid") !== "1") return;
    setPaidSuccess(true);
    const sessionId = searchParams.get("session_id");
    if (!paidTrackedRef.current) {
      paidTrackedRef.current = true;
      const storageKey = sessionId
        ? `fitfo:2on1:trial-tracked:${sessionId}`
        : null;
      let alreadyTracked = false;
      try {
        alreadyTracked = Boolean(
          storageKey && window.sessionStorage.getItem(storageKey),
        );
      } catch {
        alreadyTracked = false;
      }
      if (!alreadyTracked) {
        let contact: { email?: string; name?: string; phone?: string } = {};
        try {
          const raw = window.sessionStorage.getItem(CHECKOUT_CONTACT_KEY);
          if (raw) contact = JSON.parse(raw) as typeof contact;
        } catch {
          contact = {};
        }
        if (contact.email) {
          identifyCheckoutContact({
            email: contact.email,
            name: contact.name || null,
            phone: contact.phone || null,
          });
        }
        trackCardHoldPaymentCompleted({
          handle: source,
          source,
          offer: "2on1",
          page: "2on1_presale",
          flow: "paid",
          ...(sessionId ? { session_id: sessionId } : {}),
          ...(contact.email ? { email: contact.email } : {}),
          ...(contact.name ? { name: contact.name } : {}),
        });
        if (storageKey) {
          try {
            window.sessionStorage.setItem(storageKey, "1");
          } catch {
            /* private mode / quota — ref still blocks this mount */
          }
        }
      }
    }
    if (sessionId) setPollSessionId((prev) => prev ?? sessionId);
    const slug = source.replace(/^\/coaching\//, "").replace(/^\//, "") || "jacob-and-nuno";
    window.history.replaceState({}, "", `/coaching/${slug}`);
  }, [searchParams, source]);

  useEffect(() => {
    if (!pollSessionId) return;
    let cancelled = false;
    let attempts = 0;
    // ~2 minutes of cover for webhook latency; after that the buyer sees the
    // "we're emailing your access code" fallback copy.
    const maxAttempts = 80;
    const poll = async () => {
      if (cancelled || attempts > maxAttempts) return;
      attempts += 1;
      try {
        const status = await fetchCheckoutStatus(pollSessionId);
        if (cancelled) return;
        if (status.access_code) {
          setAccessCode(status.access_code);
          return;
        }
        if (status.ready) return;
      } catch {
        /* retry */
      }
      window.setTimeout(poll, 1500);
    };
    void poll();
    return () => {
      cancelled = true;
    };
  }, [pollSessionId]);

  // Fire the page-view exactly once per load. Without this guard, React Strict
  // Mode (dev) double-invokes the effect and a single visit logs two views,
  // inflating the top of the funnel. A real refresh is a new load, so it
  // correctly counts again.
  const landingTrackedRef = useRef(false);
  useEffect(() => {
    if (landingTrackedRef.current) return;
    landingTrackedRef.current = true;
    trackLandingPageOpened("2on1_presale", { handle: source, source, offer: "2on1", live: true });
  }, [source]);

  useEffect(() => {
    const onScroll = () => setStickyVisible(window.scrollY > 420);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const [modalStep, setModalStep] = useState<"plan" | "contact">("plan");
  const openModal = useCallback(
    (tier: TierId = DEFAULT_TIER) => {
      trackJoinNowClicked({
        handle: source,
        source,
        offer: "2on1",
        page: "2on1_presale",
        tier,
        cta: "plan_card",
      });
      setSelectedTier(tier);
      setModalStep("contact");
      setModalOpen(true);
    },
    [source],
  );
  const openJoin = useCallback(() => {
    trackJoinNowClicked({
      handle: source,
      source,
      offer: "2on1",
      page: "2on1_presale",
      cta: "join_now",
    });
    setModalStep("plan");
    setModalOpen(true);
  }, [source]);
  const closeModal = useCallback(() => setModalOpen(false), []);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [modalOpen]);

  return (
    <div className="relative min-h-screen w-full bg-[#070608] text-[#f5f5f4]">
      {/* NAV */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#070608]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1100px] items-center justify-between px-5 py-3.5 sm:px-8">
          <span className="flex items-center gap-2.5">
            <Image src={SITE_LOGO_SRC} alt="" width={26} height={26} className="h-[26px] w-[26px] object-contain" />
            <span className="text-[15px] font-bold tracking-[-0.01em]">
              <span className="text-[#ff6a2c]">Jacob &amp; Nuno</span>{" "}
              <span className="text-[#f5f5f4]">Coaching</span>
            </span>
          </span>
          <CtaButton onClick={openJoin} size="sm">
            Start free
          </CtaButton>
        </div>
      </header>

      {/* HERO */}
      <section className="relative overflow-hidden">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 70% 50% at 20% 0%, rgba(255,90,20,.22), transparent 60%), radial-gradient(ellipse 50% 40% at 90% 20%, rgba(255,120,40,.1), transparent 55%)",
          }}
        />
        <div className="relative mx-auto grid max-w-[1100px] gap-10 px-5 pb-16 pt-10 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-14 lg:pt-16">
          <div className="text-center sm:text-left">
            <h1
              className="text-[clamp(1.55rem,4.6vw,3.4rem)] font-bold leading-[1.1] tracking-[-0.03em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Train directly with Jacob &amp; Nuno
            </h1>
            <p className="mx-auto mt-4 max-w-[520px] text-[15.5px] leading-relaxed text-[#a1a1aa] sm:mx-0">
              A program built for you, weekly check-ins, group calls, and direct
              accountability from both coaches. Start with a {FREE_TRIAL_DAYS}-day
              free trial.
            </p>
            <ul className="mx-auto mt-5 flex max-w-[520px] flex-col gap-2 text-left sm:mx-0">
              {[
                "Personalized training and nutrition, rewritten as your results move",
                "Weekly check-ins with Jacob and Nuno",
                "Group coaching calls and a members room",
                "Direct accountability from both coaches",
              ].map((benefit) => (
                <li key={benefit} className="flex items-start gap-2.5 text-[14.5px] text-[#d4d4d8]">
                  <span
                    aria-hidden
                    className="mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[#ff5a14]/20 text-[11px] font-bold text-[#ff8a4c]"
                  >
                    ✓
                  </span>
                  {benefit}
                </li>
              ))}
            </ul>
            <div className="mx-auto mt-7 w-full max-w-[420px] rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:mx-0">
              <CtaButton onClick={openJoin} className="h-14 w-full !rounded-xl text-[16px]">
                Start My {FREE_TRIAL_DAYS}-Day Free Trial →
              </CtaButton>
              <p className="mt-3 text-center text-[12px] leading-snug text-[#a1a1aa]">
                <b className="text-[#f5f5f4]">$0 today.</b> {FREE_TRIAL_DAYS} days
                free, then {HERO_TIER.recurring} on {trialEndLabel(FREE_TRIAL_DAYS)}.
                <br />
                Cancel anytime.
              </p>
              <p className="mt-1 text-center text-[13px] text-[#71717a]">
                Prefer to start lighter? Self-guided from {LOWEST_TIER.price}
                {LOWEST_TIER.cadence}.
              </p>
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-5 sm:justify-start">
              {COACHES.map((c) => (
                <a
                  key={c.name}
                  href={`https://instagram.com/${c.handle.replace(/^@/, "")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 text-[14px] font-semibold text-[#ff8a4c] hover:underline"
                >
                  <InstagramIcon size={16} />
                  {c.handle}
                </a>
              ))}
            </div>
          </div>

          {/* Coach card — split photo of both coaches, taps into Join */}
          <div className="relative mx-auto aspect-[9/16] w-full max-w-[320px] overflow-hidden rounded-[28px] border border-white/12 bg-[#050406] text-left shadow-[0_40px_90px_-40px_rgba(0,0,0,.95)]">
            <div aria-hidden className="absolute inset-0 flex">
              {COACHES.map((c, i) => (
                <div
                  key={c.name}
                  className={`h-full w-1/2 bg-cover bg-center ${i === 0 ? "border-r border-white/25" : ""}`}
                  style={{
                    backgroundImage: `url(${c.src})`,
                    backgroundPosition: c.objectPosition,
                    filter: "saturate(0.8) brightness(0.62)",
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={openJoin}
              className="absolute inset-0 z-[3]"
              aria-label="Join now"
            />
            <span className="pointer-events-none absolute left-4 top-4 z-[2] rounded-full border border-[#ff8a4c]/50 bg-black/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">
              Jacob &amp; Nuno
            </span>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] bg-gradient-to-t from-black/95 via-black/60 to-transparent p-5 pt-20">
              <p className="text-[22px] font-bold text-white" style={{ fontFamily: DISPLAY_FONT }}>
                Jacob &amp; Nuno
              </p>
              {COACHES.map((c) => (
                <p key={c.name} className="text-[13px] font-semibold text-[#ff8a4c]">
                  {c.handle}
                </p>
              ))}
              <p className="mt-1 pr-24 text-[13px] text-[#d4d4d8]">
                {FREE_TRIAL_DAYS} days free, then from {LOWEST_TIER.price}
                {LOWEST_TIER.cadence}
              </p>
              <span
                className="absolute bottom-5 right-4 inline-flex items-center rounded-full bg-[#ff5a14] px-3.5 py-1.5 text-[12px] font-bold text-[#1a0a02]"
                style={{ boxShadow: "0 10px 26px -10px rgba(255,90,20,.85)" }}
              >
                Start free →
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* PRICING */}
      <section id="pricing" className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[900px]">
          <Reveal className="mx-auto max-w-[620px] text-center">
            <Eyebrow center>Start free, either way</Eyebrow>
            <h2 className="mt-3 text-[clamp(1.7rem,4vw,2.6rem)] font-bold leading-[1.1] tracking-[-0.02em]" style={{ fontFamily: DISPLAY_FONT }}>
              Two ways to transform with
              <br />
              Jacob &amp; Nuno.
            </h2>
            <p className="mx-auto mt-3 max-w-[440px] text-[14px] leading-relaxed text-[#a1a1aa]">
              Both start with a free trial. Most people serious about changing go
              straight to VIP.
            </p>
          </Reveal>
          <div className="mt-12 grid gap-4 lg:grid-cols-2 lg:items-stretch">
            {/* VIP COMMUNITY — full 2:1 coaching, monthly or 3-month block */}
            <Reveal className="h-full">
              <div
                className="relative flex h-full flex-col rounded-[24px] border border-[#ff6a2c]/55 bg-[#140f0c] p-6 text-left sm:p-7"
                style={{ boxShadow: "0 40px 80px -48px rgba(255,90,20,.55)" }}
              >
                <span className="absolute -top-3 left-6 inline-flex rounded-full bg-[#ff5a14] px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white">
                  Fastest transformation
                </span>
                <div className="text-[13px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                  VIP Community
                </div>

                {/* Billing toggle */}
                <div className="mt-4 inline-flex w-fit items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.03] p-1">
                  <button
                    type="button"
                    onClick={() => setVipCycle("monthly")}
                    className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                      vipCycle === "monthly"
                        ? "bg-white/[0.08] text-[#f5f5f4]"
                        : "text-[#a1a1aa] hover:text-[#f5f5f4]"
                    }`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => setVipCycle("quarterly")}
                    className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                      vipCycle === "quarterly"
                        ? "bg-[#ff5a14] text-white"
                        : "text-[#a1a1aa] hover:text-[#f5f5f4]"
                    }`}
                  >
                    3 months · save $125
                  </button>
                </div>

                <div className="mt-4 flex items-baseline gap-2">
                  {vipCycle === "quarterly" ? (
                    <span className="text-[18px] font-semibold text-[#71717a] line-through">$375</span>
                  ) : null}
                  <span
                    className="text-[clamp(2rem,5vw,2.7rem)] font-bold tracking-[-0.03em]"
                    style={{ fontFamily: DISPLAY_FONT }}
                  >
                    {vipCycle === "quarterly" ? "$249.99" : "$124.99"}
                  </span>
                  <span className="text-[14px] font-semibold text-[#a1a1aa]">
                    {vipCycle === "quarterly" ? "every 3 months" : "/mo"}
                  </span>
                </div>
                <p className="mt-2 text-[13.5px] font-bold text-[#ff8a4c]">
                  {FREE_TRIAL_DAYS} days free, then{" "}
                  {vipCycle === "quarterly" ? "about $3 a day." : "about $4 a day."}
                </p>

                <ul className="mt-5 space-y-2.5">
                  {[
                    "Everything in The Community",
                    "Training and nutrition built for you by Jacob and Nuno",
                    "Rebuilt by both coaches as your results move",
                    "Weekly 1:1 time, plus group coaching calls",
                  ].map((perk) => (
                    <li key={perk} className="flex gap-2.5 text-[13.5px] leading-snug text-[#d4d4d8]">
                      <span className="mt-0.5 shrink-0 text-[#ff6a2c]">✓</span>
                      {perk}
                    </li>
                  ))}
                </ul>
                <div className="flex-1" aria-hidden />
                <CtaButton
                  onClick={() => openModal(vipCycle === "quarterly" ? "bundle" : "coaching")}
                  className="mt-6 w-full"
                >
                  {vipCycle === "quarterly"
                    ? "Start free · then $249.99 / 3 mo"
                    : "Start free · then $124.99/mo"}
                </CtaButton>
              </div>
            </Reveal>

            {/* THE COMMUNITY — self-guided, coach-built program */}
            <Reveal delay={0.06} className="h-full">
              <div className="relative flex h-full flex-col rounded-[24px] border border-white/[0.1] bg-[#100e11] p-6 text-left sm:p-7">
                <div className="text-[13px] font-bold uppercase tracking-[0.12em] text-[#f5f5f4]">
                  The Community
                </div>
                <div className="mt-4 flex items-baseline gap-1">
                  <span
                    className="text-[clamp(2rem,5vw,2.7rem)] font-bold tracking-[-0.03em]"
                    style={{ fontFamily: DISPLAY_FONT }}
                  >
                    $29.99
                  </span>
                  <span className="text-[15px] font-semibold text-[#a1a1aa]">/mo</span>
                </div>
                <p className="mt-2 text-[13.5px] font-bold text-[#ff8a4c]">
                  {FREE_TRIAL_DAYS} days free, then about $0.99 a day.
                </p>
                <ul className="mt-5 space-y-2.5">
                  {[
                    "Coach-built plan that adapts to your week",
                    "Calories and macros set for you",
                    "Set-by-set tracking, food and cardio in one place",
                    "Both coaches in the members room",
                  ].map((perk) => (
                    <li key={perk} className="flex gap-2.5 text-[13.5px] leading-snug text-[#d4d4d8]">
                      <span className="mt-0.5 shrink-0 text-[#ff6a2c]">✓</span>
                      {perk}
                    </li>
                  ))}
                </ul>
                <div className="flex-1" aria-hidden />
                <CtaButton onClick={() => openModal("starter")} className="mt-6 w-full">
                  Start free · then $29.99/mo
                </CtaButton>
              </div>
            </Reveal>
          </div>
          <p className="mx-auto mt-8 max-w-[560px] text-center text-[13px] leading-relaxed text-[#71717a]">
            3-session promise: do 3 sessions in your first 14 days on VIP Community. Don&apos;t feel the difference? Your coaches rebuild your plan.
          </p>
        </div>
      </section>

      {/* WHAT YOU GET + optional creator video */}
      <section className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[900px]">
          <Reveal className="mx-auto max-w-[620px] text-center">
            <Eyebrow center>What you get</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.7rem,4vw,2.6rem)] font-bold leading-[1.1] tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Exactly what Jacob &amp; Nuno
              <br />
              members receive.
            </h2>
          </Reveal>
          {CREATOR_VIDEO_URL ? (
            <Reveal className="mx-auto mt-10 w-full max-w-[720px]">
              <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-black">
                {/\.(mp4|webm|mov)$/i.test(CREATOR_VIDEO_URL) ? (
                  <video
                    className="h-full w-full object-cover"
                    controls
                    playsInline
                    preload="metadata"
                    src={CREATOR_VIDEO_URL}
                  />
                ) : (
                  <iframe
                    className="h-full w-full"
                    src={CREATOR_VIDEO_URL}
                    title="What members receive"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                )}
              </div>
            </Reveal>
          ) : null}
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {MEMBER_PILLARS.map((pillar, i) => (
              <Reveal key={pillar.title} delay={i * 0.05}>
                <div className="h-full rounded-2xl border border-white/10 bg-white/[0.03] p-6">
                  <h3 className="text-[16px] font-bold text-[#f5f5f4]">{pillar.title}</h3>
                  <p className="mt-2 text-[14px] leading-relaxed text-[#a1a1aa]">{pillar.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* RESULTS / TESTIMONIALS — only renders once real client proof is added */}
      {TESTIMONIALS.length > 0 ? (
        <section className="border-t border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
          <div className="mx-auto max-w-[1000px]">
            <Reveal className="mx-auto max-w-[620px] text-center">
              <Eyebrow center>Real results</Eyebrow>
              <h2
                className="mt-3 text-[clamp(1.7rem,4vw,2.6rem)] font-bold leading-[1.1] tracking-[-0.02em]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                Members coached by Jacob &amp; Nuno.
              </h2>
            </Reveal>
            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {TESTIMONIALS.map((t) => (
                <Reveal key={t.name}>
                  <figure className="flex h-full flex-col rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                    {t.beforeSrc && t.afterSrc ? (
                      <div className="mb-4 grid grid-cols-2 gap-1.5 overflow-hidden rounded-xl">
                        <Image src={t.beforeSrc} alt={`${t.name} before`} width={240} height={320} className="aspect-[3/4] w-full object-cover" />
                        <Image src={t.afterSrc} alt={`${t.name} after`} width={240} height={320} className="aspect-[3/4] w-full object-cover" />
                      </div>
                    ) : null}
                    <blockquote className="flex-1 text-[14.5px] leading-relaxed text-[#d4d4d8]">
                      “{t.quote}”
                    </blockquote>
                    <figcaption className="mt-4 text-[13px]">
                      <span className="font-bold text-[#f5f5f4]">{t.name}</span>
                      <span className="ml-2 text-[#ff8a4c]">{t.result}</span>
                    </figcaption>
                  </figure>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {/* FAQ */}
      <section className="border-t border-white/[0.06] px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[720px]">
          <Reveal className="text-center">
            <Eyebrow center>Questions</Eyebrow>
            <h2
              className="mt-3 text-[clamp(1.7rem,4vw,2.6rem)] font-bold leading-[1.1] tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Before you start.
            </h2>
          </Reveal>
          <div className="mt-10 flex flex-col gap-3">
            {FAQS.map((faq) => (
              <Reveal key={faq.q}>
                <details className="group rounded-2xl border border-white/10 bg-white/[0.03] p-5 [&_summary]:cursor-pointer">
                  <summary className="flex items-center justify-between gap-4 text-[15.5px] font-semibold text-[#f5f5f4] marker:hidden">
                    {faq.q}
                    <span className="text-[#ff8a4c] transition group-open:rotate-45">+</span>
                  </summary>
                  <p className="mt-3 text-[14px] leading-relaxed text-[#a1a1aa]">{faq.a}</p>
                </details>
              </Reveal>
            ))}
          </div>
          <Reveal className="mt-10 text-center">
            <CtaButton onClick={openJoin} className="h-14 px-8">
              Start My {FREE_TRIAL_DAYS}-Day Free Trial →
            </CtaButton>
            <p className="mt-3 text-[13px] text-[#71717a]">
              $0 today · {FREE_TRIAL_DAYS} days free, then {HERO_TIER.recurring} on{" "}
              {trialEndLabel(FREE_TRIAL_DAYS)} · Cancel anytime
            </p>
          </Reveal>
        </div>
      </section>

      {/* FOOTER */}
      <footer className="border-t border-white/[0.06] px-5 py-10 sm:px-8">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center justify-between gap-4 sm:flex-row">
          <span className="text-[14px] font-bold">
            <span className="text-[#ff6a2c]">JN</span> Coaching
          </span>
          <a
            href={APP_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-full border border-white/12 px-4 py-2 text-[13px] text-[#a1a1aa] transition hover:text-white"
          >
            Get the FitFo app →
          </a>
          <small className="text-[12px] text-[#52525b]">© {new Date().getFullYear()} JN Coaching. All rights reserved.</small>
        </div>
      </footer>

      {/* STICKY CTA */}
      <div
        className={`fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#070608]/92 px-4 py-3 backdrop-blur-xl transition ${
          stickyVisible ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-4 opacity-0"
        }`}
        style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto flex max-w-[640px] items-center justify-between gap-3">
          <span className="hidden text-[13px] text-[#a1a1aa] sm:block">
            <b className="text-[#f5f5f4]">{FREE_TRIAL_DAYS} days free</b>, then plans from $29.99/mo. Cancel anytime.
          </span>
          <CtaButton onClick={openJoin} size="sm" className="h-11 w-full text-[14px] sm:w-auto">
            Start My Free Trial
          </CtaButton>
        </div>
      </div>

      {paidSuccess ? (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-6 backdrop-blur-xl"
          style={{ background: "rgba(3,2,4,.72)" }}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="relative w-full max-w-[460px] rounded-[26px] p-[clamp(26px,5vw,38px)]"
            style={{
              border: "1px solid rgba(255,255,255,.14)",
              background:
                "linear-gradient(180deg, rgba(255,255,255,.06) 0%, rgba(20,16,18,.50) 40%, rgba(16,12,14,.58) 100%)",
            }}
          >
            <Confirmation
              accessCode={accessCode}
              onDone={() => {
                setPaidSuccess(false);
                setAccessCode(null);
              }}
            />
          </div>
        </div>
      ) : null}

      {modalOpen ? (
        <PresaleModal
          onClose={closeModal}
          source={source}
          initialTier={selectedTier}
          initialStep={modalStep}
        />
      ) : null}
    </div>
  );
}


function PresaleModal({
  onClose,
  source,
  initialTier,
  initialStep,
}: {
  onClose: () => void;
  source: string;
  initialTier: TierId;
  initialStep: "plan" | "contact";
}) {
  const [tier, setTier] = useState<TierId>(initialTier);
  const tierCfg = tierById(tier);
  // The plan step is a single decision — coaching vs community. Picking coaching
  // opens a second view for the billing cadence (the 3-month discount only
  // appears there, never up front), so the first screen stays a clean choice.
  const [planView, setPlanView] = useState<"choose" | "coaching">("choose");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [countryCode, setCountryCode] = useState("US");
  const [countryOpen, setCountryOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [step, setStep] = useState<"plan" | "contact" | "checkout">(initialStep);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
  } | null>(null);
  const [code, setCode] = useState("");
  const [codeApplied, setCodeApplied] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  // Fire contact_captured / checkout_started at most once per opened checkout,
  // so a retry after a transient error can't double-count the contact step.
  const contactCapturedRef = useRef(false);

  const country =
    COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];

  // Displayed prices reflect the half-off code once applied; the server
  // re-checks the code and charges the discounted amount.
  const displayPrice = codeApplied ? halveMoney(tierCfg.price) : tierCfg.price;
  const displayRecurring = codeApplied
    ? halveMoney(tierCfg.recurring)
    : tierCfg.recurring;

  function applyCode() {
    const normalized = code.trim().toUpperCase();
    if (!normalized) {
      setCodeApplied(false);
      setCodeError("Enter a code first.");
      return;
    }
    if (normalized === HALF_OFF_CODE) {
      setCodeApplied(true);
      setCodeError(null);
    } else {
      setCodeApplied(false);
      setCodeError("That code isn't valid.");
    }
  }

  async function onContactSubmit(e: FormEvent) {
    e.preventDefault();
    const e164 = buildE164Phone(phone, country);
    const totalDigits = e164.replace(/\D/g, "");
    if (totalDigits.length < 8 || totalDigits.length > 15) {
      setError("Enter a valid phone number with area code.");
      return;
    }
    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Enter a valid email so we can send your access code.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const checkout = await start2on1PresaleCheckout({
        name: name.trim() || undefined,
        phone: e164,
        email: trimmedEmail,
        source,
        tier,
        discount_code: codeApplied ? code.trim() : undefined,
      });
      // Contact is only "captured" now that the submission succeeded. Guard so
      // it fires exactly once even if the buyer resubmits after a later error.
      if (!contactCapturedRef.current) {
        contactCapturedRef.current = true;
        // Merge anonymous page-view / click identity into this email so the
        // ordered funnel can attribute the later trial to the same person.
        identifyCheckoutContact({
          email: trimmedEmail,
          phone: e164,
          name: name.trim() || null,
        });
        try {
          window.sessionStorage.setItem(
            CHECKOUT_CONTACT_KEY,
            JSON.stringify({
              email: trimmedEmail,
              name: name.trim() || undefined,
              phone: e164,
            }),
          );
        } catch {
          /* private mode / quota */
        }
        trackEmailPhoneCaptured({
          handle: source,
          source,
          offer: "2on1",
          page: "2on1_presale",
          tier,
          has_email: true,
          has_phone: true,
          email: trimmedEmail,
          name: name.trim() || undefined,
        });
        trackCheckoutStarted({ handle: source, source, offer: "2on1", tier });
      }
      // Commas (Fanbasis) hosts its own checkout page — send the buyer there.
      // They return to `?paid=1&session_id=<ref>`, where the success poll
      // resolves the minted access code (see checkout status handler).
      if (checkout.checkout_url) {
        window.location.href = checkout.checkout_url;
        return;
      }
      if (!checkout.client_secret || !checkout.publishable_key) {
        setError("Checkout is unavailable right now. Try again.");
        return;
      }
      setSession({
        clientSecret: checkout.client_secret,
        publishableKey: checkout.publishable_key,
      });
      setStep("checkout");
    } catch (err) {
      const msg =
        err instanceof CoachingApiError
          ? err.message
          : "Something went wrong. Try again.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-6"
      style={{ background: "rgba(3,2,4,.72)" }}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[540px]"
      >
        <div className="relative max-h-[min(94vh,820px)] overflow-y-auto rounded-t-[24px] border border-white/10 bg-[#0e0c0d] p-7 shadow-[0_24px_80px_-20px_rgba(0,0,0,.85)] sm:rounded-[24px] sm:p-10">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-[#71717a] transition hover:bg-white/8 hover:text-white"
          >
            ✕
          </button>

          {step === "plan" && planView === "choose" ? (
            <div className="text-left">
              <h2
                className="pr-8 text-[clamp(22px,5vw,26px)] font-bold leading-tight tracking-[-0.02em] text-[#f5f5f4]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                What level of support do you want?
              </h2>

              {/* Personal Coaching — the recommended, prominent choice */}
              <div className="relative mt-6 rounded-2xl border border-[#ff6a2c]/55 bg-[#140f0c] p-5 text-left">
                <span className="absolute -top-2.5 left-4 inline-flex rounded-full bg-[#ff5a14] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-white">
                  Recommended for the best results
                </span>
                <div className="mt-1 text-[16px] font-bold text-[#f5f5f4]">
                  Personal Coaching from Jacob &amp; Nuno
                </div>
                <ul className="mt-3.5 space-y-2">
                  {[
                    "Custom training and nutrition",
                    "Weekly adjustments to your program",
                    "Direct coaching from both coaches",
                  ].map((perk) => (
                    <li key={perk} className="flex items-start gap-2 text-[13.5px] text-[#d4d4d8]">
                      <span className="mt-0.5 text-[#ff8a4c]">✓</span>
                      {perk}
                    </li>
                  ))}
                </ul>
                <p className="mt-4 text-[14px] font-bold text-[#f5f5f4]">
                  $124.99/month{" "}
                  <span className="font-semibold text-[#ff8a4c]">· {FREE_TRIAL_DAYS} days free</span>
                </p>
                <button
                  type="button"
                  onClick={() => setPlanView("coaching")}
                  className="mt-4 flex h-12 w-full items-center justify-center rounded-xl bg-primary text-[15px] font-semibold text-white transition hover:brightness-110"
                >
                  Start coaching free
                </button>
              </div>

              {/* Community — visually minimized under a soft prompt */}
              <div className="mt-7">
                <p className="text-[11.5px] font-semibold uppercase tracking-[0.12em] text-[#71717a]">
                  Just want the community?
                </p>
                <div className="mt-2 rounded-2xl border border-white/10 bg-white/[0.02] p-4 text-left">
                  <div className="text-[14px] font-bold text-[#f5f5f4]">
                    Community + structured plan
                  </div>
                  <ul className="mt-2.5 space-y-1.5">
                    {[
                      "Weekly targets set for you",
                      "Member community with both coaches",
                      "Coach posts and tips",
                    ].map((perk) => (
                      <li key={perk} className="flex items-start gap-2 text-[12.5px] text-[#a1a1aa]">
                        <span className="mt-0.5 text-[#52525b]">•</span>
                        {perk}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2.5 text-[12.5px] font-semibold text-[#a1a1aa]">
                    $29.99/month · {FREE_TRIAL_DAYS} days free
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setTier("starter");
                      setStep("contact");
                    }}
                    className="mt-3 flex h-10 w-full items-center justify-center rounded-xl border border-white/12 bg-transparent text-[13.5px] font-semibold text-[#d4d4d8] transition hover:border-white/25 hover:text-white"
                  >
                    Join the community
                  </button>
                </div>
              </div>
            </div>
          ) : step === "plan" ? (
            /* Billing cadence for Personal Coaching — the 3-month discount only
               appears here, after the coaching choice is made. */
            <div className="text-left">
              <button
                type="button"
                onClick={() => setPlanView("choose")}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.06] px-3.5 py-1.5 text-[12.5px] font-bold text-[#f5f5f4] transition hover:border-[#ff6a2c]/70 hover:bg-[#ff5a14]/15 hover:text-white"
              >
                ← Back
              </button>
              <h2
                className="mt-3 pr-8 text-[clamp(22px,5vw,26px)] font-bold leading-tight tracking-[-0.02em] text-[#f5f5f4]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                Personal Coaching from Jacob &amp; Nuno
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#a1a1aa]">
                Pick your billing. {FREE_TRIAL_DAYS} days free either way, cancel anytime.
              </p>
              <div className="mt-5 grid gap-3">
                {/* 3-month block — best value, discount shown only here */}
                <div className="relative rounded-2xl border border-[#ff6a2c]/55 bg-[#140f0c] p-4 text-left">
                  <span className="absolute -top-2.5 left-4 inline-flex rounded-full bg-[#ff5a14] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-white">
                    Best value · save $125
                  </span>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="text-[15px] font-semibold text-[#71717a] line-through">$375</span>
                    <span className="text-[22px] font-bold text-[#f5f5f4]">$249.99</span>
                    <span className="text-[13px] font-semibold text-[#a1a1aa]">every 3 months</span>
                  </div>
                  <p className="mt-1 text-[12.5px] leading-snug text-[#a1a1aa]">
                    {FREE_TRIAL_DAYS} days free, then billed once every 3 months.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setTier("bundle");
                      setStep("contact");
                    }}
                    className="mt-3 flex h-11 w-full items-center justify-center rounded-xl bg-primary text-[14px] font-semibold text-white transition hover:brightness-110"
                  >
                    Start 3 months free
                  </button>
                </div>

                {/* Monthly */}
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-left">
                  <div className="flex items-baseline gap-2">
                    <span className="text-[20px] font-bold text-[#f5f5f4]">$124.99</span>
                    <span className="text-[13px] font-semibold text-[#a1a1aa]">/mo</span>
                  </div>
                  <p className="mt-1 text-[12.5px] leading-snug text-[#a1a1aa]">
                    {FREE_TRIAL_DAYS} days free, then billed monthly.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setTier("coaching");
                      setStep("contact");
                    }}
                    className="mt-3 flex h-11 w-full items-center justify-center rounded-xl border border-white/15 bg-white/[0.04] text-[14px] font-semibold text-[#f5f5f4] transition hover:border-[#ff6a2c]/55 hover:bg-white/[0.08]"
                  >
                    Start monthly free
                  </button>
                </div>
              </div>
            </div>
          ) : step === "checkout" && session ? (
            <div className="text-left">
              <h2
                className="pr-8 text-[clamp(22px,5vw,26px)] font-bold leading-tight tracking-[-0.02em] text-[#f5f5f4]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                Complete your signup
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#a1a1aa]">
                <strong className="text-[#e7e5e4]">$0 today, then {displayRecurring} on{" "}
                {trialEndLabel(FREE_TRIAL_DAYS)}.</strong> Coaching starts now. Add
                your card to begin the {FREE_TRIAL_DAYS}-day free trial.
              </p>
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-[12.5px] leading-snug text-[#a1a1aa]">
                <span aria-hidden className="mt-0.5 text-[#ff8a4c]">🛈</span>
                <span>
                  Cancel anytime before {trialEndLabel(FREE_TRIAL_DAYS)} in the app
                  and you&apos;re never charged. Apple Pay and Google Pay are
                  available at checkout.
                </span>
              </div>
              <div className="mt-6">
                <CoachingCheckoutForm
                  clientSecret={session.clientSecret}
                  publishableKey={session.publishableKey}
                  handle={source}
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setStep("contact");
                  setSession(null);
                }}
                className="mt-5 w-full text-center text-[13px] text-[#71717a] underline-offset-2 hover:text-[#a1a1aa] hover:underline"
              >
                Back
              </button>
            </div>
          ) : (
            <form onSubmit={onContactSubmit} className="text-left">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setPlanView("choose");
                    setStep("plan");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.06] px-3.5 py-1.5 text-[12.5px] font-bold text-[#f5f5f4] transition hover:border-[#ff6a2c]/70 hover:bg-[#ff5a14]/15 hover:text-white"
                >
                  ← Change plan
                </button>
                <div className="inline-flex items-center gap-2 rounded-full border border-[#ff6a2c]/40 bg-[#ff5a14]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                  {tierCfg.name} · {displayPrice}
                  {tierCfg.cadence}
                </div>
                {codeApplied ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#ff5a14]/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                    50% off applied
                  </span>
                ) : null}
              </div>
              <h2
                className="mt-3 pr-8 text-[clamp(22px,5vw,26px)] font-bold leading-tight tracking-[-0.02em] text-[#f5f5f4]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                Start with Jacob &amp; Nuno
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#a1a1aa]">
                <strong className="text-[#e7e5e4]">$0 today, then {displayRecurring} on{" "}
                {trialEndLabel(FREE_TRIAL_DAYS)}.</strong> Your {FREE_TRIAL_DAYS}-day
                free trial starts now. Cancel anytime before {trialEndLabel(FREE_TRIAL_DAYS)}{" "}
                and you&apos;re never charged.
              </p>

              <div className="mt-6 grid gap-2.5">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Name"
                  autoComplete="name"
                  required
                  className={MODAL_FIELD}
                />
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="Email"
                  required
                  className={MODAL_FIELD}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCountryOpen(true)}
                    aria-haspopup="dialog"
                    aria-label={`Country: ${country.name} (+${country.dial})`}
                    className="flex h-12 shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-sm text-[#f5f5f4] outline-none transition hover:bg-white/[0.06] focus:border-primary/60"
                  >
                    <span className="text-base leading-none">{country.flag}</span>
                    <span className="font-medium tabular-nums">+{country.dial}</span>
                  </button>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="Phone"
                    required
                    className={`${MODAL_FIELD} flex-1`}
                  />
                </div>
              </div>

              <div className="mt-3">
                <label className="text-[12px] font-semibold text-[#a1a1aa]">
                  Have a code?
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value);
                      if (codeApplied) setCodeApplied(false);
                      if (codeError) setCodeError(null);
                    }}
                    placeholder="Enter code"
                    autoCapitalize="characters"
                    className={`${MODAL_FIELD} flex-1 uppercase`}
                  />
                  <button
                    type="button"
                    onClick={applyCode}
                    className="h-12 shrink-0 rounded-xl border border-white/15 bg-white/[0.04] px-4 text-[14px] font-semibold text-[#f5f5f4] transition hover:border-[#ff6a2c]/55 hover:bg-white/[0.08]"
                  >
                    Apply
                  </button>
                </div>
                {codeApplied ? (
                  <p className="mt-2 text-[13px] font-semibold text-[#ff8a4c]">
                    Half off applied. {FREE_TRIAL_DAYS} days free, then {displayRecurring}.
                  </p>
                ) : codeError ? (
                  <p className="mt-2 text-[13px] text-red-400">{codeError}</p>
                ) : null}
              </div>

              {error ? (
                <p className="mt-3 text-[13px] text-red-400">{error}</p>
              ) : null}

              <button
                type="submit"
                disabled={loading}
                className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-[15px] font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <Loader2 size={17} className="animate-spin" />
                    Preparing…
                  </>
                ) : (
                  "Start my free trial"
                )}
              </button>

              <p className="mt-4 text-center text-xs leading-relaxed text-[#71717a]">
                $0 today · {FREE_TRIAL_DAYS} days free, then {displayRecurring} · Cancel anytime
              </p>
            </form>
          )}
        </div>
      </div>

      {countryOpen ? (
        <CountryPicker
          selected={country}
          onSelect={(code) => {
            setCountryCode(code);
            setCountryOpen(false);
          }}
          onClose={() => setCountryOpen(false)}
        />
      ) : null}
    </div>
  );
}

function CountryPicker({
  selected,
  onSelect,
  onClose,
}: {
  selected: Country;
  onSelect: (code: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const q = query.trim().toLowerCase();
  const filtered = q
    ? COUNTRIES.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.dial.includes(q.replace("+", "")),
      )
    : COUNTRIES;

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center p-6 backdrop-blur-md"
      style={{ background: "rgba(3,2,4,.5)" }}
      role="dialog"
      aria-modal="true"
      aria-label="Select your country"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="fo-2o1-modal-in flex max-h-[72vh] w-full max-w-[420px] flex-col overflow-hidden rounded-[22px]"
        style={{
          border: "1px solid rgba(255,255,255,.14)",
          background:
            "linear-gradient(180deg, rgba(255,255,255,.06) 0%, rgba(20,16,18,.78) 22%, rgba(16,12,14,.92) 100%)",
          backdropFilter: "blur(40px) saturate(185%)",
          WebkitBackdropFilter: "blur(40px) saturate(185%)",
          boxShadow:
            "inset 0 1px 0 rgba(255,255,255,.12), 0 50px 110px -34px rgba(0,0,0,.9)",
        }}
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-5">
          <h3
            className="text-[15px] font-bold text-[#f5f5f4]"
            style={{ fontFamily: "var(--font-sans)" }}
          >
            Select your country
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-[30px] w-[30px] items-center justify-center rounded-full text-sm text-[#a1a1aa] transition hover:bg-white/[0.12] hover:text-white"
            style={{ background: "rgba(255,255,255,.06)" }}
          >
            ✕
          </button>
        </div>

        <div className="px-5 pb-3 pt-3">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            placeholder="Search country or code"
            className="h-[46px] w-full rounded-[12px] border border-white/[0.12] bg-white/[0.04] px-4 text-[15px] text-[#f5f5f4] outline-none transition focus:border-primary focus:bg-white/[0.07]"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {filtered.length === 0 ? (
            <p className="px-3 py-6 text-center text-[14px] text-[#71717a]">
              No countries match &ldquo;{query}&rdquo;.
            </p>
          ) : (
            filtered.map((c) => {
              const sel = c.code === selected.code;
              return (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => onSelect(c.code)}
                  className={`flex w-full items-center gap-3 rounded-[12px] px-3 py-3 text-left text-[15px] transition ${
                    sel
                      ? "bg-primary/15 text-white"
                      : "text-[#d4d4d8] hover:bg-white/[0.06]"
                  }`}
                >
                  <span className="text-[18px] leading-none">{c.flag}</span>
                  <span className="flex-1 truncate">{c.name}</span>
                  <span className="text-[13.5px] text-[#a1a1aa]">+{c.dial}</span>
                  {sel ? <span className="text-primary">✓</span> : null}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function Confirmation({
  accessCode,
  onDone,
}: {
  accessCode: string | null;
  onDone: () => void;
}) {
  return (
    <div className="text-center">
      <div className="relative mb-5 inline-flex">
        <span
          className="absolute -inset-3 rounded-full"
          style={{ background: "rgba(255,90,20,.32)", filter: "blur(22px)" }}
        />
        <span
          className="fo-check-pop relative flex h-[62px] w-[62px] items-center justify-center rounded-full text-[28px] font-black text-[#0a0604]"
          style={{
            background: "#ff5a14",
            boxShadow: "0 10px 34px -8px rgba(255,90,20,.85)",
          }}
        >
          ✓
        </span>
      </div>
      <p className="text-[11.5px] font-bold uppercase tracking-[0.18em] text-[#ff8a4c]">
        You&apos;re in
      </p>
      <h2
        className="mt-2.5 text-[clamp(26px,6vw,34px)] font-bold leading-[1.04] tracking-[-0.02em] text-[#f5f5f4]"
        style={{ fontFamily: DISPLAY_FONT }}
      >
        Your free trial is live.
      </h2>
      <p className="mx-auto mt-[13px] max-w-[340px] text-sm leading-relaxed text-[#a1a1aa]">
        {accessCode ? (
          <>
            You&apos;re all set. No charge today. Your access code is{" "}
            <strong className="font-bold tracking-[0.08em] text-[#f5f5f4]">{accessCode}</strong>
            . We emailed it too.
          </>
        ) : (
          <>You&apos;re all set. No charge today. We&apos;re emailing your access code now.</>
        )}
      </p>
      <a
        href={accessCode ? buildRedeemAppUrl(accessCode) : OPEN_APP_WEB_PATH}
        className="mt-6 inline-flex h-[50px] items-center justify-center rounded-full bg-primary px-7 text-[14.5px] font-semibold text-white transition hover:brightness-110"
      >
        {accessCode ? "Claim in the FitFo app" : "Get the FitFo app"}
      </a>
      <button
        type="button"
        onClick={onDone}
        className="mt-3 block w-full text-center text-[13px] text-[#71717a] underline-offset-2 hover:text-[#a1a1aa] hover:underline"
      >
        Done
      </button>
    </div>
  );
}
