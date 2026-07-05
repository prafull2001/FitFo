import Image from "next/image";
import Link from "next/link";

import { Reveal } from "@/components/site/Reveal";
import { APP_STORE_URL } from "@/lib/siteUrls";

const CREATORS = [
  {
    name: "Jacob",
    handle: "@jacoboestreichercoaching",
    followers: "1.6M",
    src: "/assets/team/jacob.jpg",
  },
  {
    name: "Jesse",
    handle: "@jesse_wilson7",
    followers: "511K",
    src: "/assets/team/jesse.jpg",
  },
  {
    name: "Nuno",
    handle: "@nunoliftz",
    followers: "500K",
    src: "/assets/team/nuno.png",
  },
] as const;

const SHELL = "mx-auto w-full max-w-[1180px] px-8";

const INSTAGRAM_URL = "https://www.instagram.com/fitfo.app/";

function FitFoLogo({ size = 30 }: { size?: number }) {
  const height = Math.round(size * 0.8);
  return (
    <svg width={size} height={height} viewBox="0 0 30 24" fill="none" aria-hidden>
      <path
        d="M2 20 L11 8 L16 14 L28 2"
        stroke="#ff5a1f"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function AppleLogo({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 15 18" className={className} fill="currentColor">
      <path d="M12.5 9.5c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.9C2.6 4 1 5 .2 6.5c-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.7 2.5 3 2.4 1.2 0 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8-.1 0-2.5-1-2.6-4zM10.1 2.3c.7-.8 1.1-1.9 1-3-1 0-2.1.6-2.8 1.5-.6.7-1.2 1.9-1 2.9 1.1.1 2.1-.6 2.8-1.4z" />
    </svg>
  );
}

function InstagramLogo({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={className} fill="currentColor">
      <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 100 12.324 6.162 6.162 0 000-12.324zM12 16a4 4 0 110-8 4 4 0 010 8zm6.406-11.845a1.44 1.44 0 100 2.881 1.44 1.44 0 000-2.881z" />
    </svg>
  );
}

function PhoneMockup() {
  return (
    <div className="landing-phone-float relative mx-auto mt-[72px] w-[320px] max-w-full">
      <div className="rounded-[44px] border border-white/10 bg-[#1c1815] p-2.5 shadow-[0_50px_100px_-30px_rgba(255,90,31,0.25)]">
        <div className="overflow-hidden rounded-[36px] bg-[#12100e] text-left">
          <div className="flex items-center justify-between px-[22px] pb-1 pt-3.5 text-xs font-semibold text-[#f5f2ef]">
            <span>9:41</span>
            <span className="tracking-[2px]">●●●</span>
          </div>
          <div className="flex items-center gap-3 px-5 pb-2 pt-3.5">
            <span className="grid h-[42px] w-[42px] place-items-center rounded-full bg-linear-to-br from-[#ff5a1f] to-[#ff8a3d] text-[15px] font-extrabold text-[#0b0a09]">
              N
            </span>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#ff5a1f]">
                Nuno&apos;s Program
              </div>
              <div className="text-[19px] font-bold leading-[1.15] text-[#f5f2ef]">
                Push Day · Week 3
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-2 px-4 pb-4 pt-2.5">
            <WorkoutRow title="Incline DB Press" meta="4 sets × 8–10" badge="Done" badgeTone="done" />
            <WorkoutRow title="Cable Fly" meta="3 sets × 12" badge="Set 2 / 3" badgeTone="active" active />
            <WorkoutRow title="Lateral Raise" meta="3 sets × 15" badge="Up next" badgeTone="muted" />
            <div className="mt-1 rounded-full bg-[#ff5a1f] py-3.5 text-center text-sm font-bold text-[#0b0a09]">
              Log set · 185 lb × 12
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function WorkoutRow({
  title,
  meta,
  badge,
  badgeTone,
  active = false,
}: {
  title: string;
  meta: string;
  badge: string;
  badgeTone: "done" | "active" | "muted";
  active?: boolean;
}) {
  const badgeClass =
    badgeTone === "done"
      ? "bg-[rgba(47,208,130,0.12)] text-[#2fd082]"
      : badgeTone === "active"
        ? "bg-[rgba(255,90,31,0.14)] text-[#ff5a1f]"
        : "bg-white/6 text-[#8d857e]";

  return (
    <div
      className={`flex items-center justify-between rounded-2xl border px-3.5 py-3 ${
        active ? "border-[rgba(255,90,31,0.4)]" : "border-white/8"
      } bg-white/4`}
    >
      <div>
        <div className="text-[13.5px] font-semibold text-[#f5f2ef]">{title}</div>
        <div className="text-[11.5px] text-[#8d857e]">{meta}</div>
      </div>
      <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${badgeClass}`}>
        {badge}
      </span>
    </div>
  );
}

function LandingNav() {
  return (
    <header className={`${SHELL} flex flex-wrap items-center gap-6 py-[26px] sm:gap-9`}>
      <Link href="/#top" className="flex items-center gap-2.5 text-[#f5f2ef] no-underline">
        <FitFoLogo />
        <span className="text-[19px] font-extrabold tracking-[-0.02em]">FitFo</span>
      </Link>
      <nav className="flex gap-7 text-sm font-medium text-[#a39b94]">
        <Link href="/coaching" className="transition hover:text-[#f5f2ef]">
          Coaching
        </Link>
        <Link href="/support" className="transition hover:text-[#f5f2ef]">
          Help
        </Link>
      </nav>
      <div className="ml-auto flex items-center gap-3">
        <Link
          href="/coaching/dashboard"
          className="rounded-full border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-[#f5f2ef] no-underline transition hover:border-white/30 hover:bg-white/8"
        >
          Sign in
        </Link>
      </div>
    </header>
  );
}

function LandingHero() {
  return (
    <section id="top" className="relative mx-auto max-w-[1000px] px-8 pb-10 pt-16 text-center sm:pt-20">
      <h1 className="text-balance text-[clamp(2.25rem,5.5vw,4rem)] font-bold leading-[1.08] tracking-[-0.03em]">
        Training from your favorite fitness creators,{" "}
        <span className="text-[#ff5a1f]">built for you.</span>
      </h1>
      <p className="text-pretty mx-auto mt-6 max-w-[560px] text-lg leading-[1.65] text-[#a39b94]">
        FitFo turns creator content into real workouts, personalized plans, and coaching you can
        actually follow in the gym.
      </p>
      <div className="mt-9 flex flex-col items-center justify-center gap-4 sm:flex-row">
        <a
          href={APP_STORE_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center justify-center gap-2 rounded-full border border-white/22 bg-white/4 px-[30px] py-[15px] text-[15px] font-semibold text-[#f5f2ef] no-underline transition hover:border-white/50"
        >
          <AppleLogo className="h-[18px] w-[15px]" />
          Join FitFo
        </a>
        <Link
          href="/coaching"
          className="inline-flex items-center justify-center gap-2 rounded-full border border-white/22 bg-white/4 px-7 py-[15px] text-[15px] font-semibold text-[#f5f2ef] no-underline transition hover:border-white/50"
        >
          For coaches <span className="text-base">→</span>
        </Link>
      </div>
      <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-[18px] py-2 text-[13.5px] font-semibold text-[#a39b94]">
        <span className="landing-live-dot h-2 w-2 rounded-full bg-[#2fd082]" />
        <strong className="text-[#f5f2ef]">20k+</strong> training rn
      </div>
      <PhoneMockup />
    </section>
  );
}

function LandingCreatorBoard() {
  return (
    <section id="creators" className={`${SHELL} scroll-mt-20 py-20 text-center sm:py-[100px]`}>
      <div className="mb-4 text-xs font-bold uppercase tracking-[0.18em] text-[#ff5a1f]">
        Our creator board
      </div>
      <h2 className="text-balance text-[clamp(1.75rem,4vw,2.75rem)] font-bold leading-[1.1] tracking-[-0.02em]">
        Used by your <span className="text-[#ff5a1f]">favorite fitness influencers</span>
      </h2>
      <p className="mx-auto mb-12 mt-3.5 max-w-[480px] text-[15.5px] text-[#a39b94]">
        Backed by <strong className="text-[#ff5a1f]">2.6M+</strong> combined followers across our
        creator network
      </p>
      <div className="flex flex-wrap justify-center gap-6">
        {CREATORS.map((creator) => (
          <div
            key={creator.name}
            className="w-[250px] max-w-full rounded-3xl border border-white/10 bg-white/3 px-[22px] py-7 transition hover:border-[rgba(255,90,31,0.5)]"
          >
            <div className="relative mx-auto mb-4 h-24 w-24 overflow-hidden rounded-full">
              <Image
                src={creator.src}
                alt={creator.name}
                fill
                sizes="96px"
                className="object-cover"
              />
            </div>
            <div className="text-[17px] font-bold">{creator.name}</div>
            <div className="mt-0.5 text-[13.5px] font-semibold text-[#ff5a1f]">{creator.handle}</div>
            <div className="mt-3 text-[12.5px] text-[#8d857e]">
              <strong className="text-[14px] text-[#f5f2ef]">{creator.followers}</strong> followers
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

const CREATOR_FEATURES = [
  {
    title: "Turn content into programs",
    body: "Use the workouts you already post. FitFo helps turn your videos and routines into a real training plan.",
    icon: "play" as const,
  },
  {
    title: "Start with beginners",
    body: "You don't have to coach everyone. Launch a simple starter program for followers who want structure, consistency, and guidance.",
    icon: "star" as const,
  },
  {
    title: "Sell without building an app",
    body: "Create a paid training experience under your brand without hiring developers or managing spreadsheets.",
    icon: "dollar" as const,
  },
];

function LandingForCreators() {
  return (
    <section id="coaching" className={`${SHELL} scroll-mt-20 py-20 sm:py-[100px]`}>
      <div className="mx-auto mb-14 max-w-[680px] text-center">
        <div className="mb-4 text-xs font-bold uppercase tracking-[0.18em] text-[#ff5a1f]">
          FitFo for creators
        </div>
        <h2 className="text-balance text-[clamp(1.75rem,4vw,2.75rem)] font-bold leading-[1.1] tracking-[-0.02em]">
          Start coaching <span className="text-[#ff5a1f]">without starting from zero.</span>
        </h2>
        <p className="text-pretty mt-4 text-base leading-[1.65] text-[#a39b94]">
          FitFo turns your existing fitness content into structured programs your followers can
          actually follow, log, and pay for. No spreadsheets, no custom app, no complicated setup.
        </p>
      </div>
      <div className="mb-[52px] grid gap-5 md:grid-cols-3">
        {CREATOR_FEATURES.map((feature) => (
          <div
            key={feature.title}
            className="rounded-3xl border border-white/10 bg-white/3 px-7 py-8 transition hover:border-[rgba(255,90,31,0.5)]"
          >
            <div className="mb-5 grid h-[42px] w-[42px] place-items-center rounded-xl bg-[rgba(255,90,31,0.14)]">
              {feature.icon === "play" ? (
                <svg width="16" height="16" viewBox="0 0 16 16" fill="#ff5a1f" aria-hidden>
                  <path d="M3 2 L14 8 L3 14 Z" />
                </svg>
              ) : feature.icon === "star" ? (
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
                  <path
                    d="M8 1 L9.8 6.2 L15 8 L9.8 9.8 L8 15 L6.2 9.8 L1 8 L6.2 6.2 Z"
                    fill="#ff5a1f"
                  />
                </svg>
              ) : (
                <span className="text-[17px] font-extrabold text-[#ff5a1f]">$</span>
              )}
            </div>
            <h3 className="mb-2.5 text-lg font-bold">{feature.title}</h3>
            <p className="m-0 text-sm leading-[1.65] text-[#a39b94]">{feature.body}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function LandingTagline() {
  return (
    <section className="border-t border-white/8 px-8 py-20 text-center sm:py-[100px]">
      <h2 className="text-balance text-[clamp(1.75rem,3.5vw,2.375rem)] font-bold tracking-[-0.02em]">
        <Reveal as="span" className="inline-block" variant="scale">
          Creator-led training,
        </Reveal>{" "}
        <Reveal as="span" className="landing-tagline-accent inline-block" delay={140} variant="scale">
          personalized by FitFo.
        </Reveal>
      </h2>
      <Reveal delay={280} className="mt-6">
        <p className="text-pretty mx-auto max-w-[440px] text-base leading-[1.65] text-[#a39b94]">
          Help us build out the community.
        </p>
      </Reveal>
      <Reveal delay={380} className="mt-7">
        <a
          href={INSTAGRAM_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-2.5 rounded-full border border-white/22 bg-white/4 px-7 py-3.5 text-[15px] font-semibold text-[#f5f2ef] no-underline transition hover:border-white/50"
        >
          <InstagramLogo className="h-[18px] w-[18px]" />
          Follow @fitfo.app on Instagram
        </a>
      </Reveal>
    </section>
  );
}

function LandingFooter() {
  return (
    <footer
      id="help"
      className="mt-6 w-full overflow-hidden rounded-t-[32px] border-t border-white/10 bg-white/3"
    >
      <div className={`${SHELL} grid gap-8 py-[60px] md:grid-cols-[1.4fr_1fr_1fr_1fr]`}>
        <div>
          <div className="mb-3.5 flex items-center gap-2">
            <FitFoLogo size={26} />
            <span className="text-base font-extrabold">FitFo</span>
          </div>
          <p className="m-0 text-[13px] leading-[1.6] text-[#8d857e]">
            Creator-led training,
            <br />
            personalized by FitFo.
          </p>
        </div>
        <FooterCol
          title="Product"
          links={[
            { label: "App Store", href: APP_STORE_URL, external: true },
            { label: "Coaches", href: "/coaching" },
          ]}
        />
        <FooterCol
          title="Support"
          links={[
            { label: "Help center", href: "/support" },
            { label: "System status", href: "/status" },
            { label: "FAQ", href: "/support#faq" },
            { label: "Contact", href: "mailto:support@fitfo.app" },
          ]}
        />
        <FooterCol
          title="Legal"
          links={[
            { label: "Privacy", href: "/privacy" },
            { label: "Terms", href: "/terms" },
            { label: "Community Rules", href: "/community-rules" },
            { label: "Refunds", href: "/refund-policy" },
            { label: "Coaching Disclaimer", href: "/coaching-disclaimer" },
          ]}
        />
      </div>
      <div
        className={`${SHELL} flex flex-wrap justify-between gap-3 border-t border-white/8 pb-9 pt-6 text-[12.5px] text-[#8d857e]`}
      >
        <span>© 2026 Vaayu Athletics LLC. All rights reserved.</span>
        <span>
          Questions?{" "}
          <a href="mailto:support@fitfo.app" className="text-[#ff5a1f] no-underline">
            support@fitfo.app
          </a>
        </span>
      </div>
    </footer>
  );
}

function FooterCol({
  title,
  links,
}: {
  title: string;
  links: { label: string; href: string; external?: boolean }[];
}) {
  return (
    <div className="flex flex-col gap-[11px] text-[13.5px]">
      <span className="mb-0.5 text-[11.5px] font-bold uppercase tracking-[0.14em] text-[#ff5a1f]">
        {title}
      </span>
      {links.map((link) =>
        link.external ? (
          <a
            key={link.label}
            href={link.href}
            target="_blank"
            rel="noreferrer"
            className="text-[#a39b94] no-underline transition hover:text-[#f5f2ef]"
          >
            {link.label}
          </a>
        ) : (
          <Link
            key={link.label}
            href={link.href}
            className="text-[#a39b94] no-underline transition hover:text-[#f5f2ef]"
          >
            {link.label}
          </Link>
        ),
      )}
    </div>
  );
}

export function LandingPageContent() {
  return (
    <div
      className="landing-v2 relative min-h-full overflow-hidden bg-[#0b0a09] font-sans text-[#f5f2ef] antialiased"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `
            radial-gradient(1100px 700px at 85% 0%, rgba(255,90,31,0.16), transparent 60%),
            radial-gradient(900px 600px at 10% 30%, rgba(255,90,31,0.06), transparent 60%),
            radial-gradient(1000px 800px at 50% 110%, rgba(255,90,31,0.10), transparent 65%)
          `,
        }}
      />
      <main className="relative">
        <LandingNav />
        <LandingHero />
        <LandingCreatorBoard />
        <LandingForCreators />
        <LandingTagline />
        <LandingFooter />
      </main>
    </div>
  );
}
