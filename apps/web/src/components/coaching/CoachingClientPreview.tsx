"use client";

import { ArrowLeft, Check, Dumbbell, Plus } from "lucide-react";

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
} as const;

type CoachingClientPreviewProps = {
  name: string;
  brandName: string;
  handle: string;
  bio: string;
  pitch: string;
  photoUrl: string | null;
  specialty?: string | null;
  socialRaw?: Record<string, unknown> | null;
  workoutCount?: number;
};

function initialsFrom(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return (name.slice(0, 2) || "?").toUpperCase();
}

function specialtyLabel(specialty?: string | null): string {
  const trimmed = specialty?.trim();
  return trimmed && trimmed !== "Coach" ? trimmed : "Coach";
}

function workoutsMeta(count: number): string {
  if (count <= 0) return "Programs coming soon";
  return `${count} ${count === 1 ? "workout" : "workouts"}`;
}

function formatHandle(handle: string): string {
  const clean = handle.replace(/^@/, "").trim();
  return clean ? `@${clean}` : "@coach";
}

function taglineText(pitch: string): string {
  return pitch.trim() || "Programs and coaching content coming soon.";
}

function bioText(bio: string): string {
  return (
    bio.trim() ||
    "This coach is setting up their profile. Check back soon for bio and program details."
  );
}

function parseSocialHandles(
  raw?: Record<string, unknown> | null,
  handle?: string,
): {
  tiktok: boolean;
  instagram: boolean;
} {
  const handles = raw?.platform_handles;
  const map =
    handles && typeof handles === "object" && !Array.isArray(handles)
      ? (handles as Record<string, string>)
      : {};
  const cleanHandle = handle?.replace(/^@/, "").trim() ?? "";

  return {
    tiktok: Boolean(map.tiktok?.trim()) || Boolean(cleanHandle),
    instagram: Boolean(map.instagram?.trim()) || Boolean(cleanHandle),
  };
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

/**
 * Phone mock that mirrors the mobile creator profile (CreatorWorkoutLibraryScreen)
 * so coaches see how they appear in the app while editing their profile.
 */
export function CoachingClientPreview({
  name,
  brandName,
  handle,
  bio,
  pitch,
  photoUrl,
  specialty = null,
  socialRaw = null,
  workoutCount = 0,
}: CoachingClientPreviewProps) {
  const heroName = name.trim() || brandName.trim() || "Your coach";
  const trainLabel = (name.trim() || brandName.trim() || "your coach").toUpperCase();
  const social = parseSocialHandles(socialRaw, handle);

  return (
    <div className="mx-auto w-full max-w-[390px]">
      <p className="mb-3 text-center text-xs font-medium text-text-muted">Client preview</p>
      <div
        className="relative flex h-[844px] flex-col overflow-hidden rounded-[3rem] border-[10px] border-[#1c1c1e] shadow-2xl shadow-black/60"
        style={{ backgroundColor: MOBILE.background }}
      >
        <div className="flex shrink-0 justify-center pt-3">
          <div className="h-[30px] w-[118px] rounded-full bg-black ring-1 ring-white/10" />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="relative h-[360px] overflow-hidden rounded-b-[28px] bg-[#1E1E1E]">
            {photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photoUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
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
                  {specialtyLabel(specialty)} coach
                </span>
              </div>
              <p
                className="mt-2 truncate text-[46px] font-black leading-[48px] tracking-[-1.6px] text-white"
                style={{ fontFamily: "var(--font-display)" }}
              >
                {heroName}
              </p>
              <p className="mt-2 line-clamp-2 text-[15px] leading-5 text-white/85">
                {taglineText(pitch)}
              </p>
            </div>
          </div>

          <div className="px-5 pb-8 pt-[18px]">
            <p className="text-[13px] font-bold" style={{ color: MOBILE.textMuted }}>
              {formatHandle(handle)}
              {"  ·  "}
              {workoutsMeta(workoutCount)}
            </p>

            <div className="mt-[18px] flex items-center gap-3">
              <button
                type="button"
                disabled
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-full px-[22px] text-[15px] font-extrabold text-white"
                style={{ backgroundColor: MOBILE.primary, border: `1.5px solid ${MOBILE.primary}` }}
              >
                <Plus size={16} strokeWidth={2.8} />
                Follow
              </button>

              {social.tiktok ? (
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

              {social.instagram ? (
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

            <div className="mt-[26px]">
              <p
                className="text-[11px] font-extrabold uppercase tracking-[1.4px]"
                style={{ color: MOBILE.textMuted }}
              >
                About
              </p>
              <p
                className="mt-2 text-[15px] leading-[22px]"
                style={{ color: MOBILE.textSecondary }}
              >
                {bioText(bio)}
              </p>
            </div>

            <p
              className="mb-3 mt-[30px] text-[11px] font-extrabold uppercase tracking-[1.4px]"
              style={{ color: MOBILE.textMuted }}
            >
              Train like {trainLabel}
            </p>

            {workoutCount > 0 ? null : (
              <div
                className="flex flex-col items-center gap-2 rounded-[20px] px-6 py-9 text-center"
                style={{
                  backgroundColor: MOBILE.surface,
                  border: `1px solid ${MOBILE.borderSoft}`,
                }}
              >
                <Dumbbell size={28} strokeWidth={1.8} style={{ color: MOBILE.textMuted }} />
                <p
                  className="text-[17px] font-extrabold tracking-[-0.3px]"
                  style={{ color: MOBILE.textPrimary }}
                >
                  Programs coming soon
                </p>
                <p className="text-sm leading-5" style={{ color: MOBILE.textMuted }}>
                  Workouts will show up here once this coach&apos;s library is approved and live.
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 justify-center pb-2 pt-1">
          <div className="h-1 w-28 rounded-full bg-white/25" />
        </div>
      </div>
    </div>
  );
}
