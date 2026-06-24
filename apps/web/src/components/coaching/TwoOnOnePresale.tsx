"use client";

import Image from "next/image";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { join2on1Presale } from "@/lib/coachingApi";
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

// What the 2:1 program includes, shown as a quick value list on the hero.
const INCLUDED = [
  "Weekly 1:1 video calls",
  "Daily check-ins",
  "Fully custom programming",
  "Form reviews on every lift",
] as const;

// Country dialing codes for the presale phone field. We submit E.164
// (+<dial><number>) so SMS works for international signups, not just US.
type Country = { code: string; name: string; dial: string; flag: string };
const COUNTRIES: Country[] = [
  { code: "US", name: "United States", dial: "1", flag: "🇺🇸" },
  { code: "CA", name: "Canada", dial: "1", flag: "🇨🇦" },
  { code: "GB", name: "United Kingdom", dial: "44", flag: "🇬🇧" },
  { code: "AU", name: "Australia", dial: "61", flag: "🇦🇺" },
  { code: "IE", name: "Ireland", dial: "353", flag: "🇮🇪" },
  { code: "NZ", name: "New Zealand", dial: "64", flag: "🇳🇿" },
  { code: "DE", name: "Germany", dial: "49", flag: "🇩🇪" },
  { code: "FR", name: "France", dial: "33", flag: "🇫🇷" },
  { code: "ES", name: "Spain", dial: "34", flag: "🇪🇸" },
  { code: "PT", name: "Portugal", dial: "351", flag: "🇵🇹" },
  { code: "IT", name: "Italy", dial: "39", flag: "🇮🇹" },
  { code: "NL", name: "Netherlands", dial: "31", flag: "🇳🇱" },
  { code: "BE", name: "Belgium", dial: "32", flag: "🇧🇪" },
  { code: "CH", name: "Switzerland", dial: "41", flag: "🇨🇭" },
  { code: "AT", name: "Austria", dial: "43", flag: "🇦🇹" },
  { code: "SE", name: "Sweden", dial: "46", flag: "🇸🇪" },
  { code: "NO", name: "Norway", dial: "47", flag: "🇳🇴" },
  { code: "DK", name: "Denmark", dial: "45", flag: "🇩🇰" },
  { code: "FI", name: "Finland", dial: "358", flag: "🇫🇮" },
  { code: "PL", name: "Poland", dial: "48", flag: "🇵🇱" },
  { code: "CZ", name: "Czechia", dial: "420", flag: "🇨🇿" },
  { code: "GR", name: "Greece", dial: "30", flag: "🇬🇷" },
  { code: "RO", name: "Romania", dial: "40", flag: "🇷🇴" },
  { code: "MX", name: "Mexico", dial: "52", flag: "🇲🇽" },
  { code: "BR", name: "Brazil", dial: "55", flag: "🇧🇷" },
  { code: "AR", name: "Argentina", dial: "54", flag: "🇦🇷" },
  { code: "CL", name: "Chile", dial: "56", flag: "🇨🇱" },
  { code: "CO", name: "Colombia", dial: "57", flag: "🇨🇴" },
  { code: "PE", name: "Peru", dial: "51", flag: "🇵🇪" },
  { code: "AE", name: "United Arab Emirates", dial: "971", flag: "🇦🇪" },
  { code: "SA", name: "Saudi Arabia", dial: "966", flag: "🇸🇦" },
  { code: "IL", name: "Israel", dial: "972", flag: "🇮🇱" },
  { code: "TR", name: "Turkey", dial: "90", flag: "🇹🇷" },
  { code: "ZA", name: "South Africa", dial: "27", flag: "🇿🇦" },
  { code: "NG", name: "Nigeria", dial: "234", flag: "🇳🇬" },
  { code: "EG", name: "Egypt", dial: "20", flag: "🇪🇬" },
  { code: "IN", name: "India", dial: "91", flag: "🇮🇳" },
  { code: "PK", name: "Pakistan", dial: "92", flag: "🇵🇰" },
  { code: "PH", name: "Philippines", dial: "63", flag: "🇵🇭" },
  { code: "ID", name: "Indonesia", dial: "62", flag: "🇮🇩" },
  { code: "MY", name: "Malaysia", dial: "60", flag: "🇲🇾" },
  { code: "SG", name: "Singapore", dial: "65", flag: "🇸🇬" },
  { code: "HK", name: "Hong Kong", dial: "852", flag: "🇭🇰" },
  { code: "JP", name: "Japan", dial: "81", flag: "🇯🇵" },
  { code: "KR", name: "South Korea", dial: "82", flag: "🇰🇷" },
  { code: "CN", name: "China", dial: "86", flag: "🇨🇳" },
  { code: "TH", name: "Thailand", dial: "66", flag: "🇹🇭" },
  { code: "VN", name: "Vietnam", dial: "84", flag: "🇻🇳" },
];

export function TwoOnOnePresale({
  source = "jacob-and-nuno",
}: {
  /** Identifies which 2:1 offer this page is, so admin can tell signups apart
   *  (and filter) once there are multiple coach pairs. */
  source?: string;
} = {}) {
  const [modalOpen, setModalOpen] = useState(false);

  const openModal = useCallback(() => setModalOpen(true), []);
  const closeModal = useCallback(() => setModalOpen(false), []);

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
        <div className="mx-auto flex max-w-[1240px] items-center justify-center px-8 py-6">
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
                style={{ fontFamily: DISPLAY_FONT }}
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

      {/* HERO */}
      <main className="relative z-10 mx-auto flex min-h-screen max-w-[1080px] flex-col items-center justify-center px-6 pb-12 pt-[104px] text-center">
        <span className="fo-2o1-rise fo-2o1-pulse inline-flex items-center gap-2.5 rounded-full border border-primary/[0.42] bg-primary/10 px-4 py-[7px] text-[11.5px] font-bold uppercase tracking-[0.16em] text-[#ff8a4c]">
          <span
            className="h-2 w-2 rounded-full bg-[#ff6a2c]"
            style={{ boxShadow: "0 0 10px rgba(255,106,44,.9)" }}
          />
          Presale now open
        </span>

        <h1
          className="fo-2o1-rise mt-5 text-[clamp(2.4rem,6.2vw,4.6rem)] font-bold leading-[0.94] tracking-[-0.04em] text-[#f7f6f5]"
          style={{ fontFamily: DISPLAY_FONT, animationDelay: "0.06s" }}
        >
          <span className="block">Two coaches.</span>
          <span className="fo-2o1-gradient-text block">One mission: you.</span>
        </h1>

        <p
          className="fo-2o1-rise mt-5 max-w-[540px] text-[clamp(14.5px,1.6vw,17px)] leading-relaxed text-[#a1a1aa]"
          style={{ animationDelay: "0.12s", textWrap: "pretty" }}
        >
          <strong className="font-bold text-[#e7e5e4]">Jacob</strong> and{" "}
          <strong className="font-bold text-[#e7e5e4]">Nuno</strong> in your
          corner, building your plan, breaking down every lift, and holding you
          to it. Every single day.
        </p>

        {/* duo composition */}
        <div
          className="fo-2o1-rise relative mt-[34px] flex items-center justify-center gap-[clamp(12px,2vw,28px)]"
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

          {/* × badge sits between the two cards via absolute centering */}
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
              ×
            </span>
          </div>
        </div>

        {/* more coaches coming */}
        <p
          className="fo-2o1-rise mt-[22px] max-w-[460px] text-[13.5px] font-medium text-[#a1a1aa]"
          style={{ animationDelay: "0.2s" }}
        >
          More of your favorite coaches are joining the team, including{" "}
          <span className="font-semibold text-[#e7e5e4]">Jesse Wilson</span>.
        </p>

        {/* CTA */}
        <button
          type="button"
          onClick={openModal}
          className="cta-lift group relative mt-[42px] inline-flex h-[88px] items-center justify-center overflow-hidden rounded-full px-[clamp(48px,8vw,84px)] text-[clamp(22px,2.6vw,28px)] font-semibold tracking-[-0.01em] text-[#0a0604] transition hover:-translate-y-[3px]"
          style={{
            fontFamily: DISPLAY_FONT,
            background: "#ff5a14",
            boxShadow: "0 24px 64px -14px rgba(255,90,20,.95)",
          }}
        >
          <span
            aria-hidden
            className="fo-presale-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/40"
          />
          <span className="relative z-[1]">Sign up for presale</span>
        </button>

        {/* pricing note */}
        <p
          className="fo-2o1-rise mt-[18px] text-[13.5px] text-[#a1a1aa]"
          style={{ animationDelay: "0.21s" }}
        >
          $0 to join the presale ·{" "}
          <span className="font-semibold text-[#ff8a4c]">$100 upon commitment</span> locks your
          spot
        </p>

        {/* stats */}
        <div className="fo-2o1-rise mt-[34px] flex items-center justify-center gap-[clamp(20px,4vw,48px)]">
          <Stat value="2:1" label="coaches per client" countTo={2} />
          <span className="h-8 w-px bg-white/10" />
          <Stat value="24/7" label="direct access" />
          <span className="h-8 w-px bg-white/10" />
          <Stat value="$0" label="to join presale" />
        </div>

        {/* what's included */}
        <ul
          className="fo-2o1-rise mt-[30px] flex max-w-[640px] flex-wrap items-center justify-center gap-x-[clamp(16px,3vw,26px)] gap-y-2.5"
          style={{ animationDelay: "0.24s" }}
        >
          {INCLUDED.map((item) => (
            <li
              key={item}
              className="flex items-center gap-2 text-[13.5px] font-medium text-[#c4c4c8]"
            >
              <span
                aria-hidden
                className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-[10px] font-black text-[#0a0604]"
                style={{ background: "#ff5a14" }}
              >
                ✓
              </span>
              {item}
            </li>
          ))}
        </ul>
      </main>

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

function Stat({
  value,
  label,
  countTo,
}: {
  value: string;
  label: string;
  countTo?: number;
}) {
  // For "2:1" we count the leading number up on mount; everything else is static.
  const [display, setDisplay] = useState(countTo != null ? "0" : value);

  useEffect(() => {
    if (countTo == null) return;
    const dur = 1000;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(value.replace(/^\d+/, String(Math.round(countTo * eased))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [countTo, value]);

  return (
    <div>
      <div
        className="text-[clamp(26px,3vw,34px)] font-bold tracking-[-0.02em] text-[#f5f5f4]"
        style={{ fontFamily: DISPLAY_FONT }}
      >
        {display}
      </div>
      <div className="mt-[5px] text-[11.5px] font-medium text-[#71717a]">
        {label}
      </div>
    </div>
  );
}

function PresaleModal({ onClose, source }: { onClose: () => void; source: string }) {
  const [name, setName] = useState("");
  const [countryCode, setCountryCode] = useState("US");
  const [phone, setPhone] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  const country =
    COUNTRIES.find((c) => c.code === countryCode) ?? COUNTRIES[0];

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 7) {
      setError("Enter a valid phone number.");
      return;
    }
    // Combine the selected country's dial code with the typed number into
    // E.164 so the launch-day SMS reaches international signups too.
    const e164 = `+${country.dial}${digits}`;
    setStatus("loading");
    setError(null);
    try {
      await join2on1Presale({
        name: name.trim() || undefined,
        phone: e164,
        source,
      });
      setStatus("done");
    } catch {
      setError("Something went wrong. Try again.");
      setStatus("idle");
    }
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-center justify-center p-6 backdrop-blur-md"
      style={{ background: "rgba(3,2,4,.8)" }}
      role="dialog"
      aria-modal="true"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-[460px]"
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
          className="fo-2o1-modal-in relative z-[1] overflow-hidden rounded-[26px] p-[clamp(26px,5vw,38px)] backdrop-blur-[28px]"
          style={{
            border: "1px solid rgba(255,255,255,.13)",
            background: "rgba(14,11,12,.95)",
            boxShadow: "0 50px 110px -34px rgba(0,0,0,.9)",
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

          {status === "done" ? (
            <Confirmation onDone={onClose} />
          ) : (
            <form onSubmit={onSubmit} className="text-center">
              <div className="flex items-center justify-center gap-2 text-[#ff8a4c]">
                <span className="text-sm">✦</span>
                <span className="text-[11.5px] font-bold uppercase tracking-[0.16em]">
                  Reserve your spot
                </span>
              </div>
              <h2
                className="mt-[11px] text-[clamp(24px,6vw,31px)] font-bold leading-[1.05] tracking-[-0.02em] text-[#f5f5f4]"
                style={{ fontFamily: DISPLAY_FONT }}
              >
                Join the 2:1 presale
              </h2>
              <p className="mt-[9px] text-sm leading-relaxed text-[#a1a1aa]">
                Drop your name and number. We&apos;ll text you the moment doors
                open, and you lock in the founding rate.
              </p>

              <div className="mt-[22px] grid gap-3">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  autoComplete="name"
                  className="h-[54px] w-full rounded-[14px] border border-white/[0.12] bg-white/[0.03] px-[18px] text-center text-[15px] text-[#f5f5f4] outline-none transition focus:border-primary focus:bg-white/[0.06]"
                />
                <div className="relative">
                  <select
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    aria-label="Country"
                    className="h-[54px] w-full appearance-none rounded-[14px] border border-white/[0.12] bg-white/[0.03] pl-[18px] pr-[40px] text-center text-[15px] text-[#f5f5f4] outline-none transition focus:border-primary focus:bg-white/[0.06]"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code} className="bg-[#0e0b0c] text-[#f5f5f4]">
                        {c.flag} {c.name} (+{c.dial})
                      </option>
                    ))}
                  </select>
                  <span
                    aria-hidden
                    className="pointer-events-none absolute right-[16px] top-1/2 -translate-y-1/2 text-[10px] text-[#a1a1aa]"
                  >
                    ▼
                  </span>
                </div>
                <div className="relative">
                  <span className="pointer-events-none absolute left-[18px] top-1/2 -translate-y-1/2 text-[15px] font-medium text-[#a1a1aa]">
                    +{country.dial}
                  </span>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    inputMode="tel"
                    autoComplete="tel-national"
                    placeholder="Phone number"
                    style={{ paddingLeft: `${30 + country.dial.length * 10}px` }}
                    className="h-[54px] w-full rounded-[14px] border border-white/[0.12] bg-white/[0.03] pr-[18px] text-[15px] text-[#f5f5f4] outline-none transition focus:border-primary focus:bg-white/[0.06]"
                  />
                </div>
              </div>

              {error ? (
                <p className="mt-[11px] text-[13px] text-red-400">{error}</p>
              ) : null}

              <button
                type="submit"
                disabled={status === "loading"}
                className="cta-lift group relative mt-[18px] flex h-[56px] w-full items-center justify-center gap-2.5 overflow-hidden rounded-full text-base font-bold text-[#0a0604] transition hover:-translate-y-0.5 disabled:opacity-70"
                style={{
                  background: "#ff5a14",
                  boxShadow: "0 16px 44px -12px rgba(255,90,20,.85)",
                }}
              >
                <span
                  aria-hidden
                  className="fo-presale-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-white/40"
                />
                <span className="relative z-[1]">
                  {status === "loading" ? "Reserving…" : "Reserve my spot"}
                </span>
              </button>

              <p className="mt-[13px] flex items-center justify-center gap-[7px] text-[12.5px] text-[#71717a]">
                🔒 $0 today · $100 upon commitment locks your spot.
              </p>
            </form>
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
        You&apos;re in
      </p>
      <h2
        className="mt-2.5 text-[clamp(26px,6vw,34px)] font-bold leading-[1.04] tracking-[-0.02em] text-[#f5f5f4]"
        style={{ fontFamily: DISPLAY_FONT }}
      >
        You&apos;re on the list.
      </h2>
      <p className="mx-auto mt-[13px] max-w-[340px] text-sm leading-relaxed text-[#a1a1aa]">
        We&apos;ll text you the second 2:1 Coaching opens. You&apos;re first in
        line for the founding rate.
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
