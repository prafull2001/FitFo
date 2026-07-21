import Image from "next/image";
import Link from "next/link";
import { Globe } from "lucide-react";
import type { ComponentType, ReactNode } from "react";

import { repairMottoPromise } from "@fitfo/coach-profile";
import { NavMenu, type NavMenuLink } from "@/components/site/NavMenu";

const COACH_NAV_LINKS: readonly NavMenuLink[] = [
  { label: "Home", href: "/" },
  { label: "For coaches", href: "/coaching" },
  { label: "Help", href: "/support" },
];

const COACH_LEGAL_LINKS: readonly { label: string; href: string }[] = [
  { label: "Terms", href: "/terms" },
  { label: "Privacy", href: "/privacy" },
  { label: "Refunds", href: "/refund-policy" },
  { label: "Community Rules", href: "/community-rules" },
  { label: "Coaching Disclaimer", href: "/coaching-disclaimer" },
];

/**
 * Compact legal footer shown on every coach storefront, community, and presale
 * page. These pages use the split-screen layout and never render the site
 * Footer, so this keeps the required legal/community links reachable
 * (App Store + Stripe compliance) without disrupting the sales layout.
 */
export function CoachLegalLinks({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={
        compact
          ? "mt-5 border-t border-border-soft pt-4"
          : "mt-10 border-t border-border-soft pt-6"
      }
    >
      <nav className="flex flex-wrap gap-x-4 gap-y-2">
        {COACH_LEGAL_LINKS.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="text-[12px] text-text-muted transition-colors hover:text-text-secondary"
          >
            {l.label}
          </Link>
        ))}
      </nav>
      <p className="mt-3 text-[11px] text-text-muted/70">
        © {new Date().getFullYear()} Vaayu Athletics Inc
      </p>
    </div>
  );
}

export type SocialLinks = {
  instagram_url?: string;
  tiktok_url?: string;
  youtube_url?: string;
  website_url?: string;
};

type IconProps = { size?: number };

// lucide-react dropped brand glyphs, so we ship small inline brand icons.
export function InstagramIcon({ size = 16 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <rect x="2" y="2" width="20" height="20" rx="5.5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function TikTokIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M16.5 3c.36 2.02 1.66 3.62 3.6 3.92v2.55c-1.3.04-2.52-.34-3.6-1.06v6.27a5.34 5.34 0 1 1-5.34-5.34c.3 0 .6.03.88.08v2.62a2.72 2.72 0 1 0 1.9 2.6V3h2.66z" />
    </svg>
  );
}

export function YouTubeIcon({ size = 16 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M23 7.5a3 3 0 0 0-2.1-2.12C19.04 5 12 5 12 5s-7.04 0-8.9.38A3 3 0 0 0 1 7.5 31.3 31.3 0 0 0 .5 12a31.3 31.3 0 0 0 .5 4.5 3 3 0 0 0 2.1 2.12C4.96 19 12 19 12 19s7.04 0 8.9-.38A3 3 0 0 0 23 16.5a31.3 31.3 0 0 0 .5-4.5 31.3 31.3 0 0 0-.5-4.5zM9.75 15.3V8.7L15.5 12z" />
    </svg>
  );
}

/** Ending of the motto (may be multi-word, e.g. "in control"), used for the
 * orange "LET'S GET ___" eyebrow. */
export function lastWord(motto?: string): string {
  if (!motto) return "";
  const cleaned = motto.trim().replace(/[.!?]+$/, "");
  const m = cleaned.match(/\bget you\s+(.+)$/i);
  const raw = m ? m[1].trim() : cleaned.split(/\s+/).pop() || "";
  // Expand smashed multi-word endings ("incontrol" → "in control").
  const compact = raw.toLowerCase().replace(/[^a-z']/g, "");
  if (compact === "incontrol") return "in control";
  return raw;
}

export function instagramHandle(url?: string): string | null {
  if (!url) return null;
  const m = url.match(/instagram\.com\/([^/?#]+)/i);
  return m?.[1] ? `@${m[1].replace(/\/$/, "")}` : null;
}

export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

function MottoText({ motto }: { motto: string }) {
  // Highlight everything after "get you" (may be multi-word, e.g. "in control");
  // for free-form mottos fall back to highlighting the last word.
  const trimmed = repairMottoPromise(motto.trim());
  const m = trimmed.match(/^(.*\bget you\s+)(.+?)([.!?]*)$/i);
  if (m) {
    return (
      <>
        {m[1]}
        <span className="text-primary">{m[2]}</span>
        {m[3]}
      </>
    );
  }
  const parts = trimmed.split(/\s+/);
  const last = parts.pop() ?? "";
  const head = parts.join(" ");
  return (
    <>
      {head ? `${head} ` : ""}
      <span className="text-primary">{last}</span>
    </>
  );
}

type BadgeTone = "primary" | "emerald";

/**
 * Left-hand, fully-branded coach panel shared by the presale and live
 * (now-enrolling) split-screen storefronts. Animated entrance + floating
 * hero card; the right column is supplied by the caller.
 */
export function CoachBrandPanel({
  brandName,
  displayName,
  motto,
  bio,
  specialties = [],
  certification,
  profilePhotoUrl,
  socialLinks = {},
  badgeLabel,
  badgeTone = "primary",
  duoPhotos,
  duoLayout = "lead",
  compact = false,
}: {
  brandName: string;
  displayName?: string;
  motto?: string;
  bio?: string;
  specialties?: string[];
  certification?: string;
  profilePhotoUrl?: string | null;
  socialLinks?: SocialLinks;
  badgeLabel?: string;
  badgeTone?: BadgeTone;
  /** When set (communities), the hero shows the coaches' photos together. */
  duoPhotos?: { name: string; photoUrl?: string }[];
  /** "equal" = co-hosts side by side; "lead" = storefront photo main + accents. */
  duoLayout?: "equal" | "lead";
  /** Shorter mobile hero so compact pitch pages don't need a long scroll. */
  compact?: boolean;
}) {
  const word = lastWord(motto);
  const eyebrow = word ? `Let's get ${word}` : `Train with ${brandName}`;
  const initial = (brandName || "F").charAt(0).toUpperCase();

  const social = [
    socialLinks.instagram_url && {
      label: "Instagram",
      href: socialLinks.instagram_url,
      Icon: InstagramIcon,
    },
    socialLinks.tiktok_url && {
      label: "TikTok",
      href: socialLinks.tiktok_url,
      Icon: TikTokIcon,
    },
    socialLinks.youtube_url && {
      label: "YouTube",
      href: socialLinks.youtube_url,
      Icon: YouTubeIcon,
    },
    socialLinks.website_url && {
      label: "Website",
      href: socialLinks.website_url,
      Icon: Globe,
    },
  ].filter(Boolean) as {
    label: string;
    href: string;
    Icon: ComponentType<IconProps>;
  }[];

  const badgeCls =
    badgeTone === "emerald"
      ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
      : "border-primary/30 bg-primary/10 text-primary";
  const dotCls = badgeTone === "emerald" ? "bg-emerald-400" : "bg-primary";

  return (
    <section
      className={`relative flex flex-col overflow-hidden bg-linear-to-br from-[#1a1208] via-[#15100c] to-[#0e0e10] px-6 sm:px-10 lg:min-h-screen lg:w-1/2 lg:px-14 lg:py-12 ${
        compact ? "py-5 lg:py-12" : "py-8"
      }`}
    >
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-primary/20 blur-3xl fo-join-glow" />
      <div className="pointer-events-none absolute -bottom-28 -right-16 h-72 w-72 rounded-full bg-primary/10 blur-3xl" />

      <div className="relative flex w-full flex-1 flex-col lg:mx-auto lg:max-w-lg">
        {/* Top bar */}
        <div className="flex items-center justify-between">
          <div className="inline-flex items-center gap-2.5">
            <Image
              src="/Fitfo-VectorTrace-512.png"
              alt="FitFo"
              width={30}
              height={30}
              className="h-7 w-7"
              priority
            />
            <span className="text-[16px] font-bold tracking-tight text-white">FitFo</span>
          </div>
          <div className="flex items-center gap-3">
            {badgeLabel ? (
              <span
                className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em] ${badgeCls}`}
              >
                <span className="relative flex h-1.5 w-1.5">
                  <span
                    className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${dotCls}`}
                  />
                  <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${dotCls}`} />
                </span>
                {badgeLabel}
              </span>
            ) : null}
            <NavMenu links={COACH_NAV_LINKS} />
          </div>
        </div>

        {/* Center */}
        <div
          className={`flex flex-1 flex-col justify-center ${
            compact ? "py-5 lg:py-10" : "py-10"
          }`}
        >
          {duoPhotos && duoPhotos.length >= 2 && duoLayout === "equal" ? (
            /* Equal co-hosts — both photos the same size, side by side */
            <div className="fo-presale-rise fo-presale-float mx-auto flex items-center justify-center">
              {duoPhotos.slice(0, 3).map((p, i) => (
                <div
                  key={`${p.name}-${i}`}
                  className={`relative shrink-0 overflow-hidden rounded-full border-2 border-[#15100c] bg-[#120d0a] shadow-2xl ring-1 ring-white/10 ${
                    compact
                      ? "h-20 w-20 sm:h-28 sm:w-28 lg:h-36 lg:w-36"
                      : "h-28 w-28 sm:h-36 sm:w-36"
                  } ${i > 0 ? (compact ? "-ml-5 sm:-ml-7 lg:-ml-9" : "-ml-7 sm:-ml-9") : ""}`}
                  style={{ zIndex: duoPhotos.length - i }}
                >
                  {p.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.photoUrl}
                      alt={p.name}
                      className="h-full w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-linear-to-br from-[#241812] to-[#0e0e10]">
                      <span
                        className="text-[40px] font-bold leading-none text-primary/80"
                        style={{ fontFamily: "var(--font-display)" }}
                      >
                        {p.name.charAt(0).toUpperCase()}
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
          <div
            className={`fo-presale-rise fo-presale-float relative mx-auto shrink-0 ${
              compact
                ? "h-28 w-28 sm:h-36 sm:w-36 lg:h-48 lg:w-48"
                : "h-40 w-40 sm:h-48 sm:w-48"
            }`}
          >
            <div className="relative h-full w-full overflow-hidden rounded-full border border-white/10 bg-[#120d0a] shadow-2xl ring-1 ring-white/5">
              {profilePhotoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={profilePhotoUrl}
                  alt={brandName}
                  className="h-full w-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-linear-to-br from-[#241812] to-[#0e0e10]">
                  <span
                    className={`font-bold leading-none text-primary/80 ${
                      compact ? "text-[48px] lg:text-[72px]" : "text-[72px]"
                    }`}
                    style={{ fontFamily: "var(--font-display)" }}
                  >
                    {initial}
                  </span>
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-full">
                <div className="fo-presale-sheen absolute -inset-y-2 left-0 w-1/3 bg-linear-to-r from-transparent via-white/10 to-transparent" />
              </div>
            </div>

            {/* Duo partners — small accent avatars clustered at the bottom-right */}
            {duoPhotos && duoPhotos.length >= 1 ? (
              <div className="absolute -bottom-1 -right-1 flex sm:-bottom-2 sm:-right-2">
                {duoPhotos.slice(0, 2).map((p, i) => (
                  <span
                    key={`${p.name}-${i}`}
                    className={`relative shrink-0 overflow-hidden rounded-full border-2 border-[#15100c] bg-[#120d0a] shadow-lg ring-1 ring-white/10 ${
                      compact
                        ? "h-10 w-10 sm:h-12 sm:w-12 lg:h-16 lg:w-16"
                        : "h-14 w-14 sm:h-16 sm:w-16"
                    } ${i > 0 ? (compact ? "-ml-3 sm:-ml-4 lg:-ml-6" : "-ml-5 sm:-ml-6") : ""}`}
                    style={{ zIndex: i + 1 }}
                  >
                    {p.photoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.photoUrl}
                        alt={p.name}
                        className="h-full w-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center bg-primary/15 text-[18px] font-bold text-primary">
                        {p.name.charAt(0).toUpperCase()}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
          )}

          <h1
            className={`fo-presale-rise font-bold leading-[1.02] tracking-[-0.03em] text-white ${
              compact
                ? "mt-4 text-[32px] sm:text-[40px] lg:mt-7 lg:text-[48px]"
                : "mt-7 text-[40px] sm:text-[48px]"
            }`}
            style={{ fontFamily: "var(--font-display)", animationDelay: "0.08s" }}
          >
            {brandName}
          </h1>

          {(displayName && displayName !== brandName) || certification ? (
            <p
              className="fo-presale-rise mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] font-medium text-text-muted"
              style={{ animationDelay: "0.14s" }}
            >
              {displayName && displayName !== brandName ? <span>with {displayName}</span> : null}
              {displayName && displayName !== brandName && certification ? (
                <span className="text-text-muted/40">·</span>
              ) : null}
              {certification ? (
                <span className="inline-flex items-center gap-1 text-primary">
                  <span aria-hidden>★</span>
                  {certification}
                </span>
              ) : null}
            </p>
          ) : null}

          <p
            className={`fo-presale-rise text-[12px] font-bold uppercase tracking-[0.2em] text-primary ${
              compact ? "mt-4 lg:mt-7" : "mt-7"
            }`}
            style={{ animationDelay: "0.2s" }}
          >
            {eyebrow}
          </p>
          {motto ? (
            <p
              className={`fo-presale-rise mt-2.5 font-bold leading-[1.15] tracking-[-0.02em] text-white ${
                compact ? "text-[22px] sm:text-[26px] lg:text-[30px]" : "text-[26px] sm:text-[30px]"
              }`}
              style={{ fontFamily: "var(--font-display)", animationDelay: "0.26s" }}
            >
              <MottoText motto={motto} />
            </p>
          ) : null}

          {bio ? (
            <p
              className={`fo-presale-rise mt-4 max-w-md text-[14px] leading-relaxed text-text-secondary ${
                compact ? "hidden lg:block" : ""
              }`}
              style={{ animationDelay: "0.3s" }}
            >
              {bio}
            </p>
          ) : null}

          {specialties.length > 0 ? (
            <div
              className={`fo-presale-rise mt-5 flex flex-wrap gap-2 ${
                compact ? "hidden lg:flex" : ""
              }`}
              style={{ animationDelay: "0.34s" }}
            >
              {specialties.slice(0, 6).map((s) => (
                <span
                  key={s}
                  className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[12.5px] font-medium text-text-secondary"
                >
                  {s}
                </span>
              ))}
            </div>
          ) : null}

          {/* Social */}
          {social.length > 0 ? (
            <div
              className={`fo-presale-rise mt-6 flex flex-wrap gap-2.5 ${
                compact ? "hidden lg:flex" : ""
              }`}
              style={{ animationDelay: "0.38s" }}
            >
              {social.map(({ label, href, Icon }) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label={label}
                  className="inline-flex h-11 w-11 select-none items-center justify-center rounded-full border border-white/10 bg-white/5 text-text-secondary transition-all duration-150 active:scale-95 active:bg-white/10 hover:border-white/25 hover:text-white"
                >
                  <Icon size={18} />
                </a>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** Right-column wrapper for the coach storefront split layout. */
export function CoachRightPanel({
  children,
  align = "center",
  fitViewport = false,
}: {
  children: ReactNode;
  /** "start" for tall scrollable pages (presale); "center" for shorter checkout-style layouts. */
  align?: "start" | "center";
  /**
   * Locks the column to the remaining viewport and scrolls internally if needed.
   * Used by short compact pitch pages so the sticky CTA never creates a dead
   * scroll region below the legal footer.
   */
  fitViewport?: boolean;
}) {
  // fitViewport: fill leftover space in a height-locked parent; never force an
  // extra ~100dvh min-height on mobile (that was the overscroll bug).
  // overscroll-none kills the rubber-band black void under the sticky CTA.
  // justify-start + my-auto on the child centers short content without the
  // phantom scroll space that justify-center + overflow-y-auto creates.
  const heightCls = fitViewport
    ? "min-h-0 flex-1 overflow-y-auto overscroll-y-none lg:h-auto lg:min-h-screen lg:overflow-y-auto lg:overscroll-auto"
    : align === "center"
      ? "lg:min-h-screen"
      : "lg:min-h-screen";

  // Presale/tall pages pin content to the top — less top padding so the VSL
  // sits flush under the viewport edge instead of floating mid-column.
  // fitViewport: sticky CTA clearance lives here (not on <main>) so the only
  // scrollable empty space is exactly the bar height.
  const padCls = fitViewport
    ? "px-5 pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-10 lg:w-1/2 lg:px-14 lg:py-12 lg:pb-12"
    : align === "start"
      ? "px-5 pt-6 pb-6 sm:px-10 lg:w-1/2 lg:px-14 lg:pt-8 lg:pb-12"
      : "px-5 py-8 sm:px-10 lg:w-1/2 lg:px-14 lg:py-12";

  const justifyCls = fitViewport
    ? "justify-start"
    : align === "start"
      ? "justify-start"
      : "justify-center";

  return (
    <section className={`flex flex-1 flex-col ${padCls} ${heightCls} ${justifyCls}`}>
      <div className={`mx-auto w-full max-w-md ${fitViewport ? "my-auto" : ""}`}>
        {children}
        <CoachLegalLinks compact={fitViewport} />
      </div>
    </section>
  );
}
