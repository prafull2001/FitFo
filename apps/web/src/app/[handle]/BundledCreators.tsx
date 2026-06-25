import { Users } from "lucide-react";

import { InstagramIcon } from "./coachBrand";
import { instagramUrlFromHandle, type BundledCreator } from "./creatorBundles";

function formatNames(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

/**
 * "You also get access to ___" — shows the creators a coach is bundled with for
 * v1. Purely presentational; the pairings come from creatorBundles.ts so you can
 * plug in matched creators without touching this component.
 */
export function BundledCreators({
  creators,
  coachFirstName,
}: {
  creators: BundledCreator[];
  coachFirstName?: string;
}) {
  if (creators.length === 0) return null;
  const names = formatNames(creators.map((c) => c.name));

  return (
    <section className="relative overflow-hidden rounded-3xl border border-primary/25 bg-linear-to-br from-primary/12 via-surface to-bg p-6 sm:p-7">
      <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/20 blur-3xl" />

      <div className="relative">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
          <Users size={12} />
          Squad access
        </span>

        <h3
          className="mt-4 text-[16px] font-bold leading-tight tracking-[-0.02em] text-text-primary whitespace-nowrap sm:text-[18px]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          You also get access to{" "}
          <span className="text-primary">{names}</span>
        </h3>
        <p className="mt-2.5 text-[14px] leading-relaxed text-text-secondary">
          One membership, the whole crew. Train with{" "}
          {coachFirstName ? `${coachFirstName}, ` : ""}
          {names}, all inside FitFo.
        </p>

        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {creators.map((c) => {
            const href = c.href || instagramUrlFromHandle(c.handle);
            return (
              <div
                key={c.handle}
                className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 p-3 transition-all hover:border-primary/40 hover:bg-white/8"
              >
                <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-full ring-2 ring-primary/40">
                  {c.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={c.photoUrl}
                      alt={c.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center bg-primary/15 text-[18px] font-bold text-primary">
                      {c.name.charAt(0).toUpperCase()}
                    </span>
                  )}
                </span>
                <p className="min-w-0 flex-1 truncate text-[15px] font-bold text-text-primary">
                  {c.name}
                </p>
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label={`${c.name} on Instagram (${c.handle})`}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-text-secondary transition-all hover:border-primary/40 hover:text-primary"
                >
                  <InstagramIcon size={13} />
                </a>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
