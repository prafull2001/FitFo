"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { ArrowRight, Calendar, Check, Copy, MapPin } from "lucide-react";

import { joinPresale } from "@/lib/coachingApi";
import {
  trackEmailPhoneCaptured,
  trackLandingPageOpened,
  trackIosClicked,
} from "@/lib/analytics";
import {
  APP_STORE_URL,
  OPEN_APP_WEB_PATH,
  PLAY_STORE_URL,
  SITE_FULL_LOGO_SRC,
} from "@/lib/siteUrls";
import {
  CoachBrandPanel,
  CoachRightPanel,
  type SocialLinks,
} from "../coachBrand";
import {
  communityNameFor,
  type CoachingDuo,
} from "../coachingDuos";
import {
  CountryPicker,
  countryByCode,
  isValidE164,
  toE164,
} from "@/components/coaching/phoneInput";

/**
 * Explicit Pro-trial redeem code overrides, keyed by storefront handle
 * (lowercased). Only needed when a creator's real redeemable code differs from
 * their handle. By default the code is derived from the handle (see
 * resolveLiveProTrialCode), so brand-new creators get their own code with no
 * edit here — add an entry ONLY to override that default.
 */
const PRO_TRIAL_CODE_OVERRIDES: Record<string, string> = {
  // Example override (handle already matches, kept for clarity):
  // jesse: "JESSE",
};

/**
 * Default code convention: the handle, uppercased and stripped to A–Z/0–9.
 * Matches every current creator (jesse → JESSE, gabeoreki → GABEOREKI), so a
 * new creator's live page shows their own code automatically.
 */
function deriveProTrialCodeFromHandle(handle: string): string {
  return handle.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

/** Shown after RSVP — redeem in app under Manage Pro / creator code. */
function resolveLiveProTrialCode(handle: string): string {
  const key = handle.trim().toLowerCase();
  const override = PRO_TRIAL_CODE_OVERRIDES[key];
  if (override) return override;
  const derived = deriveProTrialCodeFromHandle(key);
  if (derived) return derived;
  // Last resort only if the handle is somehow empty/unusable.
  const fromEnv = (
    process.env.NEXT_PUBLIC_LIVE_PRO_TRIAL_CODE ||
    process.env.NEXT_PUBLIC_WEBINAR_PRO_TRIAL_CODE ||
    ""
  )
    .trim()
    .toUpperCase();
  if (fromEnv && fromEnv !== "WEBINAR") return fromEnv;
  return "JESSE";
}

export type WebinarLandingProps = {
  handle: string;
  coachId?: string | null;
  brandName: string;
  displayName?: string;
  motto?: string;
  bio?: string;
  specialties?: string[];
  certification?: string;
  profilePhotoUrl?: string | null;
  socialLinks?: SocialLinks;
  coachingDuo?: CoachingDuo | null;
  title: string;
  description?: string | null;
  startsAt?: string | null;
  location?: string | null;
  ctaLabel?: string | null;
};

function formatWebinarWhen(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  // US Eastern wall clock — matches announce / push copy (EST label).
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(t);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  const weekday = get("weekday");
  const month = get("month");
  const day = get("day");
  const hour = get("hour");
  const minute = get("minute");
  const dayPeriod = get("dayPeriod");
  if (!weekday || !month || !day || !hour) return null;
  const clock =
    minute === "00" || minute === "0"
      ? `${hour}${dayPeriod}`
      : `${hour}:${minute}${dayPeriod}`;
  return `${weekday}, ${month} ${day} · ${clock} EST`;
}

/** True once the scheduled live start time has elapsed. */
function isWebinarDatePassed(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return false;
  return t.getTime() < Date.now();
}

/** Venue for public live RSVP — defaults to in-app when the coach left location blank. */
function resolveLiveVenue(location: string | null | undefined): string {
  const trimmed = (location || "").trim();
  return trimmed || "In the FitFo app";
}

/** UTC stamp for calendar links / ICS: 20260721T193000Z. */
function toCalendarStamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/** Escape free text for an ICS field (RFC 5545). */
function escapeIcsText(v: string): string {
  return v
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

// No end time is captured, so assume a one-hour live.
const LIVE_DEFAULT_DURATION_MS = 60 * 60 * 1000;

/**
 * "Add to calendar" targets for the confirmed live time. Returns null when
 * there's no concrete upcoming time (waitlist / unset / already passed) so the
 * confirmation degrades cleanly instead of linking to a bogus event.
 */
function buildCalendarLinks(opts: {
  startsAt: string | null | undefined;
  title: string;
  details: string;
  location: string;
  uidSeed: string;
}): { appleHref: string; googleHref: string } | null {
  const { startsAt, title, details, location, uidSeed } = opts;
  if (!startsAt) return null;
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime()) || start.getTime() < Date.now()) return null;
  const end = new Date(start.getTime() + LIVE_DEFAULT_DURATION_MS);
  const startStamp = toCalendarStamp(start);
  const endStamp = toCalendarStamp(end);

  const google = new URL("https://calendar.google.com/calendar/render");
  google.searchParams.set("action", "TEMPLATE");
  google.searchParams.set("text", title);
  google.searchParams.set("dates", `${startStamp}/${endStamp}`);
  if (details) google.searchParams.set("details", details);
  if (location) google.searchParams.set("location", location);

  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//FitFo//Live//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${startStamp}-${uidSeed || "live"}@fitfo.app`,
    `DTSTAMP:${toCalendarStamp(new Date())}`,
    `DTSTART:${startStamp}`,
    `DTEND:${endStamp}`,
    `SUMMARY:${escapeIcsText(title)}`,
    details ? `DESCRIPTION:${escapeIcsText(details)}` : null,
    location ? `LOCATION:${escapeIcsText(location)}` : null,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");

  return {
    appleHref: `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`,
    googleHref: google.toString(),
  };
}

export function WebinarLanding({
  handle,
  coachId,
  brandName,
  displayName,
  motto,
  bio,
  specialties = [],
  certification,
  profilePhotoUrl,
  socialLinks,
  coachingDuo = null,
  title,
  description,
  startsAt,
  location,
  ctaLabel,
}: WebinarLandingProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [countryCode, setCountryCode] = useState("US");
  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const submittingRef = useRef(false);

  const datePassed = isWebinarDatePassed(startsAt);
  // Hide the date once the live has passed — page becomes a waitlist signup.
  const whenLabel = datePassed ? null : formatWebinarWhen(startsAt);
  const venueLabel = resolveLiveVenue(location);
  const buttonLabel = datePassed
    ? "Join waitlist"
    : (ctaLabel || "").trim() || "Save my spot";
  const firstName = (displayName || brandName).split(/\s+/)[0] || brandName;
  const proTrialCode = resolveLiveProTrialCode(handle);
  const country = countryByCode(countryCode);
  const isDuo = Boolean(coachingDuo && coachingDuo.coaches.length >= 1);
  const duoLayout = coachingDuo?.layout ?? "equal";
  const duoPhotos = isDuo
    ? coachingDuo!.coaches.map((c) => ({ name: c.name, photoUrl: c.photoUrl }))
    : undefined;
  const communityName =
    isDuo && duoLayout === "equal" ? communityNameFor(coachingDuo!) : null;
  const heroName = communityName ?? brandName;

  // Null when there's no concrete upcoming time — waitlist / unset / passed.
  const calendar = buildCalendarLinks({
    startsAt,
    title,
    details:
      (description || "").trim() ||
      `Join ${firstName}'s live call in the FitFo app.`,
    location: venueLabel,
    uidSeed: handle,
  });

  useEffect(() => {
    trackLandingPageOpened("creator_webinar", {
      handle,
      coach_id: coachId ?? undefined,
      source: "webinar",
    });
  }, [handle, coachId]);

  const onSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (submittingRef.current || status === "loading" || status === "done") return;
      setError(null);
      const cleanedName = name.trim();
      if (!cleanedName) {
        setError("Add your name so we know who you are.");
        return;
      }
      const e164 = toE164(phone, country.dial);
      if (!isValidE164(e164)) {
        setError("Enter a valid mobile number.");
        return;
      }
      submittingRef.current = true;
      setStatus("loading");
      try {
        const res = await joinPresale({
          handle,
          name: cleanedName,
          phone: e164,
          // Distinct from storefront card-reserve / waitlist ("card down").
          source: "webinar",
        });
        // Only fire capture analytics on a brand-new lead (resubmits are no-ops).
        if (res.is_new !== false) {
          trackEmailPhoneCaptured({
            handle,
            coach_id: coachId ?? undefined,
            source: "webinar",
            page: "creator_webinar",
            channel: "phone",
          });
        }
        setStatus("done");
      } catch (err) {
        submittingRef.current = false;
        setStatus("idle");
        setError(
          err instanceof Error
            ? err.message
            : datePassed
              ? "Could not join the waitlist."
              : "Could not save your spot.",
        );
      }
    },
    [name, phone, country.dial, handle, coachId, status, datePassed],
  );

  return (
    <main className="flex min-h-[100dvh] w-full flex-col bg-bg lg:min-h-screen lg:flex-row">
      <div className="hidden lg:contents">
        <CoachBrandPanel
          brandName={heroName}
          displayName={communityName ? undefined : displayName}
          motto={motto}
          bio={bio}
          specialties={specialties}
          certification={certification}
          profilePhotoUrl={profilePhotoUrl}
          socialLinks={socialLinks}
          duoPhotos={duoPhotos}
          duoLayout={duoLayout}
          badgeLabel="Live"
        />
      </div>

      <CoachRightPanel align="center">
        <div className="mx-auto flex w-full max-w-md flex-col px-1">
          {status === "done" ? (
            <div className="space-y-4">
              <div className="flex flex-col items-center text-center">
                <Image
                  src={SITE_FULL_LOGO_SRC}
                  alt="FitFo"
                  width={168}
                  height={48}
                  className="h-11 w-auto"
                  priority
                />
              </div>

              <div className="rounded-2xl border border-primary/25 bg-primary/8 p-6 text-center">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-primary/20 text-primary">
                  <Check size={20} strokeWidth={3} />
                </div>
                <h2
                  className="mt-4 text-[28px] font-bold leading-[1.1] tracking-[-0.02em] text-text-primary"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  You&apos;re in
                </h2>
                {whenLabel ? (
                  <div className="mt-3 space-y-1.5">
                    <p className="text-[15px] font-semibold leading-snug text-text-primary">
                      {whenLabel}
                    </p>
                    <p className="text-[14px] leading-relaxed text-text-secondary">
                      Join {firstName}&apos;s live call in the FitFo app.
                    </p>
                  </div>
                ) : datePassed ? (
                  <p className="mt-2 text-[14px] leading-relaxed text-text-secondary">
                    You&apos;re on the waitlist. We&apos;ll text you when{" "}
                    {firstName}&apos;s next live is set.
                  </p>
                ) : (
                  <p className="mt-2 text-[14px] leading-relaxed text-text-secondary">
                    Join {firstName}&apos;s live call in the FitFo app. The
                    exact time will show in the app when it&apos;s set.
                  </p>
                )}
              </div>

              {calendar ? (
                <div className="flex gap-2">
                  <a
                    href={calendar.appleHref}
                    download="fitfo-live.ics"
                    className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-3 text-[13px] font-semibold text-text-primary transition hover:border-primary/35"
                  >
                    <span className="inline-flex h-4 w-3.25 shrink-0 items-center justify-center text-text-primary">
                      <AppleLogo className="h-full w-full" />
                    </span>
                    Apple Calendar
                  </a>
                  <a
                    href={calendar.googleHref}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-3 text-[13px] font-semibold text-text-primary transition hover:border-primary/35"
                  >
                    <Calendar size={15} className="shrink-0 text-primary" />
                    Google Calendar
                  </a>
                </div>
              ) : null}

              <div className="rounded-2xl border border-primary/30 bg-black/40 p-5">
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
                  FitFo Pro
                </p>
                <h3
                  className="mt-1.5 text-[20px] font-bold tracking-tight text-text-primary"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  One month free
                </h3>
                <p className="mt-2 text-[13.5px] leading-relaxed text-text-secondary">
                  Download FitFo now, then redeem this code for a free month of
                  FitFo Pro.
                </p>
                <div className="mt-4 flex items-center gap-2">
                  <p className="min-w-0 flex-1 select-all rounded-xl border border-primary/25 bg-primary/10 px-3.5 py-3 font-mono text-[22px] font-bold tracking-[0.18em] text-text-primary">
                    {proTrialCode}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(proTrialCode)
                        .then(() => {
                          setCodeCopied(true);
                          window.setTimeout(() => setCodeCopied(false), 1600);
                        })
                        .catch(() => {
                          window.prompt("Copy this code:", proTrialCode);
                        });
                    }}
                    className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl border border-border-soft bg-surface-muted px-3.5 text-[13px] font-bold text-text-primary"
                  >
                    <Copy size={15} />
                    {codeCopied ? "Copied" : "Copy"}
                  </button>
                </div>
                <p className="mt-3 text-[12px] text-text-muted">
                  In FitFo: Profile → Manage Pro → Redeem code.
                </p>
              </div>

              <div className="space-y-2 text-center">
                <p className="text-[15px] font-bold text-text-primary">
                  Download FitFo to redeem your free month
                </p>
                <p className="text-[13px] leading-relaxed text-text-secondary">
                  Get the FitFo app on your phone, open it, and redeem the code
                  above.
                </p>
              </div>

              <a
                href={OPEN_APP_WEB_PATH}
                onClick={() => trackIosClicked({ page: "creator_webinar", handle })}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#ff5a14] px-4 py-3.5 text-[16px] font-bold text-white shadow-[0_16px_44px_-14px_rgba(255,90,20,.9)] transition hover:brightness-110"
              >
                Download FitFo
                <ArrowRight size={18} />
              </a>
              <div className="flex gap-2">
                <a
                  href={APP_STORE_URL}
                  onClick={() => trackIosClicked({ page: "creator_webinar", handle })}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-3 text-[13px] font-semibold text-text-primary transition hover:border-primary/35"
                >
                  <span className="inline-flex h-5 w-[15px] shrink-0 items-center justify-center text-text-primary">
                    <AppleLogo className="h-full w-full" />
                  </span>
                  App Store
                </a>
                <a
                  href={PLAY_STORE_URL}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-3 text-[13px] font-semibold text-text-primary transition hover:border-primary/35"
                >
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-text-primary">
                    <GooglePlayLogo className="h-full w-full" />
                  </span>
                  Google Play
                </a>
              </div>
            </div>
          ) : (
            <>
              <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-primary">
                Live coaching
              </p>
              <h1
                className="mt-2 text-[32px] font-bold leading-[1.05] tracking-[-0.02em] text-text-primary sm:text-[36px]"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {title}
              </h1>
              {description ? (
                <p className="mt-4 text-[15px] leading-relaxed text-text-secondary">
                  {description}
                </p>
              ) : null}

              <div className="mt-6 space-y-3">
                {whenLabel ? (
                  <div className="flex items-start gap-3 rounded-xl border border-primary/25 bg-primary/8 px-3.5 py-3 text-[15px] font-semibold text-text-primary">
                    <Calendar size={18} className="mt-0.5 shrink-0 text-primary" />
                    <span>{whenLabel}</span>
                  </div>
                ) : null}
                <div className="flex items-start gap-3 text-[14px] text-text-secondary">
                  <MapPin size={18} className="mt-0.5 shrink-0 text-primary" />
                  <span>{venueLabel}</span>
                </div>
              </div>

              <form onSubmit={onSubmit} className="mt-8 space-y-3">
                <SignupFields
                  name={name}
                  phone={phone}
                  countryCode={countryCode}
                  status={status}
                  error={error}
                  buttonLabel={buttonLabel}
                  loadingLabel={datePassed ? "Joining…" : "Saving…"}
                  footerNote={
                    datePassed
                      ? "Free to join. We'll text you about the next live."
                      : "Free to join. Live call is in the FitFo app."
                  }
                  onName={setName}
                  onPhone={setPhone}
                  onCountry={setCountryCode}
                />
              </form>
            </>
          )}
        </div>
      </CoachRightPanel>
    </main>
  );
}

function AppleLogo({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 15 18"
      className={`block shrink-0 overflow-visible ${className ?? ""}`}
      fill="currentColor"
    >
      <path d="M12.5 9.5c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.9C2.6 4 1 5 .2 6.5c-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.7 2.5 3 2.4 1.2 0 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8-.1 0-2.5-1-2.6-4zM10.1 2.3c.7-.8 1.1-1.9 1-3-1 0-2.1.6-2.8 1.5-.6.7-1.2 1.9-1 2.9 1.1.1 2.1-.6 2.8-1.4z" />
    </svg>
  );
}

function GooglePlayLogo({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className={`block shrink-0 overflow-visible ${className ?? ""}`}
      fill="currentColor"
    >
      <path d="M3.609 1.814L13.792 12 3.609 22.186a1.204 1.204 0 0 1-.209-.124 1.163 1.163 0 0 1-.4-.936V2.874a1.163 1.163 0 0 1 .609-1.06zM16.066 12.707l2.974 1.717-11.434 6.623 8.46-8.34zm3.237-3.824l-2.974-1.717-3.303 3.258 3.303 3.258 2.974-1.717c.548-.317.548-1.11 0-1.427zM16.066 11.293L7.606 2.953l11.434 6.623-2.974 1.717z" />
    </svg>
  );
}

function SignupFields({
  name,
  phone,
  countryCode,
  status,
  error,
  buttonLabel,
  loadingLabel = "Saving…",
  footerNote = "Free to join. Live call is in the FitFo app.",
  onName,
  onPhone,
  onCountry,
}: {
  name: string;
  phone: string;
  countryCode: string;
  status: "idle" | "loading" | "done";
  error: string | null;
  buttonLabel: string;
  loadingLabel?: string;
  footerNote?: string;
  onName: (v: string) => void;
  onPhone: (v: string) => void;
  onCountry: (v: string) => void;
}) {
  const [countryOpen, setCountryOpen] = useState(false);
  const country = countryByCode(countryCode);

  return (
    <>
      <label className="block">
        <span className="text-[12px] font-medium text-text-secondary">Name</span>
        <input
          value={name}
          onChange={(e) => onName(e.target.value)}
          autoComplete="name"
          placeholder="Your name"
          className="mt-1.5 w-full rounded-xl border border-border-soft bg-surface-muted px-3.5 py-3 text-[15px] text-text-primary outline-none transition focus:border-primary"
        />
      </label>

      <label className="block">
        <span className="text-[12px] font-medium text-text-secondary">Mobile</span>
        <div className="relative mt-1.5 flex gap-2">
          <button
            type="button"
            onClick={() => setCountryOpen((v) => !v)}
            className="flex shrink-0 items-center gap-1.5 rounded-xl border border-border-soft bg-surface-muted px-3 py-3 text-[14px] text-text-primary"
          >
            <span>{country.flag}</span>
            <span className="text-text-muted">{country.dial}</span>
          </button>
          <input
            value={phone}
            onChange={(e) => onPhone(e.target.value)}
            inputMode="tel"
            autoComplete="tel"
            placeholder="Phone number"
            className="min-w-0 flex-1 rounded-xl border border-border-soft bg-surface-muted px-3.5 py-3 text-[15px] text-text-primary outline-none transition focus:border-primary"
          />
        </div>
      </label>

      {error ? <p className="text-[13px] text-red-400">{error}</p> : null}

      <button
        type="submit"
        disabled={status === "loading"}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#ff5a14] text-[15px] font-bold text-white transition hover:-translate-y-0.5 disabled:opacity-60"
      >
        {status === "loading" ? loadingLabel : buttonLabel}
        {status !== "loading" ? <ArrowRight size={16} /> : null}
      </button>
      <p className="text-center text-[12px] text-text-muted">{footerNote}</p>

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
    </>
  );
}
