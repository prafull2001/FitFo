"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

import { Reveal } from "@/components/site/Reveal";
import { LANDING_CONTENT_MAX } from "@/lib/landingLayout";

/**
 * Creator board for the homepage. Each entry is a coach on the platform.
 * NOTE: `role` strings are placeholder specialties — edit per coach as needed.
 * Follower counts are approximate and power the count-up animation.
 */
interface Creator {
  name: string;
  role: string;
  handle: string;
  followers: number;
  src: string;
  instagram: string;
  tiktok: string;
}

const CREATORS: Creator[] = [
  {
    name: "Jacob",
    role: "Hypertrophy Coach",
    handle: "@jacoboestreichercoaching",
    followers: 1_500_000,
    src: "/assets/team/jacob.jpg",
    instagram: "https://www.instagram.com/jacoboestreichercoaching/",
    tiktok: "https://www.tiktok.com/@jacoboestreichercoaching?lang=en",
  },
  {
    name: "Jesse",
    role: "Physique Coach",
    handle: "@jesse_wilson7",
    followers: 511_000,
    src: "/assets/team/jesse.jpg",
    instagram: "https://www.instagram.com/jesse_wilson7/",
    tiktok: "https://www.tiktok.com/@jesse_wilson7?lang=en",
  },
  {
    name: "Nirv",
    role: "Fitness Creator",
    handle: "@nirvdoesfitness",
    followers: 60_000,
    src: "/assets/team/nirv.png",
    instagram: "https://www.instagram.com/nirvdoesfitness/",
    tiktok: "https://www.tiktok.com/@nirvdoesfitness?lang=en",
  },
  {
    name: "Justin",
    role: "Strength & Conditioning",
    handle: "@justinpf951",
    followers: 120_000,
    src: "/assets/team/justin.jpg",
    instagram: "https://www.instagram.com/justinpf951/",
    tiktok: "https://www.tiktok.com/@justinpf951?lang=en",
  },
  {
    name: "Suraj",
    role: "Fitness Creator",
    handle: "@surajravuri",
    followers: 81_000,
    src: "/assets/team/suraj.jpg",
    instagram: "https://www.instagram.com/surajravuri/",
    tiktok: "https://www.tiktok.com/@surajravuri?lang=en",
  },
  {
    name: "Nuno",
    role: "Strength Coach",
    handle: "@nunoliftz",
    followers: 500_000,
    src: "/assets/team/nuno.png",
    instagram: "https://www.instagram.com/nunoliftz/",
    tiktok: "https://www.tiktok.com/@nunoliftz",
  },
];

const TEAM_COMBINED_FOLLOWERS = "2.7M+";

function formatFollowers(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return `${n}`;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Count-up that fires once the element scrolls into view. */
function useCountUpInView(target: number, durationMs = 1500) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const [value, setValue] = useState(0);
  const started = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (prefersReducedMotion()) {
      setValue(target);
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting || started.current) return;
        started.current = true;
        const start = performance.now();
        const tick = (now: number) => {
          const p = Math.min(1, (now - start) / durationMs);
          const eased = 1 - Math.pow(1 - p, 3);
          setValue(Math.round(target * eased));
          if (p < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );

    io.observe(el);
    return () => io.disconnect();
  }, [target, durationMs]);

  return { ref, value };
}

export function CreatorBoard() {
  return (
    <section
      id="creators"
      className="relative scroll-mt-20 overflow-hidden bg-black/18 py-16 sm:py-20 lg:py-24"
    >
      <div
        aria-hidden
        className="glow-breathe pointer-events-none absolute left-1/2 top-0 -z-10 h-136 w-136 -translate-x-1/2 rounded-full opacity-[0.14] blur-[120px]"
        style={{
          background:
            "radial-gradient(circle, rgba(255,106,44,0.5), transparent 60%)",
        }}
      />

      <div className={`mx-auto ${LANDING_CONTENT_MAX} px-4 sm:px-6`}>
        {/* Header */}
        <div className="mx-auto max-w-2xl text-center">
          <Reveal
            when="load"
            as="p"
            className="text-[11px] font-bold uppercase tracking-[0.34em] text-primary-bright"
          >
            Our Creator Board
          </Reveal>
          <Reveal
            when="load"
            delay={90}
            as="h2"
            className="mx-auto mt-4 text-[clamp(1.5rem,4vw,2.25rem)] font-semibold leading-tight tracking-[-0.03em] text-white"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Used by your{" "}
            <span className="text-primary-bright drop-shadow-[0_0_32px_rgba(255,106,44,0.35)]">
              favorite fitness influencers
            </span>
          </Reveal>
          <Reveal
            when="load"
            delay={180}
            as="p"
            className="mx-auto mt-4 max-w-md text-[15px] leading-relaxed text-white/65"
          >
            Backed by{" "}
            <span className="font-semibold text-primary-bright">
              {TEAM_COMBINED_FOLLOWERS}
            </span>{" "}
            combined followers across our creators
          </Reveal>
        </div>

        {/* Cards */}
        <div className="mx-auto mt-14 grid max-w-5xl grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
          {CREATORS.map((creator, i) => (
            <Reveal
              key={creator.name}
              when="viewport"
              variant="scale"
              delay={i * 90}
              className="h-full"
            >
              <CreatorCard creator={creator} index={i} />
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

function CreatorCard({ creator, index }: { creator: Creator; index: number }) {
  const { ref, value } = useCountUpInView(creator.followers, 1400 + index * 120);

  return (
    <div className="group relative flex h-full flex-col items-center overflow-hidden rounded-3xl border border-white/8 bg-white/3 p-6 text-center backdrop-blur-sm transition-[transform,border-color,background-color] duration-500 ease-out hover:-translate-y-1.5 hover:border-primary-bright/35 hover:bg-white/5 sm:p-7">
      {/* Sheen that sweeps on hover */}
      <span
        aria-hidden
        className="pointer-events-none absolute -inset-y-10 -left-1/3 w-1/3 -skew-x-12 bg-linear-to-r from-transparent via-white/[0.07] to-transparent opacity-0 transition-all duration-700 ease-out group-hover:left-[120%] group-hover:opacity-100"
      />

      {/* Avatar with spinning ring + breathing glow */}
      <div className="relative mb-5">
        <span
          aria-hidden
          className="coach-ring-spin pointer-events-none absolute left-1/2 top-1/2 h-34 w-34 -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-primary-bright/25 opacity-0 transition-opacity duration-500 group-hover:opacity-100"
        />
        <span
          aria-hidden
          className="glow-breathe pointer-events-none absolute inset-0 -z-10 scale-125 rounded-full opacity-50 blur-2xl"
          style={{
            background:
              "radial-gradient(circle at 50% 50%, rgba(255,106,44,0.4), transparent 70%)",
          }}
        />
        <div className="relative overflow-hidden rounded-full p-px ring-1 ring-white/12 transition-transform duration-500 ease-out group-hover:scale-[1.04]">
          <Image
            src={creator.src}
            alt={creator.name}
            width={128}
            height={128}
            className="h-28 w-28 rounded-full object-cover shadow-[0_12px_40px_rgba(0,0,0,0.45)] transition-transform duration-700 ease-out group-hover:scale-105"
          />
        </div>
      </div>

      <p
        className="text-lg font-semibold tracking-[-0.02em] text-white"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {creator.name}
      </p>
      <p className="mt-1 text-[12px] font-semibold uppercase tracking-[0.14em] text-primary-bright">
        {creator.role}
      </p>
      <p className="mt-1.5 text-[13px] text-white/45">{creator.handle}</p>

      {/* Animated follower count */}
      <div className="mt-4 inline-flex items-baseline gap-1.5 rounded-full border border-white/8 bg-white/4 px-3.5 py-1.5">
        <span ref={ref} className="text-[15px] font-bold tabular-nums text-white">
          {formatFollowers(value)}
        </span>
        <span className="text-[11px] font-medium uppercase tracking-wide text-white/45">
          followers
        </span>
      </div>

      <div className="mt-5 flex items-center justify-center gap-3">
        <a
          href={creator.instagram}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${creator.name} on Instagram`}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/6 text-white/75 transition hover:scale-110 hover:border-primary-bright/40 hover:bg-white/10 hover:text-white"
        >
          <InstagramIcon className="h-4 w-4" />
        </a>
        <a
          href={creator.tiktok}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${creator.name} on TikTok`}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/6 text-white/75 transition hover:scale-110 hover:border-primary-bright/40 hover:bg-white/10 hover:text-white"
        >
          <TikTokIcon className="h-4 w-4" />
        </a>
      </div>
    </div>
  );
}

function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
    </svg>
  );
}

function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-2.88 2.5 2.89 2.89 0 01-2.89-2.89 2.89 2.89 0 012.89-2.89c.28 0 .54.04.79.1V9.01a6.27 6.27 0 00-.79-.05 6.34 6.34 0 00-6.34 6.34 6.34 6.34 0 006.34 6.34 6.34 6.34 0 006.33-6.34V8.69a8.18 8.18 0 004.78 1.52V6.76a4.85 4.85 0 01-1.01-.07z" />
    </svg>
  );
}
