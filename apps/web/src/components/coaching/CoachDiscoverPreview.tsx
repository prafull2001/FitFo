"use client";

import { ArrowLeft, Check, Play } from "lucide-react";

import {
  buildCoachDisplayProfile,
  splitMottoPromise,
  type CoachDisplayInput,
  type CoachDisplayProfile,
} from "@fitfo/coach-profile";

/** Dark-mode tokens from apps/mobile/src/theme.ts — keep in sync with CreatorWorkoutLibraryScreen. */
const MOBILE = {
  background: "#080808",
  surface: "#151515",
  surfaceMuted: "#1E1E1E",
  borderSoft: "#2D2824",
  textPrimary: "#FFF8F5",
  textSecondary: "#C4B8B2",
  textMuted: "#8A8078",
  primary: "#FF6F22",
  success: "#4ADE80",
} as const;

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

function TikTokIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="h-[18px] w-[18px] fill-current">
      <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 0 0-.79-.05A6.34 6.34 0 0 0 3 15.38 6.34 6.34 0 0 0 9.34 22a6.34 6.34 0 0 0 6.34-6.34V8.75a8.18 8.18 0 0 0 4.91 1.6V7.1a4.85 4.85 0 0 1-1.06-.41z" />
    </svg>
  );
}

function InstagramIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="h-[18px] w-[18px] fill-none stroke-current stroke-[1.8]">
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
      <circle cx="12" cy="12" r="4.2" />
      <circle cx="17.2" cy="6.8" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

type CoachDiscoverPreviewProps = {
  input: CoachDisplayInput;
  /** When true, empty fields show muted placeholders (onboarding live preview). */
  isDraft?: boolean;
  /** Optional header above the phone frame. */
  headerLabel?: string;
  headerUrl?: string;
  framed?: boolean;
  /** Render only the card body — no header label, caption, or frame. */
  chromeless?: boolean;
};

function DiscoverProfileBody({
  display,
  input,
  isDraft,
}: {
  display: CoachDisplayProfile;
  input: CoachDisplayInput;
  isDraft: boolean;
}) {
  const heroName = display.displayName;
  const hasPromise = Boolean(input.publicProfile.one_line_promise?.trim());
  const hasAbout = Boolean(
    input.publicProfile.ideal_client?.trim() || input.publicProfile.bio?.trim(),
  );
  const promiseText = isDraft && !hasPromise
    ? "Your one-line promise will appear here as you type it."
    : display.heroPromise;
  const aboutText = isDraft && !hasAbout ? display.aboutPlaceholder : display.aboutText;

  return (
    <>
      <div className="relative h-[360px] overflow-hidden rounded-b-[28px] bg-[#1E1E1E]">
        {display.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={display.photoUrl} alt="" className="absolute inset-0 h-full w-full object-cover" referrerPolicy="no-referrer" />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-[#1E1E1E]">
            <span className="text-5xl font-black text-white/10">{initialsFrom(heroName)}</span>
          </div>
        )}

        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0) 28%), linear-gradient(180deg, rgba(0,0,0,0) 18%, rgba(0,0,0,0.45) 58%, rgba(0,0,0,0.85) 100%)",
          }}
        />
        <div
          className="pointer-events-none absolute inset-0 opacity-35"
          style={{
            background: `linear-gradient(180deg, transparent 40%, ${MOBILE.primary}55 100%)`,
          }}
        />

        <div
          className="absolute left-4 top-3 flex h-10 w-10 items-center justify-center rounded-full"
          style={{ backgroundColor: "rgba(0,0,0,0.32)" }}
          aria-hidden
        >
          <ArrowLeft size={20} className="text-white" strokeWidth={2.2} />
        </div>

        <div className="absolute inset-x-0 bottom-0 px-5 pb-[22px]">
          <div className="flex items-center gap-[7px]">
            <span
              className="flex h-[18px] w-[18px] items-center justify-center rounded-full"
              style={{ backgroundColor: MOBILE.primary }}
            >
              <Check size={11} className="text-white" strokeWidth={3} />
            </span>
            <span className="text-xs font-extrabold capitalize tracking-[0.6px] text-white">
              {display.specialtyLabel} coach
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <p
              className="truncate text-[46px] font-black leading-[48px] tracking-[-1.6px] text-white"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {heroName}
            </p>
            <span
              className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: MOBILE.primary }}
              aria-label="Verified"
            >
              <Check size={17} className="text-white" strokeWidth={3.2} />
            </span>
          </div>
          {(() => {
            const motto = isDraft && !hasPromise ? null : splitMottoPromise(promiseText);
            if (motto) {
              return (
                <p
                  className="mt-2 line-clamp-3 text-[22px] font-black leading-tight tracking-[-0.4px] text-white"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {motto.prefix}
                  <span style={{ color: MOBILE.primary }}>{motto.word}</span>
                  {motto.suffix}
                </p>
              );
            }
            return (
              <p
                className={`mt-2 line-clamp-3 text-[15px] leading-5 ${
                  isDraft && promiseText.includes("will appear here") ? "text-white/45" : "text-white/85"
                }`}
              >
                {promiseText}
              </p>
            );
          })()}
        </div>
      </div>

      <div className="px-5 pb-8 pt-[18px]">
        <button
          type="button"
          disabled
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full text-[16px] font-extrabold text-white"
          style={{ backgroundColor: MOBILE.primary }}
        >
          <Play size={18} className="fill-white text-white" />
          {display.primaryCta}
        </button>

        <div className="mt-3 flex items-center gap-3">
          {display.social.tiktok ? (
            <button
              type="button"
              disabled
              className="flex h-11 w-11 items-center justify-center rounded-full"
              style={{
                backgroundColor: MOBILE.surface,
                border: `1px solid ${MOBILE.borderSoft}`,
                color: MOBILE.textPrimary,
              }}
              aria-label="TikTok"
            >
              <TikTokIcon />
            </button>
          ) : null}

          {display.social.instagram ? (
            <button
              type="button"
              disabled
              className="flex h-11 w-11 items-center justify-center rounded-full"
              style={{
                backgroundColor: MOBILE.surface,
                border: `1px solid ${MOBILE.borderSoft}`,
                color: MOBILE.textPrimary,
              }}
              aria-label="Instagram"
            >
              <InstagramIcon />
            </button>
          ) : null}
        </div>

        <div className="mt-6">
          <p
            className="text-[11px] font-extrabold uppercase tracking-[1.4px]"
            style={{ color: MOBILE.textMuted }}
          >
            About
          </p>
          {display.aboutTraits.length > 0 ? (
            <div className="mt-2.5">
              <p className="text-[13px]" style={{ color: MOBILE.textMuted }}>
                Perfect if you&apos;re…
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {display.aboutTraits.map((trait) => (
                  <span
                    key={trait}
                    className="rounded-full border px-3 py-1.5 text-[13px] font-bold"
                    style={{
                      backgroundColor: `${MOBILE.primary}1A`,
                      borderColor: `${MOBILE.primary}55`,
                      color: MOBILE.primary,
                    }}
                  >
                    {trait}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <p
              className={`mt-2 text-[15px] leading-[22px] ${
                isDraft && aboutText === display.aboutPlaceholder ? "text-white/35" : ""
              }`}
              style={{ color: isDraft && aboutText === display.aboutPlaceholder ? undefined : MOBILE.textSecondary }}
            >
              {aboutText}
            </p>
          )}
        </div>

        {display.bestFor.length > 0 ? (
          <div className="mt-6">
            <p
              className="text-[11px] font-extrabold uppercase tracking-[1.4px]"
              style={{ color: MOBILE.textMuted }}
            >
              Best for
            </p>
            <div className="mt-2 flex flex-col gap-2">
              {display.bestFor.map((item) => (
                <div key={item} className="flex items-start gap-2">
                  <Check size={14} className="mt-0.5 shrink-0" style={{ color: MOBILE.success }} strokeWidth={3} />
                  <span className="text-[14px] leading-5" style={{ color: MOBILE.textSecondary }}>
                    {item}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {display.showNotBestFor && display.notBestFor.length > 0 ? (
          <div className="mt-5">
            <p
              className="text-[11px] font-extrabold uppercase tracking-[1.4px]"
              style={{ color: MOBILE.textMuted }}
            >
              Not best for
            </p>
            <div className="mt-2 flex flex-col gap-2">
              {display.notBestFor.map((item) => (
                <div key={item} className="flex items-start gap-2">
                  <span className="mt-0.5 text-[14px] text-white/35">×</span>
                  <span className="text-[14px] leading-5 text-white/45">{item}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {display.trustStats.length > 0 ? (
          <div
            className="mt-6 overflow-hidden rounded-[14px]"
            style={{ backgroundColor: MOBILE.surfaceMuted }}
          >
            <table className="w-full border-collapse">
              <tbody>
                {display.trustStats.map((row, index) => (
                  <tr
                    key={row.label}
                    style={{
                      borderTop: index > 0 ? `1px solid ${MOBILE.borderSoft}` : undefined,
                    }}
                  >
                    <td
                      className="px-4 py-3 text-[13px] leading-snug"
                      style={{ color: MOBILE.textSecondary }}
                    >
                      {row.label}
                    </td>
                    <td
                      className="px-4 py-3 text-right text-[13px] font-extrabold leading-snug"
                      style={{ color: MOBILE.primary }}
                    >
                      {row.value}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {display.trustSignals.length > 0 ? (
          <div className="mt-4 flex flex-col gap-2">
            {display.trustSignals.map((signal) => (
              <div key={signal} className="flex items-start gap-2">
                <Check size={14} className="mt-0.5 shrink-0" style={{ color: MOBILE.primary }} strokeWidth={3} />
                <span className="text-[14px] leading-5" style={{ color: MOBILE.textSecondary }}>
                  {signal}
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {display.clientRequirements ? (
          <div
            className="mt-5 rounded-[16px] border p-4"
            style={{
              backgroundColor: MOBILE.surface,
              borderColor: MOBILE.borderSoft,
            }}
          >
            <p
              className="text-[11px] font-extrabold uppercase tracking-[1.1px]"
              style={{ color: MOBILE.textMuted }}
            >
              Requirements
            </p>
            <p className="mt-1.5 text-[14px] leading-5" style={{ color: MOBILE.textSecondary }}>
              {display.clientRequirements}
            </p>
          </div>
        ) : null}

        {display.testimonials.length > 0 ? (
          <div className="mt-5 flex flex-col gap-2">
            {display.testimonials.map((item) => (
              <div
                key={`${item.author}-${item.quote.slice(0, 16)}`}
                className="rounded-[14px] p-3.5"
                style={{ backgroundColor: MOBILE.surfaceMuted }}
              >
                <p className="text-[14px] leading-5" style={{ color: MOBILE.textPrimary }}>
                  &ldquo;{item.quote}&rdquo;
                </p>
                <p className="mt-1 text-[12px] font-bold" style={{ color: MOBILE.textMuted }}>
                  — {item.author}
                </p>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </>
  );
}

/**
 * Discover-style coach profile preview — mirrors CreatorWorkoutLibraryScreen so
 * onboarding live preview matches what clients see in the app.
 */
export function CoachDiscoverPreview({
  input,
  isDraft = false,
  headerLabel = "Live preview",
  headerUrl,
  framed = true,
  chromeless = false,
}: CoachDiscoverPreviewProps) {
  const display = buildCoachDisplayProfile(input);

  const inner = (
    <DiscoverProfileBody display={display} input={input} isDraft={isDraft} />
  );

  if (chromeless) return inner;

  return (
    <div className="w-full max-w-[390px]">
      <div className="mb-4 flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
          {headerLabel}
        </span>
        {headerUrl ? (
          <span className="truncate text-[11.5px] text-[#52525b]">{headerUrl}</span>
        ) : null}
      </div>

      {framed ? (
        <div
          className="relative flex max-h-[min(844px,82vh)] flex-col overflow-hidden rounded-[28px] border border-white/[0.09] shadow-[0_30px_70px_-30px_rgba(0,0,0,.9)]"
          style={{ backgroundColor: MOBILE.background }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{inner}</div>
        </div>
      ) : (
        <div
          className="overflow-hidden rounded-[28px] border border-white/[0.09]"
          style={{ backgroundColor: MOBILE.background }}
        >
          {inner}
        </div>
      )}

      <p className="mt-3.5 text-center text-[11.5px] text-[#3f3f46]">
        This is exactly what clients will see in Discover.
      </p>
    </div>
  );
}

export { buildCoachDisplayProfile };
