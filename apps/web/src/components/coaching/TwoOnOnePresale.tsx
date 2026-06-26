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
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { CoachingCheckoutForm } from "@/components/coaching/CoachingCheckoutForm";
import {
  fetch2on1PresaleStats,
  fetchCheckoutStatus,
  join2on1Presale,
  start2on1PresaleCheckout,
  CoachingApiError,
  type TwoOnOnePresaleStats,
} from "@/lib/coachingApi";
import { track } from "@/lib/analytics";
import { SITE_LOGO_SRC } from "@/lib/siteUrls";

const DISPLAY_FONT = "var(--font-clash), var(--font-sans), sans-serif";

const COACHES = [
  {
    name: "Jacob",
    handle: "@jacoboestreichercoaching",
    src: "/assets/team/jacob1.jpeg",
    alt: "Jacob, competitive physique coach",
    tilt: "-4deg",
    objectPosition: "center 12%",
    align: "left" as const,
    delay: "0s",
  },
  {
    name: "Nuno",
    handle: "@nunoliftz",
    src: "/assets/team/nuno1.jpeg",
    alt: "Nuno, hypertrophy & physique coach",
    tilt: "4deg",
    objectPosition: "center 20%",
    align: "right" as const,
    delay: "-4.5s",
  },
] as const;

// What you actually get with 2:1 coaching — the core value props, kept to three
// concrete outcomes so the offer reads clearly.
const INCLUDED = [
  "A custom training plan built by Jacob + Nuno",
  "Form feedback and weekly adjustments",
  "Direct coaching support to keep you accountable",
] as const;

// Who this coaching is actually for — physique/hypertrophy niche. Shown as an
// auto-scrolling marquee so it reads as a lively list of who fits.
const AUDIENCE = [
  "Building an aesthetic physique",
  "Hypertrophy & muscle gain",
  "Cuts, bulks & recomps",
  "Stage / photoshoot prep",
  "Lean bulking done right",
  "Bringing up weak points",
] as const;

// The three steps from applying to getting coached — keeps the "what happens
// after I sign up?" question answered right on the page.
const STEPS = [
  {
    title: "Apply with your card",
    body: "Name, phone, email, and card on file. $0 charged today.",
  },
  {
    title: "Get approved",
    body: "We text and email you when a spot opens.",
  },
  {
    title: "Start training",
    body: "Pay the $100 deposit only if you commit after approval.",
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

function SpotsCounter({ stats }: { stats: TwoOnOnePresaleStats | null }) {
  if (!stats) return null;
  const pct = Math.min(100, Math.round((stats.count / stats.max) * 100));
  return (
    <div className="fo-2o1-rise w-full max-w-[280px]" style={{ animationDelay: "0.14s" }}>
      <div
        className="rounded-2xl px-5 py-4 text-center"
        style={{
          border: "1px solid rgba(255,255,255,.08)",
          background: "rgba(255,255,255,.03)",
        }}
      >
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#71717a]">
          {stats.full ? "All spots claimed" : "Spots claimed"}
        </p>
        <div className="mt-2 flex items-baseline justify-center gap-1">
          <span
            className="text-[26px] font-bold tabular-nums tracking-[-0.02em] text-[#f5f5f4]"
            style={{ fontFamily: DISPLAY_FONT }}
          >
            {stats.count}
          </span>
          <span className="text-[13px] font-medium text-[#52525b]">/ {stats.max}</span>
        </div>
        <div
          className="mt-3 h-[3px] w-full overflow-hidden rounded-full"
          style={{ background: "rgba(255,255,255,.06)" }}
        >
          <div
            className="h-full rounded-full bg-[#ff5a14] transition-all duration-700"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    </div>
  );
}

// Country dialing codes for the presale phone field.
// (+<dial><number>) so SMS works for international signups, not just US.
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

// Reveal-on-scroll: toggles the `is-in` class the first time the element
// enters the viewport, driving the `.fo-reveal` CSS transition. Reduced-motion
// is handled in CSS, so there's no synchronous state work here.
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

// Generic wrapper that reveals its children on scroll. Merges in any extra
// style so it can wrap already-styled blocks without clobbering them.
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

// A single timeline step that reveals on scroll, staggered by its index.
function StepItem({
  step,
  index,
}: {
  step: (typeof STEPS)[number];
  index: number;
}) {
  const { ref, inView } = useInView<HTMLLIElement>();
  return (
    <li
      ref={ref}
      className={`fo-reveal relative flex gap-4 pb-8 last:pb-0${inView ? " is-in" : ""}`}
      style={{ transitionDelay: `${index * 0.1}s` }}
    >
      <span
        className="relative z-[1] flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full text-[15px] font-bold text-[#0a0604]"
        style={{
          background: "#ff5a14",
          boxShadow: "0 8px 24px -8px rgba(255,90,20,.8)",
        }}
      >
        {index + 1}
      </span>
      <div className="pt-1">
        <h3 className="text-[16px] font-bold text-[#f5f5f4]">{step.title}</h3>
        <p className="mt-1 text-[13.5px] leading-relaxed text-[#a1a1aa]">
          {step.body}
        </p>
      </div>
    </li>
  );
}

export function TwoOnOnePresale({
  source = "jacob-and-nuno",
}: {
  /** Identifies which 2:1 offer this page is, so admin can tell signups apart
   *  (and filter) once there are multiple coach pairs. */
  source?: string;
} = {}) {
  const searchParams = useSearchParams();
  const [modalOpen, setModalOpen] = useState(false);
  const [stats, setStats] = useState<TwoOnOnePresaleStats | null>(null);
  const [appliedSuccess, setAppliedSuccess] = useState(false);

  const refreshStats = useCallback(() => {
    fetch2on1PresaleStats()
      .then(setStats)
      .catch(() => setStats(null));
  }, []);

  useEffect(() => {
    refreshStats();
  }, [refreshStats]);

  useEffect(() => {
    if (searchParams.get("applied") !== "1") return;
    setAppliedSuccess(true);
    refreshStats();
    const sessionId = searchParams.get("session_id");
    const slug = source.replace(/^\/coaching\//, "").replace(/^\//, "") || "jacob-and-nuno";
    window.history.replaceState({}, "", `/coaching/${slug}`);

    if (!sessionId) return;
    void (async () => {
      try {
        await fetchCheckoutStatus(sessionId);
      } catch {
        // Best-effort — webhook may still fulfill; retry once after a short delay.
        await new Promise((r) => setTimeout(r, 1500));
        try {
          await fetchCheckoutStatus(sessionId);
        } catch {
          /* ignore */
        }
      }
    })();
  }, [searchParams, refreshStats, source]);

  // Top of the 2:1 presale funnel. `presale_phone_submitted` (in the modal)
  // closes it; both share the `source` so PostHog can split by offer page.
  useEffect(() => {
    track("presale_viewed", { handle: source, source, offer: "2on1" });
  }, [source]);

  const openModal = useCallback(() => {
    if (stats?.full) return;
    setModalOpen(true);
  }, [stats?.full]);
  const closeModal = useCallback(() => setModalOpen(false), []);

  const presaleFull = Boolean(stats?.full);

  // Esc closes the modal; lock background scroll while it's open.
  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [modalOpen]);

  return (
    <div
      className="relative min-h-screen w-full overflow-hidden text-[#f5f5f4]"
      style={{ background: "#050406" }}
    >
      {/* background mesh + static glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 80% 55% at 50% -10%, rgba(255,110,50,.26) 0%, rgba(255,90,20,.07) 44%, transparent 72%), radial-gradient(ellipse 90% 70% at 50% 120%, rgba(120,45,30,.20) 0%, transparent 60%), linear-gradient(180deg,#0b0708 0%,#050406 60%,#000 100%)",
          backgroundSize: "100% 100%",
          backgroundRepeat: "no-repeat",
        }}
      />
      {/* faint grid, masked to the center */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-0 opacity-40"
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px)",
          backgroundSize: "60px 60px",
          maskImage:
            "radial-gradient(ellipse 80% 75% at 50% 38%,#000 22%,transparent 78%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 80% 75% at 50% 38%,#000 22%,transparent 78%)",
        }}
      />

      {/* NAV: centered logo */}
      <header className="absolute inset-x-0 top-0 z-30">
        <div className="mx-auto flex max-w-[1240px] items-center justify-center px-6 py-5 sm:px-8">
          <Link
            href="/coaching"
            aria-label="FitFo coaching home"
            className="flex items-center gap-2.5 no-underline transition-opacity hover:opacity-90"
          >
            <Image
              src={SITE_LOGO_SRC}
              alt=""
              width={28}
              height={28}
              className="h-7 w-7 object-contain"
              style={{ filter: "drop-shadow(0 4px 14px rgba(255,90,20,.5))" }}
            />
            <span className="flex flex-col leading-none">
              <span
                className="text-base font-bold tracking-[-0.01em] text-[#f5f5f4]"
                style={{ fontFamily: "var(--font-sans)" }}
              >
                FitFo
              </span>
              <span className="mt-0.5 text-[9.5px] font-bold uppercase tracking-[0.2em] text-[#ff6a2c]">
                Coaching
              </span>
            </span>
          </Link>
        </div>
      </header>

      <div className="relative z-10 mx-auto w-full max-w-[640px] px-5 pb-40 pt-[72px] sm:px-6 sm:pt-20">
        {/* HERO */}
        <section className="flex flex-col items-center text-center">
          <div className="flex flex-col items-center gap-4">
            <span className="fo-2o1-rise fo-2o1-pulse inline-flex items-center gap-2.5 rounded-full border border-primary/[0.42] bg-primary/10 px-4 py-[7px] text-[11.5px] font-bold uppercase tracking-[0.16em] text-[#ff8a4c]">
              <span
                className="h-2 w-2 rounded-full bg-[#ff6a2c]"
                style={{ boxShadow: "0 0 10px rgba(255,106,44,.9)" }}
              />
              Presale now open
            </span>
            <SpotsCounter stats={stats} />
          </div>

          <div
            className="fo-2o1-rise mt-8 flex w-full flex-col items-center gap-4 sm:mt-10"
            style={{ animationDelay: "0.06s" }}
          >
            <h1
              className="text-[clamp(2rem,5.1vw,3.7rem)] font-bold leading-[1.12] tracking-[-0.03em] text-[#f7f6f5]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              <span className="block">Two coaches.</span>
              <span className="fo-2o1-gradient-text mt-1 block pb-[0.08em] sm:mt-1.5">
                One mission: you.
              </span>
            </h1>
            <p
              className="max-w-[540px] text-[clamp(14.5px,1.6vw,17px)] leading-relaxed text-[#a1a1aa]"
              style={{ animationDelay: "0.12s", textWrap: "pretty" }}
            >
              <strong className="font-bold text-[#e7e5e4]">Jacob</strong> and{" "}
              <strong className="font-bold text-[#e7e5e4]">Nuno</strong> will build
              your training plan, review your progress, and keep you accountable
              every week.
            </p>
          </div>

          {/* duo composition */}
          <div
            className="fo-2o1-rise relative mt-10 flex items-center justify-center gap-[clamp(12px,2vw,28px)] sm:mt-12"
            style={{ animationDelay: "0.18s" }}
          >
          <span
            aria-hidden
            className="absolute left-1/2 top-1/2 z-0 h-[130%] w-[118%] -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{
              background:
                "radial-gradient(circle, rgba(255,90,20,.26), transparent 66%)",
              filter: "blur(40px)",
            }}
          />

          {COACHES.map((coach, i) => (
            <CoachCard key={coach.name} coach={coach} priority={i === 0} />
          ))}

          {/* + badge sits between the two cards via absolute centering */}
          <div
            className="absolute left-1/2 top-1/2 z-[3] flex h-[clamp(46px,6vw,62px)] w-[clamp(46px,6vw,62px)] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full backdrop-blur-md"
            style={{
              background: "rgba(10,6,5,.72)",
              border: "1px solid rgba(255,138,76,.4)",
              boxShadow: "0 12px 40px -10px rgba(255,90,20,.7)",
            }}
          >
            <span
              aria-hidden
              className="fo-2o1-badge-spin absolute -inset-0.5 rounded-full"
              style={{
                background:
                  "conic-gradient(from 0deg, transparent, rgba(255,90,20,.8), transparent 50%, rgba(255,138,76,.6), transparent) border-box",
                WebkitMask:
                  "linear-gradient(#000 0 0) padding-box, linear-gradient(#000 0 0)",
                WebkitMaskComposite: "xor",
                maskComposite: "exclude",
                border: "1.5px solid transparent",
              }}
            />
            <span
              className="text-[clamp(20px,3vw,30px)] font-bold text-transparent"
              style={{
                fontFamily: DISPLAY_FONT,
                background: "linear-gradient(135deg,#ffd9c2,#ff6a2c)",
                WebkitBackgroundClip: "text",
                backgroundClip: "text",
              }}
            >
              +
            </span>
          </div>
          </div>

          <div className="fo-2o1-pulse mt-8 inline-flex items-center gap-2.5 rounded-full border border-primary/[0.42] bg-primary/[0.08] px-[18px] py-2 text-[13px]">
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-[#ff6a2c]"
              style={{ boxShadow: "0 0 10px rgba(255,106,44,.9)" }}
            />
            <span className="font-medium text-[#a1a1aa]">More coaches joining</span>
            <span className="fo-2o1-gradient-text font-bold">Jesse Wilson</span>
          </div>
        </section>

        {/* what you get */}
        <section
          className="fo-2o1-rise mt-16 w-full rounded-[20px] border border-white/[0.08] bg-white/[0.02] p-5 text-left sm:mt-20 sm:p-6"
          style={{ animationDelay: "0.24s" }}
        >
          <p className="mb-4 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ff8a4c]">
            What you get
          </p>
          <ul className="grid gap-3.5">
            {INCLUDED.map((item) => (
              <li
                key={item}
                className="flex items-start gap-3 text-[14.5px] font-medium leading-snug text-[#d4d4d8]"
              >
                <span
                  aria-hidden
                  className="mt-[2px] flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full text-[11px] font-black text-[#0a0604]"
                  style={{ background: "#ff5a14" }}
                >
                  ✓
                </span>
                {item}
              </li>
            ))}
          </ul>
        </section>

        {/* HOW IT WORKS */}
        <section className="mt-16 sm:mt-20">
          <Reveal className="text-center">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#ff8a4c]">
              How it works
            </p>
            <h2
              className="mt-3 text-[clamp(22px,4vw,30px)] font-bold leading-tight tracking-[-0.02em] text-[#f5f5f4]"
              style={{ fontFamily: DISPLAY_FONT }}
            >
              Three steps to start
            </h2>
          </Reveal>

          <ol className="relative mx-auto mt-10 max-w-[420px]">
          <span
            aria-hidden
            className="absolute bottom-[28px] left-[19px] top-[14px] w-px"
            style={{
              background:
                "linear-gradient(180deg, #ff5a14 0%, rgba(255,90,20,.35) 60%, transparent 100%)",
            }}
          />
          {STEPS.map((step, i) => (
            <StepItem key={step.title} step={step} index={i} />
          ))}
          </ol>

          <Reveal delay={0.05} className="mt-12">
            <div
              className="relative overflow-hidden rounded-[22px] p-6 text-center sm:p-7"
              style={{
                border: "1px solid rgba(255,138,76,.3)",
                background:
                  "linear-gradient(135deg, rgba(255,90,20,.16) 0%, rgba(255,90,20,.04) 55%, rgba(255,255,255,.02) 100%)",
                boxShadow: "0 30px 80px -40px rgba(255,90,20,.6)",
              }}
            >
              <span className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.2em] text-[#ff8a4c]">
                🔒 Card on file
              </span>
              <p className="mx-auto mt-3 max-w-[440px] text-[clamp(15px,2.2vw,17px)] font-semibold leading-snug text-[#f5f5f4]">
                Save your card to apply.{" "}
                <span className="text-[#ff8a4c]">$0 charged today</span>. Pay the{" "}
                <span className="text-[#ff8a4c]">$100 deposit</span> only if you
                commit after approval.
              </p>
            </div>
          </Reveal>

          <Reveal delay={0.05} className="mt-12">
            <p className="text-center text-[11px] font-bold uppercase tracking-[0.2em] text-[#71717a]">
              Who it&apos;s for
            </p>
            <div
              className="fo-marquee group relative mt-4 overflow-hidden"
              style={{
                maskImage:
                  "linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent)",
                WebkitMaskImage:
                  "linear-gradient(90deg, transparent, #000 12%, #000 88%, transparent)",
              }}
            >
              <div className="fo-marquee-track flex w-max">
                {[...AUDIENCE, ...AUDIENCE].map((tag, i) => (
                  <span
                    key={`${tag}-${i}`}
                    className="mr-2.5 whitespace-nowrap rounded-full border border-white/[0.1] bg-white/[0.03] px-4 py-2 text-[13px] font-medium text-[#c4c4c8]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.05}>
            <p className="mt-12 text-center font-bold text-[12.5px] text-[#ffffff]">
              {presaleFull
                ? "All 200 spots are claimed. Join the waitlist by applying anyway."
                : "Spots are limited to 200 founding members."}
            </p>
          </Reveal>
        </section>
      </div>

      {/* sticky CTA bar — frosted glass */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 px-5 pb-[max(18px,env(safe-area-inset-bottom))] pt-[18px]"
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
        <div className="mx-auto flex w-full max-w-[460px] flex-col items-center gap-2.5">
          <button
            type="button"
            onClick={openModal}
            disabled={presaleFull}
            className="cta-lift group relative inline-flex h-[60px] w-full items-center justify-center overflow-hidden rounded-[16px] text-[18px] font-bold tracking-[-0.01em] text-white transition hover:-translate-y-[2px] disabled:cursor-not-allowed disabled:opacity-60"
            style={{
              fontFamily: "var(--font-sans)",
              background: "#ff5a14",
              boxShadow: "0 16px 44px -14px rgba(255,90,20,.9)",
            }}
          >
            <span
              aria-hidden
              className="fo-presale-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/40"
            />
            <span className="relative z-[1]">Apply for 2:1 Coaching</span>
          </button>
          <p className="text-center text-[12px] leading-relaxed text-[#a1a1aa]">
            Card on file · <span className="font-semibold text-[#e7e5e4]">$0 today</span>.
            {" "}
            <span className="font-semibold text-[#e7e5e4]">$100 deposit</span> only
            if you commit after approval.
          </p>
        </div>
      </div>

      {appliedSuccess ? (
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
            <Confirmation onDone={() => setAppliedSuccess(false)} />
          </div>
        </div>
      ) : null}

      {modalOpen ? <PresaleModal onClose={closeModal} source={source} /> : null}
    </div>
  );
}

function CoachCard({
  coach,
  priority,
}: {
  coach: (typeof COACHES)[number];
  priority: boolean;
}) {
  const innerRef = useRef<HTMLDivElement>(null);

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const el = innerRef.current;
    if (!el) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    el.style.transform = `perspective(800px) rotateY(${(px * 10).toFixed(
      2,
    )}deg) rotateX(${(-py * 10).toFixed(2)}deg) scale(1.03)`;
  };

  const onPointerLeave = () => {
    const el = innerRef.current;
    if (el) el.style.transform = "perspective(800px) rotateY(0) rotateX(0) scale(1)";
  };

  return (
    <figure
      className="fo-2o1-float relative z-[1] w-[clamp(150px,20vw,196px)]"
      style={{ ["--r" as string]: coach.tilt, animationDelay: coach.delay }}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
    >
      <div
        ref={innerRef}
        className="relative aspect-[4/5] overflow-hidden rounded-[20px] transition-transform duration-200"
        style={{
          border: "1px solid rgba(255,255,255,.14)",
          boxShadow:
            "0 28px 70px -28px rgba(0,0,0,.9), 0 0 0 1px rgba(255,90,20,.1)",
        }}
      >
        <Image
          src={coach.src}
          alt={coach.alt}
          fill
          priority={priority}
          sizes="(max-width: 768px) 45vw, 196px"
          className="object-cover"
          style={{ objectPosition: coach.objectPosition }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg,transparent 46%,rgba(5,4,6,.9) 100%)",
          }}
        />
        <figcaption
          className={`absolute bottom-3 ${
            coach.align === "left" ? "left-[13px] text-left" : "right-[13px] text-right"
          }`}
        >
          <div
            className="text-[clamp(16px,2vw,21px)] font-bold leading-none tracking-[-0.01em] text-white"
            style={{ fontFamily: DISPLAY_FONT }}
          >
            {coach.name}
          </div>
          <div className="mt-1 text-[clamp(8.5px,1vw,10.5px)] font-semibold text-[#ff8a4c]">
            {coach.handle}
          </div>
        </figcaption>
      </div>
    </figure>
  );
}

function PresaleModal({ onClose, source }: { onClose: () => void; source: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [countryCode, setCountryCode] = useState("US");
  const [countryOpen, setCountryOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [step, setStep] = useState<"contact" | "checkout">("contact");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [e164Phone, setE164Phone] = useState("");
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
      setError("Enter a valid email so we can confirm your application.");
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
      });
      setE164Phone(e164);
      setSession({
        clientSecret: checkout.client_secret,
        publishableKey: checkout.publishable_key,
      });
      setStep("checkout");
      // Best-effort lead + SMS; card save also stamps the row via webhook.
      void join2on1Presale({
        name: name.trim() || undefined,
        phone: e164,
        email: trimmedEmail,
        source,
      })
        .then(() => {
          track("presale_phone_submitted", {
            handle: source,
            source,
            offer: "2on1",
          });
        })
        .catch(() => {});
    } catch (err) {
      const msg =
        err instanceof CoachingApiError && err.message === "presale_full"
          ? "All 200 spots are claimed."
          : "Something went wrong. Try again.";
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-center justify-center p-6 backdrop-blur-xl"
      style={{ background: "rgba(3,2,4,.6)" }}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[520px]"
      >
        {/* orbiting conic glow */}
        <div
          aria-hidden
          className="fo-2o1-spin-slow pointer-events-none absolute left-1/2 top-1/2 z-0 h-[135%] w-[135%] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-50"
          style={{
            background:
              "conic-gradient(from 0deg, transparent 0deg, rgba(255,90,20,.5) 60deg, transparent 140deg, transparent 230deg, rgba(255,138,76,.35) 300deg, transparent 360deg)",
            filter: "blur(46px)",
          }}
        />

        <div
          className="fo-2o1-modal-in relative z-[1] max-h-[min(92vh,820px)] overflow-y-auto rounded-[26px] p-[clamp(26px,5vw,38px)]"
          style={{
            border: "1px solid rgba(255,255,255,.14)",
            background:
              "linear-gradient(180deg, rgba(255,255,255,.06) 0%, rgba(20,16,18,.50) 40%, rgba(16,12,14,.58) 100%)",
            backdropFilter: "blur(40px) saturate(185%)",
            WebkitBackdropFilter: "blur(40px) saturate(185%)",
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,.12), 0 50px 110px -34px rgba(0,0,0,.9)",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-4 top-4 flex h-[34px] w-[34px] items-center justify-center rounded-full text-base text-[#a1a1aa] transition hover:bg-white/[0.12] hover:text-white"
            style={{ background: "rgba(255,255,255,.06)" }}
          >
            ✕
          </button>

          {step === "checkout" && session ? (
            <div className="text-left">
              <div className="text-center text-[#ff8a4c]">
                <span className="text-[11.5px] font-bold uppercase tracking-[0.16em]">
                  $0 today
                </span>
              </div>
              <h2
                className="mt-[11px] text-center text-[clamp(22px,5vw,28px)] font-bold leading-[1.05] tracking-[-0.02em] text-[#f5f5f4]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                Save your card to apply
              </h2>
              <p className="mt-[9px] text-center text-sm leading-relaxed text-[#a1a1aa]">
                Your card secures your spot. You won&apos;t be charged until you
                commit after approval.
              </p>
              <div className="mt-[22px]">
                <CoachingCheckoutForm
                  clientSecret={session.clientSecret}
                  publishableKey={session.publishableKey}
                  handle={source}
                  presaleReserve={{
                    name,
                    phone: e164Phone,
                    email: email.trim(),
                  }}
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setStep("contact");
                  setSession(null);
                }}
                className="mt-4 w-full text-center text-[13px] text-[#71717a] underline-offset-2 hover:text-[#a1a1aa] hover:underline"
              >
                ← Back to contact info
              </button>
            </div>
          ) : (
            <form onSubmit={onContactSubmit} className="text-center">
              <div className="text-center text-[#ff8a4c]">
                <span className="text-[11.5px] font-bold uppercase tracking-[0.16em]">
                  Card on file · $0 today
                </span>
              </div>
              <h2
                className="mt-[11px] text-[clamp(24px,6vw,31px)] font-bold leading-[1.05] tracking-[-0.02em] text-[#f5f5f4]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                Apply for 2:1 Coaching
              </h2>
              <p className="mt-[9px] text-sm leading-relaxed text-[#a1a1aa]">
                Add your details, then save a card to apply. No charge today. We&apos;ll
                text and email you when your spot opens.
              </p>

              <div className="mt-[22px] grid gap-3">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  autoComplete="name"
                  required
                  className="h-[54px] w-full rounded-[14px] border border-white/[0.12] bg-white/[0.03] px-[18px] text-center text-[15px] text-[#f5f5f4] outline-none transition focus:border-primary focus:bg-white/[0.06]"
                />
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="Email address"
                  required
                  className="h-[54px] w-full rounded-[14px] border border-white/[0.12] bg-white/[0.03] px-[18px] text-center text-[15px] text-[#f5f5f4] outline-none transition focus:border-primary focus:bg-white/[0.06]"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCountryOpen(true)}
                    aria-haspopup="dialog"
                    aria-label={`Country: ${country.name} (+${country.dial})`}
                    className="flex h-[54px] shrink-0 items-center gap-1.5 rounded-[14px] border border-white/[0.12] bg-white/[0.03] px-[14px] text-[15px] text-[#f5f5f4] outline-none transition hover:bg-white/[0.06] focus:border-primary"
                  >
                    <span className="text-[17px] leading-none">
                      {country.flag}
                    </span>
                    <span className="font-medium">+{country.dial}</span>
                    <span aria-hidden className="text-[9px] text-[#a1a1aa]">
                      ▼
                    </span>
                  </button>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="Phone number"
                    required
                    className="h-[54px] w-full flex-1 rounded-[14px] border border-white/[0.12] bg-white/[0.03] px-[18px] text-[15px] text-[#f5f5f4] outline-none transition focus:border-primary focus:bg-white/[0.06]"
                  />
                </div>
              </div>

              {error ? (
                <p className="mt-[11px] text-[13px] text-red-400">{error}</p>
              ) : null}

              <button
                type="submit"
                disabled={loading}
                className="cta-lift group relative mt-[18px] flex h-[56px] w-full items-center justify-center gap-2.5 overflow-hidden rounded-full text-base font-bold text-white transition hover:-translate-y-0.5 disabled:opacity-70"
                style={{
                  fontFamily: "var(--font-sans)",
                  background: "#ff5a14",
                  boxShadow: "0 16px 44px -12px rgba(255,90,20,.85)",
                }}
              >
                <span
                  aria-hidden
                  className="fo-presale-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/40"
                />
                <span className="relative z-[1] flex items-center gap-2">
                  {loading ? (
                    <>
                      <Loader2 size={18} className="animate-spin" />
                      Preparing…
                    </>
                  ) : (
                    "Continue to save card"
                  )}
                </span>
              </button>

              <p className="mt-[14px] flex items-center justify-center gap-[7px] text-[12.5px] text-[#a1a1aa]">
                🔒 Card on file · $0 today · $100 deposit only if you commit
                after approval.
              </p>
              <p className="mt-[6px] text-[11.5px] leading-relaxed text-[#71717a]">
                We&apos;ll text and email you when your spot opens. Reply STOP
                anytime.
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

function Confirmation({ onDone }: { onDone: () => void }) {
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
        Application received
      </p>
      <h2
        className="mt-2.5 text-[clamp(26px,6vw,34px)] font-bold leading-[1.04] tracking-[-0.02em] text-[#f5f5f4]"
        style={{ fontFamily: DISPLAY_FONT }}
      >
        You&apos;re on the list.
      </h2>
      <p className="mx-auto mt-[13px] max-w-[340px] text-sm leading-relaxed text-[#a1a1aa]">
        Your card is on file and you won&apos;t be charged today. We&apos;ll text
        and email you when your 2:1 spot opens. $100 deposit only if you commit
        after approval.
      </p>
      <button
        type="button"
        onClick={onDone}
        className="mt-6 h-[50px] rounded-full border border-white/[0.16] bg-white/[0.04] px-7 text-[14.5px] font-semibold text-[#f5f5f4] transition hover:bg-white/[0.08]"
      >
        Done
      </button>
    </div>
  );
}
