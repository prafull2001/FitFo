import { Fragment } from "react";
import { Users, X as XIcon } from "lucide-react";

import { InstagramIcon } from "./coachBrand";
import { instagramUrlFromDuoHandle, type CoachingDuo as Duo } from "./coachingDuos";

function firstNames(duo: Duo): string {
  const names = duo.coaches.map((c) => c.name.split(/\s+/)[0]);
  if (names.length <= 2) return names.join(" & ");
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

/**
 * "2-on-1 Coaching" band: presents the configured pair of coaches as a single
 * co-coaching plan. Presentational only — pricing and checkout stay unchanged.
 * The pairing comes from coachingDuos.ts so duos can be remixed without touching
 * this component.
 */
export function CoachingDuoBand({ duo }: { duo: Duo }) {
  const headline = duo.headline || "Two coaches. One plan.";
  const tagline =
    duo.tagline ||
    `Get ${firstNames(duo)} working together on your training — combined expertise, double the accountability, one membership.`;

  return (
    <section className="relative overflow-hidden rounded-3xl border border-primary/25 bg-linear-to-br from-primary/12 via-surface to-bg p-6 sm:p-7">
      <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/20 blur-3xl" />

      <div className="relative">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
          <Users size={12} />
          2-on-1 Coaching
        </span>

        <h3
          className="mt-4 text-[18px] font-bold leading-tight tracking-[-0.02em] text-text-primary sm:text-[20px]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {headline}
        </h3>
        <p className="mt-2.5 text-[14px] leading-relaxed text-text-secondary">
          {tagline}
        </p>

        {/* The pair, side by side with an "×" between them */}
        <div className="mt-6 flex items-stretch gap-3">
          {duo.coaches.map((c, i) => {
            const href = c.handle
              ? c.href || instagramUrlFromDuoHandle(c.handle)
              : c.href;
            return (
              <Fragment key={`${c.name}-${i}`}>
                {i > 0 ? (
                  <div className="flex shrink-0 items-center self-center">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-primary">
                      <XIcon size={14} strokeWidth={2.5} />
                    </span>
                  </div>
                ) : null}

                <div className="flex min-w-0 flex-1 flex-col items-center rounded-2xl border border-white/10 bg-white/5 p-4 text-center transition-all hover:border-primary/40 hover:bg-white/8">
                  <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full ring-2 ring-primary/40">
                    {c.photoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={c.photoUrl}
                        alt={c.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center bg-primary/15 text-[20px] font-bold text-primary">
                        {c.name.charAt(0).toUpperCase()}
                      </span>
                    )}
                  </span>

                  <p className="mt-3 w-full truncate text-[15px] font-bold text-text-primary">
                    {c.name}
                  </p>
                  {c.role ? (
                    <p className="mt-0.5 text-[11px] font-bold uppercase tracking-[0.12em] text-primary">
                      {c.role}
                    </p>
                  ) : null}
                  {c.specialty ? (
                    <p className="mt-1.5 text-[12.5px] leading-snug text-text-secondary">
                      {c.specialty}
                    </p>
                  ) : null}

                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noreferrer noopener"
                      aria-label={
                        c.handle
                          ? `${c.name} on Instagram (${c.handle})`
                          : c.name
                      }
                      className="mt-3 inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/5 text-text-secondary transition-all hover:border-primary/40 hover:text-primary"
                    >
                      <InstagramIcon size={13} />
                    </a>
                  ) : null}
                </div>
              </Fragment>
            );
          })}
        </div>
      </div>
    </section>
  );
}
