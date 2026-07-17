"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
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
} from "@/lib/siteUrls";
import {
  CoachBrandPanel,
  CoachRightPanel,
  type SocialLinks,
} from "../coachBrand";
import {
  CountryPicker,
  countryByCode,
  isValidE164,
  toE164,
} from "@/components/coaching/phoneInput";

/** Shown after RSVP — redeem in app under Manage Pro / creator code. */
const WEBINAR_PRO_TRIAL_CODE = (
  process.env.NEXT_PUBLIC_WEBINAR_PRO_TRIAL_CODE || "WEBINAR"
).trim().toUpperCase();

export type WebinarLandingProps = {
  handle: string;
  coachId?: string | null;
  brandName: string;
  displayName?: string;
  motto?: string;
  bio?: string;
  profilePhotoUrl?: string | null;
  socialLinks?: SocialLinks;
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
  return t.toLocaleString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function WebinarLanding({
  handle,
  coachId,
  brandName,
  displayName,
  motto,
  bio,
  profilePhotoUrl,
  socialLinks,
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

  const whenLabel = formatWebinarWhen(startsAt);
  const buttonLabel = (ctaLabel || "").trim() || "Save my spot";
  const firstName = (displayName || brandName).split(/\s+/)[0] || brandName;
  const country = countryByCode(countryCode);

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
      setStatus("loading");
      try {
        await joinPresale({
          handle,
          name: cleanedName,
          phone: e164,
          source: "webinar",
        });
        trackEmailPhoneCaptured({
          handle,
          coach_id: coachId ?? undefined,
          source: "webinar",
          page: "creator_webinar",
          channel: "phone",
        });
        setStatus("done");
      } catch (err) {
        setStatus("idle");
        setError(err instanceof Error ? err.message : "Could not save your spot.");
      }
    },
    [name, phone, country.dial, handle, coachId],
  );

  return (
    <main className="flex min-h-[100dvh] w-full flex-col bg-bg lg:min-h-screen lg:flex-row">
      <div className="hidden lg:contents">
        <CoachBrandPanel
          brandName={brandName}
          displayName={displayName}
          motto={motto}
          bio={bio}
          profilePhotoUrl={profilePhotoUrl}
          socialLinks={socialLinks}
          badgeLabel="Webinar"
        />
      </div>

      <CoachRightPanel align="center">
        <div className="mx-auto flex w-full max-w-md flex-col px-1">
          {status === "done" ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-primary/25 bg-primary/8 p-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/20 text-primary">
                  <Check size={20} strokeWidth={3} />
                </div>
                <h2
                  className="mt-4 text-[28px] font-bold leading-[1.1] tracking-[-0.02em] text-text-primary"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  You&apos;re in
                </h2>
                <p className="mt-2 text-[14px] leading-relaxed text-text-secondary">
                  {firstName} will text you with the webinar details
                  {whenLabel ? ` before ${whenLabel}` : ""}.
                </p>
              </div>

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
                  Download the FitFo app, then redeem this code for a free month
                  of FitFo Pro.
                </p>
                <div className="mt-4 flex items-center gap-2">
                  <p className="min-w-0 flex-1 select-all rounded-xl border border-primary/25 bg-primary/10 px-3.5 py-3 font-mono text-[22px] font-bold tracking-[0.18em] text-text-primary">
                    {WEBINAR_PRO_TRIAL_CODE}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(WEBINAR_PRO_TRIAL_CODE)
                        .then(() => {
                          setCodeCopied(true);
                          window.setTimeout(() => setCodeCopied(false), 1600);
                        })
                        .catch(() => {
                          window.prompt("Copy this code:", WEBINAR_PRO_TRIAL_CODE);
                        });
                    }}
                    className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-xl border border-border-soft bg-surface-muted px-3.5 text-[13px] font-bold text-text-primary"
                  >
                    <Copy size={15} />
                    {codeCopied ? "Copied" : "Copy"}
                  </button>
                </div>
                <p className="mt-3 text-[12px] text-text-muted">
                  In the app: Profile → Manage Pro → Redeem code.
                </p>
              </div>

              <a
                href={OPEN_APP_WEB_PATH}
                onClick={() => trackIosClicked({ page: "creator_webinar", handle })}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#ff5a14] px-4 py-3.5 text-[16px] font-bold text-white shadow-[0_16px_44px_-14px_rgba(255,90,20,.9)] transition hover:brightness-110"
              >
                Download the app
                <ArrowRight size={18} />
              </a>
              <div className="flex gap-2">
                <a
                  href={APP_STORE_URL}
                  onClick={() => trackIosClicked({ page: "creator_webinar", handle })}
                  className="flex flex-1 items-center justify-center rounded-xl border border-border-soft bg-surface-muted px-3 py-2.5 text-[13px] font-semibold text-text-secondary transition hover:text-text-primary"
                >
                  App Store
                </a>
                <a
                  href={PLAY_STORE_URL}
                  className="flex flex-1 items-center justify-center rounded-xl border border-border-soft bg-surface-muted px-3 py-2.5 text-[13px] font-semibold text-text-secondary transition hover:text-text-primary"
                >
                  Google Play
                </a>
              </div>
            </div>
          ) : (
            <>
              <p className="text-[12px] font-bold uppercase tracking-[0.18em] text-primary">
                Free webinar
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
                  <div className="flex items-start gap-3 text-[14px] text-text-secondary">
                    <Calendar size={18} className="mt-0.5 shrink-0 text-primary" />
                    <span>{whenLabel}</span>
                  </div>
                ) : null}
                {location ? (
                  <div className="flex items-start gap-3 text-[14px] text-text-secondary">
                    <MapPin size={18} className="mt-0.5 shrink-0 text-primary" />
                    <span>{location}</span>
                  </div>
                ) : null}
              </div>

              <form onSubmit={onSubmit} className="mt-8 space-y-3">
                <SignupFields
                  name={name}
                  phone={phone}
                  countryCode={countryCode}
                  status={status}
                  error={error}
                  buttonLabel={buttonLabel}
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

function SignupFields({
  name,
  phone,
  countryCode,
  status,
  error,
  buttonLabel,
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
        {status === "loading" ? "Saving…" : buttonLabel}
        {status !== "loading" ? <ArrowRight size={16} /> : null}
      </button>
      <p className="text-center text-[12px] text-text-muted">
        Free to join. No payment now.
      </p>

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
