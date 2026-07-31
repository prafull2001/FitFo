"use client";

import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";
import {
  fetchCheckoutStatus,
  preview2on1Discount,
  save2on1ApplyProgress,
  start2on1PresaleCheckout,
  CoachingApiError,
  type TwoOnOneDiscountPreview,
} from "@/lib/coachingApi";
import {
  identifyCheckoutContact,
  trackApplyApplicationCompleted,
  trackApplyBasicsCompleted,
  trackApplyPlanSelected,
  trackCheckoutStarted,
  trackCardHoldPaymentCompleted,
  trackJoinNowClicked,
  trackLandingPageOpened,
} from "@/lib/analytics";
import { readDiscountCode, saveDiscountCode } from "@/lib/referralTracking";
import { APP_STORE_URL, OPEN_APP_WEB_PATH, buildRedeemAppUrl } from "@/lib/siteUrls";

import "./jnCoaching.css";

const DISPLAY_FONT = "var(--font-jn-black), var(--font-jn-archivo), sans-serif";

const HERO_VIDEO_SRC = "/assets/jn/jn-bg.mp4";
/** Cache-bust so browsers pick up the video-matched poster after deploys. */
const HERO_POSTER_SRC = "/assets/jn/jn-bg-poster.jpg?v=2";

const TRANSFORMATIONS = [
  "/assets/jn/ig/tf1.jpg",
  "/assets/jn/ig/tf2.jpg",
  "/assets/jn/ig/tf3.jpg",
  "/assets/jn/ig/tf4.jpg",
  "/assets/jn/ig/tf5.jpg",
  "/assets/jn/ig/tf6.jpg",
] as const;

// Every plan starts with a 3-day free trial. Keep in sync with the backend
// TWOON1_FREE_TRIAL_DAYS. Card is saved at checkout, $0 today, full price bills
// when the trial ends unless the member cancels.
const FREE_TRIAL_DAYS = 3;
const CHECKOUT_CONTACT_KEY = "fitfo:2on1:checkout-contact";

/** Application quiz screens before personal-coaching billing. */
const APPLY_STEPS = 4;
const FLOW_STEPS = 4;
const STRUGGLE_OPTIONS = ["Consistency", "Workout Programming", "Diet"] as const;
const WHY_OPTIONS = [
  "I want to look and feel my best",
  "I'm tired of starting over",
  "I need real accountability",
  "A big event or deadline is coming up",
  "I finally want lasting results",
] as const;
const COMMITMENT_OPTIONS = ["Yes", "No"] as const;

const COACH_CARDS = [
  {
    name: "Jacobo & Nuno",
    handle: "Every plan is built and watched by both of us.",
    href: null as string | null,
    src: "/assets/jn/ig/coaches-gym.jpg",
    alt: "Jacobo and Nuno in the gym",
  },
  {
    name: "Jacob Oestreicher",
    handle: "@jacoboestreichercoaching",
    href: "https://www.instagram.com/jacoboestreichercoaching/",
    src: "/assets/jn/ig/jacobo-stage.jpg",
    alt: "Jacob Oestreicher on stage",
  },
  {
    name: "Nuno",
    handle: "@nunoliftz",
    href: "https://www.instagram.com/nunoliftz/",
    src: "/assets/jn/ig/nuno-solo.jpg",
    alt: "Nuno training",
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

// Apply a percent-off to every "$N" in a price string.
// "$124.99/mo" at 50% → "$62.50/mo"; "$249.99 every 3 months" at 10% → "$224.99…".
function applyPctToMoney(text: string, pct: number): string {
  const factor = 1 - pct / 100;
  return text.replace(/\$(\d+(?:\.\d+)?)/g, (_, n: string) => {
    const v = Math.round(Number(n) * factor * 100) / 100;
    return `$${Number.isInteger(v) ? v : v.toFixed(2)}`;
  });
}

// Cheapest way in — sticky CTA "plans from $X".
const LOWEST_TIER: Tier = TIERS.reduce(
  (lowest, tier) =>
    priceToNumber(tier.price) < priceToNumber(lowest.price) ? tier : lowest,
  TIERS[0]!,
);

// Human date the free trial converts to a paid charge, e.g. "August 3".
// Shown as "then $X on <date>" so the buyer knows exactly when billing starts.
function trialEndLabel(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

const PROCESS_STEPS = [
  {
    num: "01",
    title: "Fill out the form",
    body: "Hit apply and answer a few quick questions. Takes about two minutes.",
  },
  {
    num: "02",
    title: "Pick your plan",
    body: "Choose VIP coaching or the self-guided community. Start with a free trial either way.",
  },
  {
    num: "03",
    title: "Execute and progress",
    body: "We help get you on the path towards hitting your goals, and we stay with you the whole way.",
  },
] as const;

// FAQ covering the four questions buyers actually stall on: cancellation,
// commitment, coaching access, and who it is for.
const FAQS: { q: string; a: string }[] = [
  {
    q: "How does the free trial and cancellation work?",
    a: `You won't be charged today. Your card is saved to start a ${FREE_TRIAL_DAYS}-day free trial, and you can cancel anytime before it ends and never be charged. After the trial, your plan bills automatically until you cancel, which you can do in a couple of taps in the app.`,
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


function CtaButton({
  onClick,
  children,
  className = "",
  dark = false,
}: {
  onClick: () => void;
  children: ReactNode;
  className?: string;
  dark?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`btn${dark ? " btn-dark" : ""}${className ? ` ${className}` : ""}`}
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
  const heroVideoRef = useRef<HTMLVideoElement>(null);
  // VIP Community billing toggle: monthly vs 3-month block.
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
          creator_slug: source,
          offer: "2on1",
          page: "2on1_presale",
          flow: "paid",
          ...(sessionId
            ? { checkout_session_id: sessionId, session_id: sessionId }
            : {}),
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

  // Funnel landing_viewed is deduped in analytics (sessionStorage + $insert_id).
  useEffect(() => {
    trackLandingPageOpened("2on1_presale", {
      handle: source,
      source,
      creator_slug: source,
      offer: "2on1",
      live: true,
    });
  }, [source]);

  useEffect(() => {
    const bottomCta = document.getElementById("apply");
    const update = () => {
      // Hide once the final CTA / footer is in view so the sticky bar
      // doesn't cover the page footer.
      const nearBottom =
        !!bottomCta &&
        bottomCta.getBoundingClientRect().top < window.innerHeight - 24;
      setStickyVisible(window.scrollY > 420 && !nearBottom);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  // Autoplay can be blocked (battery saver, background tab); keep kicking the
  // hero video until it plays, matching the jncoaching.net behavior.
  useEffect(() => {
    const vid = heroVideoRef.current;
    if (!vid) return;
    vid.defaultMuted = true;
    vid.muted = true;
    vid.playsInline = true;
    vid.setAttribute("playsinline", "true");
    vid.setAttribute("webkit-playsinline", "true");
    vid.setAttribute("disableRemotePlayback", "true");
    const playHero = () => {
      if (!vid.paused && !vid.ended && vid.readyState > 2) return;
      const p = vid.play();
      if (p) void p.catch(() => {});
    };
    playHero();
    vid.addEventListener("loadeddata", playHero);
    vid.addEventListener("canplay", playHero);
    vid.addEventListener("canplaythrough", playHero);
    window.addEventListener("load", playHero);
    const onVis = () => {
      if (!document.hidden) playHero();
    };
    document.addEventListener("visibilitychange", onVis);
    const unlockEvents = ["pointerdown", "touchstart", "scroll", "keydown"] as const;
    const unlock = () => playHero();
    for (const ev of unlockEvents) {
      window.addEventListener(ev, unlock, { once: true, passive: true });
    }
    return () => {
      vid.removeEventListener("loadeddata", playHero);
      vid.removeEventListener("canplay", playHero);
      vid.removeEventListener("canplaythrough", playHero);
      window.removeEventListener("load", playHero);
      document.removeEventListener("visibilitychange", onVis);
      for (const ev of unlockEvents) {
        window.removeEventListener(ev, unlock);
      }
    };
  }, []);

  const [modalStep, setModalStep] = useState<"plan" | "contact">("plan");
  const openModal = useCallback(
    (tier: TierId = DEFAULT_TIER) => {
      trackJoinNowClicked({
        handle: source,
        source,
        creator_slug: source,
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
      creator_slug: source,
      offer: "2on1",
      page: "2on1_presale",
      cta: "join_now",
    });
    // Always open on the application quiz; plan/pricing comes after.
    setModalStep("contact");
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
    <div className="jn-site relative min-h-screen w-full">
      <header className="nav">
        <div className="wrap nav-in">
          <a className="wordmark" href="#top">
            JN Coaching
          </a>
          <button type="button" className="nav-apply" onClick={openJoin}>
            Apply
          </button>
        </div>
      </header>

      <section className="hero" id="top" style={{ padding: 0 }}>
        <video
          ref={heroVideoRef}
          src={HERO_VIDEO_SRC}
          poster={HERO_POSTER_SRC}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          controls={false}
          disablePictureInPicture
          disableRemotePlayback
          aria-hidden
        />
        <div className="shade" aria-hidden />
        <div className="wrap hero-in">
          <span className="label hero-kicker">Private 2-on-1 Coaching</span>
          <h1 className="headline">
            Build the body you
            <br />
            actually want.
          </h1>
          <div className="hero-foot">
            <p className="hero-line">You have a goal. Our job is getting you there.</p>
            <CtaButton onClick={openJoin}>Apply for coaching</CtaButton>
          </div>
          <div className="hero-stats">
            <span>100+ athletes coached</span>
            <span>100% personalized</span>
            <span>Two coaches on every plan</span>
          </div>
        </div>
      </section>

      <section className="process">
        <div className="wrap">
          <span className="label sec-label">How it works</span>
          <h2>
            From your first message <em>to your first real result.</em>
          </h2>
          {PROCESS_STEPS.map((step) => (
            <div className="prow" key={step.num}>
              <span className="num">{step.num}</span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="coaches">
        <div className="wrap">
          <span className="label sec-label">The coaches</span>
          <h2>
            Two coaches. <em>One corner.</em>
          </h2>
          <div className="coach-grid">
            {COACH_CARDS.map((c) => (
              <div className="coach" key={c.name}>
                <figure>
                  <div className="ph">
                    <Image src={c.src} alt={c.alt} width={640} height={640} />
                  </div>
                  <figcaption>
                    <div className="cname">{c.name}</div>
                    <div className="chandle">
                      {c.href ? (
                        <a href={c.href} target="_blank" rel="noopener noreferrer">
                          {c.handle}
                        </a>
                      ) : (
                        c.handle
                      )}
                    </div>
                  </figcaption>
                </figure>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="pricing" id="pricing">
        <div className="wrap">
          <span className="label sec-label">The plans</span>
          <h2>
            Start free. <em>Either way.</em>
          </h2>
          <p className="sub">
            Both start with a {FREE_TRIAL_DAYS}-day free trial. Most people serious about
            changing go straight to VIP.
          </p>
          <div className="price-grid">
            <div className="price-card featured">
              <div className="pname">VIP Community</div>
              <div className="cycle" role="group" aria-label="VIP billing cycle">
                <button
                  type="button"
                  className={vipCycle === "monthly" ? "on" : undefined}
                  onClick={() => setVipCycle("monthly")}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  className={vipCycle === "quarterly" ? "on" : undefined}
                  onClick={() => setVipCycle("quarterly")}
                >
                  3 months · save $125
                </button>
              </div>
              <div>
                {vipCycle === "quarterly" ? (
                  <span
                    style={{
                      textDecoration: "line-through",
                      opacity: 0.45,
                      marginRight: 10,
                      fontSize: 18,
                    }}
                  >
                    $375
                  </span>
                ) : null}
                <span className="pprice">
                  {vipCycle === "quarterly" ? "$249.99" : "$124.99"}
                </span>
                <span className="pcadence">
                  {vipCycle === "quarterly" ? "every 3 months" : "/mo"}
                </span>
              </div>
              <p className="ptrial">
                {FREE_TRIAL_DAYS} days free, then{" "}
                {vipCycle === "quarterly" ? "about $3 a day." : "about $4 a day."}
              </p>
              <ul>
                {[
                  "Everything in The Community",
                  "Training and nutrition built for you by Jacob and Nuno",
                  "Rebuilt by both coaches as your results move",
                  "Weekly 1:1 time, plus group coaching calls",
                ].map((perk) => (
                  <li key={perk}>{perk}</li>
                ))}
              </ul>
              <CtaButton
                onClick={() =>
                  openModal(vipCycle === "quarterly" ? "bundle" : "coaching")
                }
              >
                {vipCycle === "quarterly"
                  ? "Start free · then $249.99 / 3 mo"
                  : "Start free · then $124.99/mo"}
              </CtaButton>
            </div>

            <div className="price-card">
              <div className="pname">The Community</div>
              <div>
                <span className="pprice">$29.99</span>
                <span className="pcadence">/mo</span>
              </div>
              <p className="ptrial">
                {FREE_TRIAL_DAYS} days free, then about $0.99 a day.
              </p>
              <ul>
                {[
                  "Coach-built plan that adapts to your week",
                  "Calories and macros set for you",
                  "Set-by-set tracking, food and cardio in one place",
                  "Both coaches in the members room",
                ].map((perk) => (
                  <li key={perk}>{perk}</li>
                ))}
              </ul>
              <CtaButton dark onClick={() => openModal("starter")}>
                Start free · then $29.99/mo
              </CtaButton>
            </div>
          </div>
          <p className="price-note">
            3-session promise: do 3 sessions in your first 14 days on VIP Community.
            Don&apos;t feel the difference? Your coaches rebuild your plan.
          </p>
        </div>
      </section>

      <section className="results">
        <div className="wrap">
          <span className="label sec-label">Proof in the results</span>
          <h2>
            Client wins <em>and transformations.</em>
          </h2>
          <p className="sub">
            Real clients. Real consistency. Real results, built through hard training,
            dialed-in nutrition, and weekly accountability.
          </p>
          <div className="tf-grid">
            {TRANSFORMATIONS.map((src) => (
              <figure className="tf" key={src}>
                <Image
                  src={src}
                  alt="Client transformation, before and after"
                  width={900}
                  height={900}
                  loading="lazy"
                />
              </figure>
            ))}
          </div>
        </div>
      </section>

      <section className="faq">
        <div className="wrap">
          <span className="label sec-label">Questions</span>
          <h2>Before you start.</h2>
          {FAQS.map((faq) => (
            <details key={faq.q}>
              <summary>
                {faq.q}
                <span aria-hidden>+</span>
              </summary>
              <p>{faq.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="cta" id="apply">
        <div className="wrap">
          <h2>
            Ready to start? <em>Tell us where you&apos;re trying to go.</em>
          </h2>
          <CtaButton onClick={openJoin}>Apply for coaching</CtaButton>
        </div>
      </section>

      <footer>
        <div className="wrap foot-in">
          <span className="wm">JN Coaching</span>
          <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer">
            Get the FitFo app →
          </a>
          <p>© {new Date().getFullYear()} JN Coaching. All rights reserved.</p>
        </div>
      </footer>

      <div className={`sticky-cta${stickyVisible ? " show" : ""}`}>
        <div className="sticky-in">
          <p>
            <b style={{ color: "#fff" }}>{FREE_TRIAL_DAYS} days free</b>, then plans from{" "}
            {LOWEST_TIER.price}
            {LOWEST_TIER.cadence}. Cancel anytime.
          </p>
          <CtaButton onClick={openJoin}>Apply for coaching</CtaButton>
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
  initialStep: _initialStep,
}: {
  onClose: () => void;
  source: string;
  initialTier: TierId;
  /** Kept for callers; modal always opens on the application quiz. */
  initialStep: "plan" | "contact";
}) {
  const [tier, setTier] = useState<TierId>(initialTier);
  const tierCfg = tierById(tier);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [countryCode, setCountryCode] = useState("US");
  const [countryOpen, setCountryOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [why, setWhy] = useState("");
  const [struggle, setStruggle] = useState("");
  const [commitment, setCommitment] = useState("");
  // 0 = basics, 1 = struggle, 2 = why, 3 = financial commitment
  // → then personal-coaching billing → Stripe checkout
  const [applyStep, setApplyStep] = useState(0);
  const [step, setStep] = useState<"plan" | "apply" | "checkout">("apply");
  const preferredTier = initialTier;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    clientSecret: string;
    publishableKey: string;
    sessionId?: string | null;
  } | null>(null);
  const [code, setCode] = useState("");
  const [discount, setDiscount] = useState<TwoOnOneDiscountPreview | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeChecking, setCodeChecking] = useState(false);
  const codeApplied = discount != null;
  // Permanent codes rewrite recurring list prices; first-month codes leave
  // list prices alone and only discount the first invoice at Stripe.
  const permanentPct =
    discount && discount.discount_duration_months == null
      ? discount.discount_pct
      : 0;

  const country =
    COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];

  // Displayed prices reflect a permanent code once applied; the server
  // re-checks the code and charges the discounted amount.
  const displayRecurring =
    permanentPct > 0
      ? applyPctToMoney(tierCfg.recurring, permanentPct)
      : tierCfg.recurring;

  const applyCode = useCallback(async (raw?: string) => {
    const normalized = (raw ?? code).trim().toUpperCase();
    if (!normalized) {
      setDiscount(null);
      setCodeError("Enter a code first.");
      return;
    }
    setCodeChecking(true);
    setCodeError(null);
    try {
      const preview = await preview2on1Discount(normalized);
      if (!preview) {
        setDiscount(null);
        setCodeError("That code isn't valid.");
        return;
      }
      setCode(preview.code);
      setDiscount(preview);
      saveDiscountCode(preview.code);
    } catch {
      setDiscount(null);
      setCodeError("Couldn't verify that code. Try again.");
    } finally {
      setCodeChecking(false);
    }
  }, [code]);

  const clearCode = useCallback(() => {
    setDiscount(null);
    setCode("");
    setCodeError(null);
    saveDiscountCode(null);
  }, []);

  // Prefill from ?discount= / ?promo= (or this tab's session) and validate.
  useEffect(() => {
    const fromUrl = readDiscountCode();
    if (!fromUrl) return;
    setCode(fromUrl);
    void applyCode(fromUrl);
    // Only on mount — buyer can still clear/change the code after.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function basicsValid(): boolean {
    if (!name.trim()) return false;
    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Enter a valid email so we can send your access code.");
      return false;
    }
    const e164 = buildE164Phone(phone, country);
    const totalDigits = e164.replace(/\D/g, "");
    if (totalDigits.length < 8 || totalDigits.length > 15) {
      setError("Enter a valid phone number with area code.");
      return false;
    }
    setError(null);
    return true;
  }

  function stepValid(i: number): boolean {
    if (i === 0) return basicsValid();
    if (i === 1) {
      if (!struggle) {
        setError("Pick the one you struggle with most.");
        return false;
      }
      setError(null);
      return true;
    }
    if (i === 2) {
      if (!why.trim()) {
        setError("Pick why this matters to you.");
        return false;
      }
      setError(null);
      return true;
    }
    if (i === 3) {
      if (!commitment) {
        setError("Please answer yes or no.");
        return false;
      }
      setError(null);
      return true;
    }
    return true;
  }

  function persistApplyProgress(
    stage: "basics" | "why" | "struggle" | "commitment" | "plan",
    opts?: {
      whyValue?: string;
      struggleValue?: string;
      commitmentValue?: string;
      tierValue?: TierId;
    },
  ) {
    const e164 = buildE164Phone(phone, country);
    const trimmedEmail = email.trim();
    const whyValue = (opts?.whyValue ?? why).trim();
    const struggleValue = opts?.struggleValue ?? struggle;
    const commitmentValue = opts?.commitmentValue ?? commitment;
    void save2on1ApplyProgress({
      name: name.trim() || undefined,
      phone: e164,
      email: trimmedEmail || undefined,
      source,
      stage,
      tier: opts?.tierValue,
      audience_quiz: {
        ...(whyValue ? { why: whyValue } : {}),
        ...(struggleValue ? { struggle: struggleValue } : {}),
        ...(commitmentValue ? { commitment: commitmentValue } : {}),
      },
    }).catch(() => {
      /* soft-save must never block the apply UI */
    });
  }

  function finishApplication() {
    // Continue into the plan picker (VIP monthly / 3-month / $29.99 community).
    setError(null);
    const nextTier =
      preferredTier === "coaching" ||
      preferredTier === "bundle" ||
      preferredTier === "starter"
        ? preferredTier
        : DEFAULT_TIER;
    setTier(nextTier);
    setStep("plan");
  }

  function goApplyNext() {
    if (!stepValid(applyStep)) return;
    const e164 = buildE164Phone(phone, country);
    const trimmedEmail = email.trim();

    if (applyStep === 0) {
      identifyCheckoutContact({
        email: trimmedEmail,
        phone: e164,
        name: name.trim() || null,
      });
      trackApplyBasicsCompleted({
        handle: source,
        source,
        creator_slug: source,
        offer: "2on1",
        page: "2on1_presale",
        email: trimmedEmail,
        name: name.trim() || undefined,
      });
      persistApplyProgress("basics");
    } else if (applyStep === 1) {
      persistApplyProgress("struggle");
    } else if (applyStep === 2) {
      persistApplyProgress("why");
    } else if (applyStep === 3) {
      // Radio auto-advance already fires application_completed; Continue path
      // reuses the same deduped helper so retries do not double-count.
      trackApplyApplicationCompleted({
        handle: source,
        source,
        creator_slug: source,
        offer: "2on1",
        page: "2on1_presale",
        why: why.trim(),
        struggle,
        commitment,
      });
      persistApplyProgress("commitment");
    }

    if (applyStep < APPLY_STEPS - 1) {
      setApplyStep(applyStep + 1);
      return;
    }
    finishApplication();
  }

  function goApplyBack() {
    setError(null);
    if (applyStep > 0) {
      setApplyStep(applyStep - 1);
      return;
    }
    onClose();
  }

  function selectPlan(nextTier: TierId) {
    if (loading) return;
    setTier(nextTier);
    setError(null);
    trackApplyPlanSelected({
      handle: source,
      source,
      creator_slug: source,
      offer: "2on1",
      page: "2on1_presale",
      tier: nextTier,
    });
    persistApplyProgress("plan", { tierValue: nextTier });
    void startCheckoutForTier(nextTier);
  }

  async function startCheckoutForTier(nextTier: TierId) {
    setTier(nextTier);
    if (!basicsValid() || !struggle || !why.trim() || !commitment) {
      setStep("apply");
      setApplyStep(0);
      return;
    }
    const e164 = buildE164Phone(phone, country);
    const trimmedEmail = email.trim();
    setLoading(true);
    setError(null);
    try {
      const checkout = await start2on1PresaleCheckout({
        name: name.trim() || undefined,
        phone: e164,
        email: trimmedEmail,
        source,
        tier: nextTier,
        discount_code: discount?.code,
        audience_quiz: {
          why: why.trim(),
          struggle,
          commitment,
        },
      });
      // Contact was already submitted on basics — do not re-fire contact_submitted
      // here (that was inflating "contacts" vs unique people). Persist identity
      // for the success page, then fire checkout_started once per session_id.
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
            why: why.trim(),
            struggle,
          }),
        );
      } catch {
        /* private mode / quota */
      }
      const checkoutSessionId =
        typeof checkout.session_id === "string" ? checkout.session_id : null;
      trackCheckoutStarted({
        handle: source,
        source,
        creator_slug: source,
        offer: "2on1",
        page: "2on1_presale",
        tier: nextTier,
        email: trimmedEmail,
        ...(checkoutSessionId
          ? {
              checkout_session_id: checkoutSessionId,
              session_id: checkoutSessionId,
            }
          : {}),
      });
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
        sessionId: checkoutSessionId,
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
      className="fixed inset-0 z-[60] flex items-end justify-center overflow-y-auto p-[14px] backdrop-blur-[10px] sm:items-center sm:p-[22px]"
      style={{ background: "rgba(8,8,8,.7)" }}
      role="dialog"
      aria-modal="true"
      aria-label="Coaching application"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative my-auto w-full max-w-[560px]"
      >
        <div className="relative max-h-[min(94vh,820px)] overflow-y-auto border border-white/[0.18] bg-[#0D0D0D] px-[22px] py-[26px] text-white shadow-[0_30px_90px_rgba(0,0,0,.6)] sm:px-[42px] sm:py-[40px]">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center border border-white/25 bg-transparent text-[15px] text-white/70 transition hover:border-white hover:text-white"
          >
            ✕
          </button>

          {step === "plan" ? (
            <div className="text-left">
              <button
                type="button"
                className="m-back"
                onClick={() => {
                  setStep("apply");
                  setApplyStep(APPLY_STEPS - 1);
                }}
              >
                Back
              </button>
              <div className="m-head !mb-5 !mt-2">
                <span className="label">The application</span>
                <span className="m-progress">Billing</span>
              </div>
              <h2 className="m-q !mb-0 pr-8">Personal Coaching from Jacob &amp; Nuno</h2>
              <p className="mt-2 text-sm leading-relaxed text-white/50">
                Pick your plan. {FREE_TRIAL_DAYS} days free either way, cancel anytime.
              </p>

              <div className="field mt-5">
                <label htmlFor="jn-discount-code">Discount code</label>
                <div className="flex items-end gap-3">
                  <input
                    id="jn-discount-code"
                    type="text"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    value={code}
                    disabled={codeApplied || codeChecking}
                    onChange={(e) => {
                      setCode(e.target.value.toUpperCase());
                      setCodeError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void applyCode();
                      }
                    }}
                    placeholder="Enter code"
                    className="min-w-0 flex-1 !uppercase"
                  />
                  {codeApplied ? (
                    <button
                      type="button"
                      onClick={clearCode}
                      className="mb-[14px] shrink-0 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55 transition hover:text-white"
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={codeChecking || !code.trim()}
                      onClick={() => void applyCode()}
                      className="mb-[14px] shrink-0 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/70 transition hover:text-white disabled:opacity-40"
                    >
                      {codeChecking ? "Checking…" : "Apply"}
                    </button>
                  )}
                </div>
                {codeError ? (
                  <p className="mt-2 text-[13px] text-[#E07B6A]">{codeError}</p>
                ) : null}
                {discount ? (
                  <p className="mt-2 text-[13px] text-white/55">
                    {discount.discount_duration_months == null
                      ? `${discount.discount_pct}% off applied to every bill.`
                      : `${discount.discount_pct}% off your first bill after the trial.`}
                  </p>
                ) : null}
              </div>

              <div className="mt-6 grid gap-3">
                <div className="border border-white/20 p-5 text-left">
                  <span className="label text-white/45">
                    {permanentPct > 0
                      ? `Best value · ${permanentPct}% off`
                      : "Best value · save $125"}
                  </span>
                  <div className="mt-3 flex items-baseline gap-2">
                    <span className="text-[15px] text-white/35 line-through">
                      {permanentPct > 0 ? "$249.99" : "$375"}
                    </span>
                    <span className="text-[22px] font-semibold text-white">
                      {permanentPct > 0
                        ? applyPctToMoney("$249.99", permanentPct)
                        : "$249.99"}
                    </span>
                    <span className="text-[13px] text-white/50">every 3 months</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-snug text-white/50">
                    VIP coaching · {FREE_TRIAL_DAYS} days free, then billed once every 3 months.
                  </p>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => selectPlan("bundle")}
                    className="btn mt-5 w-full disabled:opacity-60"
                  >
                    {loading ? "Preparing…" : "Start 3 months free"}
                  </button>
                </div>

                <div className="border border-white/12 p-5 text-left">
                  <div className="flex items-baseline gap-2">
                    {permanentPct > 0 ? (
                      <span className="text-[15px] text-white/35 line-through">$124.99</span>
                    ) : null}
                    <span className="text-[20px] font-semibold text-white">
                      {permanentPct > 0
                        ? applyPctToMoney("$124.99", permanentPct)
                        : "$124.99"}
                    </span>
                    <span className="text-[13px] text-white/50">/mo</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-snug text-white/50">
                    VIP coaching · {FREE_TRIAL_DAYS} days free, then billed monthly.
                  </p>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => selectPlan("coaching")}
                    className="mt-5 flex h-12 w-full items-center justify-center border border-white/20 bg-transparent text-[12px] font-semibold uppercase tracking-[0.08em] text-white transition hover:border-white/45 disabled:opacity-60"
                  >
                    {loading ? "Preparing…" : "Start monthly free"}
                  </button>
                </div>

                <div className="border border-white/12 p-5 text-left">
                  <span className="label text-white/45">Community</span>
                  <div className="mt-3 flex items-baseline gap-2">
                    {permanentPct > 0 ? (
                      <span className="text-[15px] text-white/35 line-through">$29.99</span>
                    ) : null}
                    <span className="text-[20px] font-semibold text-white">
                      {permanentPct > 0
                        ? applyPctToMoney("$29.99", permanentPct)
                        : "$29.99"}
                    </span>
                    <span className="text-[13px] text-white/50">/mo</span>
                  </div>
                  <p className="mt-1 text-[13px] leading-snug text-white/50">
                    Self-guided community · coach-built program in the app.{" "}
                    {FREE_TRIAL_DAYS} days free, then{" "}
                    {permanentPct > 0
                      ? applyPctToMoney("$29.99", permanentPct)
                      : "$29.99"}
                    /mo.
                  </p>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => selectPlan("starter")}
                    className="mt-5 flex h-12 w-full items-center justify-center border border-white/20 bg-transparent text-[12px] font-semibold uppercase tracking-[0.08em] text-white transition hover:border-white/45 disabled:opacity-60"
                  >
                    {loading ? "Preparing…" : "Start community free"}
                  </button>
                </div>
              </div>
              {error ? <p className="consent !mt-5 !text-[#E07B6A]">{error}</p> : null}
            </div>
          ) : step === "checkout" && session ? (
            <div className="text-left">
              <div className="m-head">
                <span className="label">The application</span>
                <span className="m-progress">Checkout</span>
              </div>
              <h3 className="m-q">Complete your signup</h3>
              <p className="text-sm leading-relaxed text-white/55">
                <strong className="text-white">
                  {discount && discount.discount_duration_months != null
                    ? `$0 today, then ${applyPctToMoney(tierCfg.recurring, discount.discount_pct)} on ${trialEndLabel(FREE_TRIAL_DAYS)} (${discount.discount_pct}% off first bill), then ${tierCfg.recurring}.`
                    : `$0 today, then ${displayRecurring} on ${trialEndLabel(FREE_TRIAL_DAYS)}.`}
                </strong>{" "}
                Add your card to begin the {FREE_TRIAL_DAYS}-day free trial.
              </p>
              <div className="mt-6">
                <CoachingCheckoutForm
                  clientSecret={session.clientSecret}
                  publishableKey={session.publishableKey}
                  handle={source}
                  checkoutSessionId={session.sessionId}
                  // checkout_started already fired when the session was created
                  trackCheckoutOpen={false}
                />
              </div>
              <button
                type="button"
                className="m-back mt-5"
                onClick={() => {
                  setStep("plan");
                  setSession(null);
                }}
              >
                Back
              </button>
            </div>
          ) : (
            <form
              className="apply"
              onSubmit={(e) => {
                e.preventDefault();
                goApplyNext();
              }}
              noValidate
            >
              <div className="m-head">
                <span className="label">The application</span>
                <span className="m-progress">
                  {applyStep + 1} of {FLOW_STEPS}
                </span>
              </div>

              {applyStep === 0 ? (
                <div className="qstep active">
                  <h3 className="m-q">First, the basics.</h3>
                  <div className="row2">
                    <div className="field">
                      <label htmlFor="jn-name">Name</label>
                      <input
                        id="jn-name"
                        name="name"
                        type="text"
                        placeholder="Your name"
                        autoComplete="name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                      />
                    </div>
                    <div className="field field-phone">
                      <label htmlFor="jn-phone">Phone</label>
                      <div className="phone-line">
                        <button
                          type="button"
                          onClick={() => setCountryOpen(true)}
                          aria-haspopup="dialog"
                          aria-label={`Country: ${country.name} (+${country.dial})`}
                          className="phone-dial"
                        >
                          <span aria-hidden>{country.flag}</span>
                          <span>+{country.dial}</span>
                        </button>
                        <input
                          id="jn-phone"
                          name="phone"
                          type="tel"
                          placeholder="(555) 555-5555"
                          autoComplete="tel"
                          inputMode="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          required
                        />
                      </div>
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="jn-email">Email</label>
                    <input
                      id="jn-email"
                      name="email"
                      type="email"
                      placeholder="you@example.com"
                      autoComplete="email"
                      inputMode="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>
                </div>
              ) : null}

              {applyStep === 1 ? (
                <div className="qstep active">
                  <h3 className="m-q">Which do you struggle the most with?</h3>
                  <div className="choices">
                    {STRUGGLE_OPTIONS.map((opt) => (
                      <label className="choice" key={opt}>
                        <input
                          type="radio"
                          name="struggle"
                          value={opt}
                          checked={struggle === opt}
                          onChange={() => {
                            setStruggle(opt);
                            setError(null);
                            persistApplyProgress("struggle", { struggleValue: opt });
                            window.setTimeout(() => setApplyStep(2), 250);
                          }}
                        />
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              {applyStep === 2 ? (
                <div className="qstep active">
                  <h3 className="m-q">Why is this important to you?</h3>
                  <div className="choices">
                    {WHY_OPTIONS.map((opt) => (
                      <label className="choice" key={opt}>
                        <input
                          type="radio"
                          name="why"
                          value={opt}
                          checked={why === opt}
                          onChange={() => {
                            setWhy(opt);
                            setError(null);
                            persistApplyProgress("why", { whyValue: opt });
                            window.setTimeout(() => setApplyStep(3), 250);
                          }}
                        />
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              {applyStep === 3 ? (
                <div className="qstep active">
                  <h3 className="m-q">
                    Are you ready to make a financial commitment to your coaching?
                  </h3>
                  <div className="choices">
                    {COMMITMENT_OPTIONS.map((opt) => (
                      <label className="choice" key={opt}>
                        <input
                          type="radio"
                          name="commitment"
                          value={opt}
                          checked={commitment === opt}
                          onChange={() => {
                            setCommitment(opt);
                            setError(null);
                            trackApplyApplicationCompleted({
                              handle: source,
                              source,
                              creator_slug: source,
                              offer: "2on1",
                              page: "2on1_presale",
                              why: why.trim(),
                              struggle,
                              commitment: opt,
                            });
                            persistApplyProgress("commitment", {
                              commitmentValue: opt,
                            });
                            window.setTimeout(() => finishApplication(), 250);
                          }}
                        />
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              {error ? (
                <p className="consent !text-[#E07B6A]" style={{ display: "block" }}>
                  {error}
                </p>
              ) : null}

              <div className="m-nav">
                <button
                  className="m-back"
                  type="button"
                  onClick={goApplyBack}
                  disabled={false}
                >
                  Back
                </button>
                <button className="btn" type="submit">
                  Next
                </button>
              </div>
              <p className="consent">
                By applying you agree to receive texts and emails from JN Coaching about
                your application. Msg &amp; data rates may apply. Reply STOP anytime to
                opt out.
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
