"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Calendar, Check, MapPin, X } from "lucide-react";

import { joinPresale } from "@/lib/coachingApi";
import {
  trackEmailPhoneCaptured,
  trackLandingPageOpened,
} from "@/lib/analytics";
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
  const [modalOpen, setModalOpen] = useState(false);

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
        setModalOpen(false);
      } catch (err) {
        setStatus("idle");
        setError(err instanceof Error ? err.message : "Could not save your spot.");
      }
    },
    [name, phone, country.dial, handle, coachId],
  );

  return (
    <main className="flex min-h-screen w-full flex-col bg-bg lg:flex-row">
      <CoachBrandPanel
        brandName={brandName}
        displayName={displayName}
        motto={motto}
        bio={bio}
        profilePhotoUrl={profilePhotoUrl}
        socialLinks={socialLinks}
        badgeLabel="Webinar"
      />

      <CoachRightPanel align="start">
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-1 pb-28 pt-4 lg:pb-10">
          {status === "done" ? (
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

              <form onSubmit={onSubmit} className="mt-8 hidden space-y-3 lg:block">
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

      {status !== "done" ? (
        <div
          className="fixed inset-x-0 bottom-0 z-40 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden"
          style={{
            background:
              "linear-gradient(180deg, rgba(255,255,255,0) 0%, rgba(255,255,255,.03) 55%, rgba(255,255,255,.05) 100%)",
            backdropFilter: "blur(32px) saturate(190%)",
            WebkitBackdropFilter: "blur(32px) saturate(190%)",
            borderTop: "1px solid rgba(255,255,255,.12)",
          }}
        >
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#ff5a14] text-[16px] font-bold text-white shadow-[0_16px_44px_-14px_rgba(255,90,20,.9)]"
          >
            {buttonLabel}
            <ArrowRight size={18} />
          </button>
        </div>
      ) : null}

      {modalOpen && status !== "done" ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-6"
          onClick={() => setModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={buttonLabel}
        >
          <div
            className="relative w-full max-w-md rounded-t-3xl border border-border-soft bg-surface p-6 shadow-2xl sm:rounded-3xl sm:p-7"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              aria-label="Close"
              className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full text-text-muted transition hover:bg-white/10 hover:text-text-primary"
            >
              <X size={18} />
            </button>
            <h2
              className="pr-10 text-[24px] font-bold tracking-[-0.02em] text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {buttonLabel}
            </h2>
            <p className="mt-2 text-[14px] text-text-secondary">
              Drop your number — {firstName} will send the webinar details.
            </p>
            <form onSubmit={onSubmit} className="mt-5 space-y-3">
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
          </div>
        </div>
      ) : null}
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
