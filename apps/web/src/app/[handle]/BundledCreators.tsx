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
          className="mt-4 text-[24px] font-bold leading-[1.1] tracking-[-0.02em] text-text-primary sm:text-[28px]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          You also get access to{" "}
          <span className="text-primary">{names}</span>
        </h3>
        <p className="mt-2.5 text-[14px] leading-relaxed text-text-secondary">
          One membership, the whole crew. Train with{" "}
          {coachFirstName ? `${coachFirstName}, ` : ""}
          {names} — all inside FitFo.
        </p>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {creators.map((c) => {
            const href = c.href || instagramUrlFromHandle(c.handle);
            return (
              <a
                key={c.handle}
                href={href}
                target="_blank"
                rel="noreferrer noopener"
                className="group flex items-center gap-3.5 rounded-2xl border border-white/10 bg-white/5 p-3 transition-all hover:border-primary/40 hover:bg-white/8"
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
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-bold text-text-primary">
                    {c.name}
                  </p>
                  {c.role ? (
                    <p className="text-[12px] font-medium uppercase tracking-widest text-text-muted">
                      {c.role}
                    </p>
                  ) : null}
                  <p className="mt-1 inline-flex items-center gap-1 text-[12.5px] font-medium text-text-secondary transition-colors group-hover:text-primary">
                    <InstagramIcon size={13} />
                    {c.handle}
                  </p>
                </div>
              </a>
            );
          })}
        </div>
      </div>
    </section>
  );
}
