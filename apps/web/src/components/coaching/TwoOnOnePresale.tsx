"use client";

import Image from "next/image";
import Link from "next/link";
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
  trackCheckoutStarted,
  trackCardHoldPaymentCompleted,
  trackEmailPhoneCaptured,
  trackLandingPageOpened,
} from "@/lib/analytics";
import { FitFoAppShowcase } from "@/components/site/FitFoAppShowcase";
import { InstagramIcon } from "@/app/[handle]/coachBrand";
import { OPEN_APP_WEB_PATH, SITE_LOGO_SRC, buildRedeemAppUrl } from "@/lib/siteUrls";

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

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
    objectPosition: "center 20%",
  },
] as const;

const WEEK = [
  {
    day: "Day 1",
    title: "Start in minutes",
    body: "Pay, get your code, open FitFo. Jacob and Nuno lock in your first plan within a day.",
  },
  {
    day: "Train days",
    title: "Sessions that fit your week",
    body: "Your plan matches the days you can train. Flag a busy week and it bends instead of breaking.",
  },
  {
    day: "Check-ins",
    title: "Your coaches stay on it",
    body: "Log weight, sessions, and how you feel. Coaches review and adjust next week.",
  },
  {
    day: "Weekly",
    title: "Plan reviewed against reality",
    body: "Calories and training reviewed against what you logged. Every change coach-approved.",
  },
] as const;

const DOCS = [
  {
    title: "Onboarding",
    body: "Tell us your schedule, equipment, and goal. Coaches approve your plan before you start.",
  },
  {
    title: "Training",
    body: "Sessions match your days and equipment. When a week goes sideways, the plan bends around it.",
  },
  {
    title: "Check-ins",
    body: "Quick updates on sleep, energy, and progress. Coaches review every check-in.",
  },
  {
    title: "Nutrition",
    body: "Targets reviewed weekly against what you logged. Every change is coach-approved.",
  },
  {
    title: "The Room",
    body: "Wins, questions, and people chasing the same physique. Jacob and Nuno post and reply.",
  },
  {
    title: "Membership",
    body: "From $30/mo, or $125/mo for full 2:1 coaching. Cancel anytime, all in the FitFo app.",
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
    price: "$30",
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
    recurring: "$30/mo",
    cta: "Start · $30/mo",
  },
  {
    id: "coaching",
    name: "VIP Community",
    tagline: "Coaching built around you. Jacob and Nuno write your training and your nutrition themselves, revise both as your results move, and coach you live every week.",
    price: "$125",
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
    recurring: "$125/mo",
    cta: "Join now · $125/mo",
    featured: true,
  },
  {
    id: "bundle",
    name: "VIP Community, 3 months",
    tagline: "The full arc, coached end to end. Three months for $250 (reg $375), about $3 a day. Your training and nutrition authored by both coaches, then rebuilt around what your results actually do.",
    price: "$250",
    cadence: "/3 mo",
    perDay: "About $3 a day.",
    description:
      "The full arc, coached end to end. Same private programming and nutrition from Jacob and Nuno, billed once every 3 months.",
    perks: [
      "Everything in 2:1 Coaching",
      "Private programming and nutrition",
      "Weekly time plus coaching calls",
      "One payment covers 3 months",
    ],
    recurring: "$250 every 3 months",
    cta: "Join now · $250 / 3 mo",
  },
];

const DEFAULT_TIER: TierId = "coaching";

function tierById(id: TierId): Tier {
  return TIERS.find((t) => t.id === id) ?? TIERS[1]!;
}

function priceToNumber(price: string): number {
  const n = Number.parseFloat(price.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
}

// Cheapest way in - drives the "starts at" hero copy so it always reflects the
// lowest available plan instead of a hard-coded price.
const LOWEST_TIER: Tier = TIERS.reduce(
  (lowest, tier) => (priceToNumber(tier.price) < priceToNumber(lowest.price) ? tier : lowest),
  TIERS[0]!,
);

const CLIENT_WINS = [
  {
    name: "Marcus D.",
    metric: "−11 lb · 14 weeks",
    quote:
      "First time a plan actually moved with my travel weeks. Jacob caught the plateau before I did.",
  },
  {
    name: "Sam R.",
    metric: "+18 lb squat · 10 weeks",
    quote:
      "I used to restart every Monday. Now I check in, they adjust, and I just train.",
  },
  {
    name: "Elena K.",
    metric: "Stage prep · 16 weeks",
    quote:
      "Nuno’s form notes on my hip hinge alone were worth it. Felt coached, not left in an app.",
  },
  {
    name: "Chris P.",
    metric: "−9.2 lb · kept strength",
    quote:
      "Cut without losing my bench. Weekly reviews against what I logged, not what I wished I ate.",
  },
  {
    name: "Jordan M.",
    metric: "4 sessions / week locked",
    quote:
      "Schedule blew up twice. They bent the week instead of letting me fall off. That stuck.",
  },
  {
    name: "Priya S.",
    metric: "First consistent cut",
    quote:
      "The room keeps me honest. Seeing other people’s check-ins made me stop training alone.",
  },
] as const;

const FAQS = [
  {
    q: "Who actually builds my plan?",
    a: "Jacob and Nuno. They approve your plan and review your check-ins each week.",
  },
  {
    q: "What am I charged?",
    a: "$30/mo for The Community, $125/mo for 2:1 Coaching, or $250 every 3 months for the Bundle. First payment today, then on that cadence. Cancel anytime.",
  },
  {
    q: "Do I need a gym or experience?",
    a: "No. Your plan is built from your equipment, schedule, and level. Day one is a session you can actually do.",
  },
  {
    q: "How is this different from a workout app?",
    a: "Apps give everyone the same plan. Here, coaches review your week and your plan bends around your real life.",
  },
  {
    q: "What happens after I pay?",
    a: "You get an access code by email. Download FitFo, enter the code, and coaching starts.",
  },
] as const;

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

  useEffect(() => {
    if (searchParams.get("paid") !== "1") return;
    setPaidSuccess(true);
    trackCardHoldPaymentCompleted({
      handle: source,
      source,
      offer: "2on1",
      page: "2on1_presale",
      flow: "paid",
    });
    const sessionId = searchParams.get("session_id");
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

  useEffect(() => {
    trackLandingPageOpened("2on1_presale", { handle: source, source, offer: "2on1", live: true });
  }, [source]);

  useEffect(() => {
    const onScroll = () => setStickyVisible(window.scrollY > 420);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const [modalStep, setModalStep] = useState<"plan" | "contact">("plan");
  const openModal = useCallback((tier: TierId = DEFAULT_TIER) => {
    setSelectedTier(tier);
    setModalStep("contact");
    setModalOpen(true);
  }, []);
  const openJoin = useCallback(() => {
    setModalStep("plan");
    setModalOpen(true);
  }, []);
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
          <Link href="/coaching" className="flex items-center gap-2.5 no-underline">
            <Image src={SITE_LOGO_SRC} alt="" width={26} height={26} className="h-[26px] w-[26px] object-contain" />
            <span className="text-[15px] font-bold tracking-[-0.01em]">
              <span className="text-[#ff6a2c]">JN</span>{" "}
              <span className="text-[#f5f5f4]">Coaching</span>
            </span>
          </Link>
          <CtaButton onClick={openJoin} size="sm">
            Join now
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
            <div className="flex flex-col items-center gap-2.5 sm:items-start">
              <Eyebrow>Jacob &amp; Nuno</Eyebrow>
            </div>
            <h1
              className="mt-4 text-[clamp(2rem,4.6vw,3.4rem)] font-bold leading-[1.08] tracking-[-0.03em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Two coaches on your plan every week,{" "}
              <em className="not-italic text-[#ff6a2c]">for {LOWEST_TIER.price}</em> to start.
            </h1>
            <p className="mx-auto mt-4 max-w-[520px] text-[15.5px] leading-relaxed text-[#a1a1aa] sm:mx-0">
              Jacob and Nuno build your training and nutrition, then rewrite both
              around your results. Start in The Community or go full 2:1.
            </p>
            <div className="mt-7 flex flex-col items-center gap-2.5 sm:items-start">
              <CtaButton onClick={openJoin}>Join now →</CtaButton>
              <p className="text-[14px] text-[#a1a1aa]">
                Then <b className="text-[#f5f5f4]">{LOWEST_TIER.recurring}</b>. Cancel anytime.
              </p>
              <p className="text-[14px] font-semibold text-[#ff8a4c]">{LOWEST_TIER.perDay}</p>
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
                Plans from {LOWEST_TIER.price}{LOWEST_TIER.cadence}
              </p>
              <span
                className="absolute bottom-5 right-4 inline-flex items-center rounded-full bg-[#ff5a14] px-3.5 py-1.5 text-[12px] font-bold text-[#1a0a02]"
                style={{ boxShadow: "0 10px 26px -10px rgba(255,90,20,.85)" }}
              >
                Join now →
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* PRICING */}
      <section id="pricing" className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[900px]">
          <Reveal className="mx-auto max-w-[620px] text-center">
            <Eyebrow center>Two ways in</Eyebrow>
            <h2 className="mt-3 text-[clamp(1.7rem,4vw,2.6rem)] font-bold leading-[1.1] tracking-[-0.02em]" style={{ fontFamily: DISPLAY_FONT }}>
              Two ways to be coached by
              <br />
              Jacob &amp; Nuno.
            </h2>
          </Reveal>
          <div className="mt-12 grid gap-4 lg:grid-cols-2 lg:items-stretch">
            {/* VIP COMMUNITY — full 2:1 coaching, monthly or 3-month block */}
            <Reveal className="h-full">
              <div
                className="relative flex h-full flex-col rounded-[24px] border border-[#ff6a2c]/55 bg-[#140f0c] p-6 text-left sm:p-7"
                style={{ boxShadow: "0 40px 80px -48px rgba(255,90,20,.55)" }}
              >
                <span className="absolute -top-3 left-6 inline-flex rounded-full bg-[#ff5a14] px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] text-white">
                  Coached to your goal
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
                    {vipCycle === "quarterly" ? "$250" : "$125"}
                  </span>
                  <span className="text-[14px] font-semibold text-[#a1a1aa]">
                    {vipCycle === "quarterly" ? "every 3 months" : "/mo"}
                  </span>
                </div>
                <p className="mt-2 text-[13.5px] font-bold text-[#ff8a4c]">
                  {vipCycle === "quarterly" ? "About $3 a day." : "About $4 a day."}
                </p>

                <p className="mt-4 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                  {vipCycle === "quarterly"
                    ? "The full arc, coached end to end. Three months for $250 (reg $375), about $3 a day. Your training and your nutrition authored by both coaches, then rebuilt around what your results actually do."
                    : "The full arc, coached end to end. $125 a month, about $4 a day. Your training and your nutrition authored by both coaches, then rebuilt around what your results actually do."}
                </p>
                <ul className="mt-5 space-y-2.5">
                  {[
                    "Your training program built for you by Jacob and Nuno. Nothing off the shelf.",
                    "Your nutrition built for you by Jacob and Nuno, down to your calories and macros",
                    "Rewritten by both coaches as your results move",
                    "Time set aside for you every week, plus group coaching calls",
                    "Everything in The Community",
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
                  {vipCycle === "quarterly" ? "Join now · $250 / 3 mo" : "Join now · $125/mo"}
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
                    $30
                  </span>
                  <span className="text-[15px] font-semibold text-[#a1a1aa]">/mo</span>
                </div>
                <p className="mt-2 text-[13.5px] font-bold text-[#ff8a4c]">About $0.99 a day.</p>
                <p className="mt-4 text-[13.5px] leading-relaxed text-[#a1a1aa]">
                  Start today for under a dollar a day. A plan that moves with your week, your targets set for you, and both coaches posting in the members room.
                </p>
                <ul className="mt-5 space-y-2.5">
                  {[
                    "A plan that adapts to your week, your daily check-ins, and your progress",
                    "Or start from Jacob's or Nuno's own proven program",
                    "Calorie and macro targets set for you",
                    "Set by set training tracking: weight, reps, your last numbers",
                    "Food and cardio logged in the same place",
                  ].map((perk) => (
                    <li key={perk} className="flex gap-2.5 text-[13.5px] leading-snug text-[#d4d4d8]">
                      <span className="mt-0.5 shrink-0 text-[#ff6a2c]">✓</span>
                      {perk}
                    </li>
                  ))}
                </ul>
                <div className="flex-1" aria-hidden />
                <CtaButton onClick={() => openModal("starter")} className="mt-6 w-full">
                  Start · $30/mo
                </CtaButton>
              </div>
            </Reveal>
          </div>
          <p className="mx-auto mt-8 max-w-[560px] text-center text-[13px] leading-relaxed text-[#71717a]">
            3-session promise: do 3 sessions in your first 14 days on VIP Community. Don&apos;t feel the difference? Your coaches rebuild your plan.
          </p>
        </div>
      </section>

      {/* WEEK */}
      <section id="week" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal>
            <Eyebrow>What a week looks like</Eyebrow>
            <h2 className="mt-3 max-w-[640px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold leading-tight tracking-[-0.02em]" style={{ fontFamily: DISPLAY_FONT }}>
              You train. The plan keeps up. Your coaches stay on it.
            </h2>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {WEEK.map((w, i) => (
              <Reveal key={w.day} delay={i * 0.05}>
                <div className="h-full rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#ff8a4c]">{w.day}</div>
                  <h3 className="mt-2 text-[16px] font-bold text-[#f5f5f4]">{w.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#a1a1aa]">{w.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* APP */}
      <section id="app" className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal className="mx-auto max-w-[560px] text-center">
            <Eyebrow center>See the app</Eyebrow>
            <h2 className="mt-3 text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]" style={{ fontFamily: DISPLAY_FONT }}>
              This is what it looks like inside.
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#a1a1aa]">
              Train, check in, and get plan updates from your coaches.
            </p>
          </Reveal>
          <FitFoAppShowcase className="mt-10" />
        </div>
      </section>

      {/* HOW / DOCS */}
      <section id="how" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal>
            <Eyebrow>What the app actually does</Eyebrow>
            <h2 className="mt-3 max-w-[560px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]" style={{ fontFamily: DISPLAY_FONT }}>
              Plain answers, feature by feature.
            </h2>
            <p className="mt-3 max-w-[480px] text-[15px] text-[#a1a1aa]">
              Exactly what happens after you join.
            </p>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {DOCS.map((d, i) => (
              <Reveal key={d.title} delay={i * 0.04}>
                <div className="h-full rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                  <h3 className="text-[16px] font-bold text-[#f5f5f4]">{d.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#a1a1aa]">{d.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
          <div className="mt-12 flex flex-col items-center gap-2">
            <CtaButton onClick={openJoin}>Join now →</CtaButton>
            <p className="text-[13px] text-[#71717a]">Then {LOWEST_TIER.recurring}. Cancel anytime.</p>
          </div>
        </div>
      </section>

      {/* COACH LOOP */}
      <section className="border-y border-white/[0.06] bg-[#0c0a0d] px-5 py-20 sm:px-8">
        <div className="mx-auto grid max-w-[1100px] gap-10 lg:grid-cols-2 lg:items-center">
          <Reveal>
            <Eyebrow>A real coach, on record</Eyebrow>
            <h2 className="mt-3 text-[clamp(1.5rem,3.2vw,2.2rem)] font-bold tracking-[-0.02em]" style={{ fontFamily: DISPLAY_FONT }}>
              Your coaches actually see your week.
            </h2>
            <ul className="mt-6 space-y-4">
              {[
                ["Your intake gets read by your coaches", " and your plan is approved by name."],
                ["Your check-ins get reviewed.", " Rough week or plateau, next week adjusts from what you logged."],
                ["Weekly adjustments.", " Training and nutrition reviewed against what you logged, not a template."],
              ].map(([bold, rest]) => (
                <li key={bold} className="flex gap-3 text-[14.5px] leading-relaxed text-[#d4d4d8]">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#ff5a14] text-[11px] font-black text-[#0a0604]">
                    ✓
                  </span>
                  <span>
                    <b className="text-[#f5f5f4]">{bold}</b>
                    {rest}
                  </span>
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
                  Reviewed by Coach JN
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

      {/* CLIENT WINS */}
      <section id="wins" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[1100px]">
          <Reveal>
            <Eyebrow>Client wins</Eyebrow>
            <h2
              className="mt-3 max-w-[560px] text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold tracking-[-0.02em]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              People who stopped training alone.
            </h2>
            <p className="mt-3 max-w-[520px] text-[15px] text-[#a1a1aa]">
              What members say after a few weeks with Jacob &amp; Nuno.
            </p>
          </Reveal>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CLIENT_WINS.map((win, i) => (
              <Reveal key={win.name} delay={i * 0.04}>
                <article className="flex h-full flex-col rounded-2xl border border-white/[0.08] bg-white/[0.02] p-5">
                  <span className="inline-flex w-fit rounded-full border border-[#ff6a2c]/35 bg-[#ff5a14]/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                    {win.metric}
                  </span>
                  <p className="mt-4 flex-1 text-[15px] leading-relaxed text-[#d4d4d8]">
                    “{win.quote}”
                  </p>
                  <p className="mt-5 text-[13px] font-semibold text-[#f5f5f4]">{win.name}</p>
                </article>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* JOIN */}
      <section id="join" className="px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-[640px]">
          <div className="rounded-[28px] border border-white/12 bg-[#100e11] p-7 text-center sm:p-10">
            <Eyebrow center>Start today</Eyebrow>
            <h2 className="mt-3 text-[clamp(1.5rem,3.5vw,2.1rem)] font-bold tracking-[-0.02em]" style={{ fontFamily: DISPLAY_FONT }}>
              Pick your plan and start today.
            </h2>
            <p className="mx-auto mt-3 max-w-[420px] text-[15px] leading-relaxed text-[#a1a1aa]">
              Pick a plan, drop your details, and get your access code. Coaching starts as soon as payment clears.
            </p>
            <CtaButton onClick={openJoin} className="mt-7 w-full max-w-[360px]">
              Join now →
            </CtaButton>
            <p className="mt-4 text-[12px] leading-relaxed text-[#71717a]">
              By continuing you agree to receive emails and texts from{" "}
              <b className="text-[#a1a1aa]">JN Coaching</b> about your membership. Reply STOP anytime to opt out.
            </p>
          </div>

          <div className="mt-16">
            <h2 className="text-center text-[clamp(1.4rem,3vw,1.9rem)] font-bold tracking-[-0.02em]" style={{ fontFamily: DISPLAY_FONT }}>
              Questions
            </h2>
            <div className="mt-6 space-y-2">
              {FAQS.map((f) => (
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

      {/* FOOTER */}
      <footer className="border-t border-white/[0.06] px-5 py-10 sm:px-8">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center justify-between gap-4 sm:flex-row">
          <span className="text-[14px] font-bold">
            <span className="text-[#ff6a2c]">JN</span> Coaching
          </span>
          <a
            href={OPEN_APP_WEB_PATH}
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
            <b className="text-[#f5f5f4]">Plans from $30/mo.</b> Cancel anytime.
          </span>
          <CtaButton onClick={openJoin} size="sm" className="w-full sm:w-auto">
            Join now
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
  // VIP Community is one plan with two billing cadences (monthly $125 or the
  // 3-month block $250). A toggle inside the VIP card flips between them.
  const [vipCycle, setVipCycle] = useState<"monthly" | "quarterly">(
    initialTier === "coaching" ? "monthly" : "quarterly",
  );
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

  const country =
    COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];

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
      });
      trackCheckoutStarted({ handle: source, source, offer: "2on1" });
      trackEmailPhoneCaptured({
        handle: source,
        source,
        offer: "2on1",
        page: "2on1_presale",
        has_email: true,
        has_phone: true,
      });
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

          {step === "plan" ? (
            <div className="text-left">
              <h2
                className="pr-8 text-[clamp(22px,5vw,26px)] font-bold leading-tight tracking-[-0.02em] text-[#f5f5f4]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                Choose your plan
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#a1a1aa]">
                Pick how you want to work with Jacob and Nuno. Cancel anytime.
              </p>
              <div className="mt-5 grid gap-3">
                {/* VIP Community — full coaching, monthly or the 3-month block */}
                <div className="relative rounded-2xl border border-[#ff6a2c]/55 bg-[#140f0c] p-4 text-left">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[15px] font-bold text-[#f5f5f4]">VIP Community</span>
                    <div className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.03] p-0.5">
                      <button
                        type="button"
                        onClick={() => setVipCycle("monthly")}
                        className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition ${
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
                        className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition ${
                          vipCycle === "quarterly"
                            ? "bg-[#ff5a14] text-white"
                            : "text-[#a1a1aa] hover:text-[#f5f5f4]"
                        }`}
                      >
                        3 months · save $125
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 flex items-baseline gap-2">
                    {vipCycle === "quarterly" ? (
                      <span className="text-[15px] font-semibold text-[#71717a] line-through">$375</span>
                    ) : null}
                    <span className="text-[22px] font-bold text-[#f5f5f4]">
                      {vipCycle === "quarterly" ? "$250" : "$125"}
                    </span>
                    <span className="text-[13px] font-semibold text-[#a1a1aa]">
                      {vipCycle === "quarterly" ? "every 3 months" : "/mo"}
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] font-bold text-[#ff8a4c]">
                    {vipCycle === "quarterly" ? "About $3 a day." : "About $4 a day."}
                  </p>
                  <p className="mt-2 text-[12.5px] leading-snug text-[#a1a1aa]">
                    {vipCycle === "quarterly"
                      ? "The full arc, coached end to end. Three months for $250 (reg $375), about $3 a day. Your training and your nutrition authored by both coaches, then rebuilt around what your results actually do."
                      : "Coaching built around you. Jacob and Nuno write your training and your nutrition themselves, revise both as your results move, and coach you live every week."}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setTier(vipCycle === "quarterly" ? "bundle" : "coaching");
                      setStep("contact");
                    }}
                    className="mt-3 flex h-11 w-full items-center justify-center rounded-xl bg-primary text-[14px] font-semibold text-white transition hover:brightness-110"
                  >
                    {vipCycle === "quarterly" ? "Select · $250 / 3 mo" : "Select · $125/mo"}
                  </button>
                </div>

                {/* The Community — self-guided, coach-built program */}
                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-left">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[15px] font-bold text-[#f5f5f4]">The Community</span>
                    <span className="text-[18px] font-bold text-[#f5f5f4]">
                      $30<span className="text-[13px] font-semibold text-[#a1a1aa]">/mo</span>
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] font-bold text-[#ff8a4c]">About $0.99 a day.</p>
                  <p className="mt-2 text-[12.5px] leading-snug text-[#a1a1aa]">
                    Start today for under a dollar a day. A plan that moves with your week, your
                    targets set for you, and both coaches posting in the members room.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setTier("starter");
                      setStep("contact");
                    }}
                    className="mt-3 flex h-11 w-full items-center justify-center rounded-xl border border-white/15 bg-white/[0.04] text-[14px] font-semibold text-[#f5f5f4] transition hover:border-[#ff6a2c]/55 hover:bg-white/[0.08]"
                  >
                    Select · $30/mo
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
                Your card is charged{" "}
                <strong className="text-[#e7e5e4]">{tierCfg.price} today</strong>. Coaching starts as
                soon as payment clears.
              </p>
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
                  onClick={() => setStep("plan")}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.06] px-3.5 py-1.5 text-[12.5px] font-bold text-[#f5f5f4] transition hover:border-[#ff6a2c]/70 hover:bg-[#ff5a14]/15 hover:text-white"
                >
                  ← Change plan
                </button>
                <div className="inline-flex items-center gap-2 rounded-full border border-[#ff6a2c]/40 bg-[#ff5a14]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#ff8a4c]">
                  {tierCfg.name} · {tierCfg.price}
                  {tierCfg.cadence}
                </div>
              </div>
              <h2
                className="mt-3 pr-8 text-[clamp(22px,5vw,26px)] font-bold leading-tight tracking-[-0.02em] text-[#f5f5f4]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                Start with Jacob &amp; Nuno
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#a1a1aa]">
                You&apos;ll pay{" "}
                <strong className="text-[#e7e5e4]">{tierCfg.price} today</strong>{" "}
                to start. Then {tierCfg.recurring}, cancel anytime.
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
                  "Continue to payment"
                )}
              </button>

              <p className="mt-4 text-center text-xs leading-relaxed text-[#71717a]">
                {tierCfg.price} charged today · then {tierCfg.recurring} · Cancel anytime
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
        Payment received.
      </h2>
      <p className="mx-auto mt-[13px] max-w-[340px] text-sm leading-relaxed text-[#a1a1aa]">
        {accessCode ? (
          <>
            You&apos;re all set. Your payment went through. Your access code is{" "}
            <strong className="font-bold tracking-[0.08em] text-[#f5f5f4]">{accessCode}</strong>
            . We also emailed it to you.
          </>
        ) : (
          <>Your payment is processing. We&apos;re emailing your access code now.</>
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
