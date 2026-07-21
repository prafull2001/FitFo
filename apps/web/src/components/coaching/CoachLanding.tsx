import Image from "next/image";
import Link from "next/link";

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
] as const;

const DASHBOARD_SHOTS = [
  {
    src: "/assets/coaching/coach-dashboard-1.png",
    alt: "Creator Brain — train FitFo on your TikTok content",
    label: "Creator Brain",
  },
  {
    src: "/assets/coaching/coach-dashboard-2.png",
    alt: "Coach inbox with suggested replies and client context",
    label: "Inbox",
  },
  {
    src: "/assets/coaching/coach-dashboard-3.png",
    alt: "Program editor with workouts, cardio, and nutrition steps",
    label: "Programs",
  },
  {
    src: "/assets/coaching/coach-dashboard-4.png",
    alt: "Client profile with plan, check-ins, and call actions",
    label: "Clients",
  },
  {
    src: "/assets/coaching/coach-dashboard-5.png",
    alt: "One-tap client call with live stats and nutrition targets",
    label: "Calls",
  },
  {
    src: "/assets/coaching/coach-dashboard-6.png",
    alt: "Live studio to go live with your coaching community",
    label: "Live",
  },
] as const;

function FeatureIcon({ icon }: { icon: (typeof CREATOR_FEATURES)[number]["icon"] }) {
  if (icon === "play") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden className="text-primary">
        <path d="M3 2 L14 8 L3 14 Z" />
      </svg>
    );
  }
  if (icon === "star") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
        <path
          d="M8 1 L9.8 6.2 L15 8 L9.8 9.8 L8 15 L6.2 9.8 L1 8 L6.2 6.2 Z"
          fill="currentColor"
          className="text-primary"
        />
      </svg>
    );
  }
  return <span className="text-[17px] font-extrabold text-primary">$</span>;
}

export function CoachLanding() {
  const heroShot = DASHBOARD_SHOTS[1];

  return (
    <main className="flex flex-1 flex-col">
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_80%_60%_at_50%_-10%,rgba(255,111,34,0.18),transparent_55%)]" />
        <div className="relative mx-auto w-full max-w-6xl px-5 pb-10 pt-14 sm:px-8 sm:pb-14 sm:pt-20">
          <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
            FitFo
          </p>
          <h1
            className="mt-3 max-w-3xl text-[clamp(2.4rem,6vw,3.75rem)] font-bold leading-[1.02] tracking-[-0.04em] text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            The business layer for fitness creators.
          </h1>
          <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-text-secondary sm:text-base">
            App, programs, inbox, and live. Run under your brand while your community
            drives the sales.
          </p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href="/coaching/apply"
              className="inline-flex min-h-[48px] items-center justify-center rounded-lg bg-primary px-6 text-[15px] font-bold text-black transition hover:bg-primary-bright"
            >
              Apply to bring your community
            </Link>
            <Link
              href="/coaching/join"
              className="text-[14px] font-medium text-text-secondary underline-offset-4 transition hover:text-text-primary hover:underline"
            >
              Already invited? Claim your username
            </Link>
          </div>
        </div>

        <div className="relative w-full border-y border-border-soft/80 bg-black/40">
          <div className="relative h-[min(42vh,420px)] w-full overflow-hidden sm:h-[min(48vh,480px)]">
            <Image
              src={heroShot.src}
              alt={heroShot.alt}
              fill
              priority
              className="object-cover object-top"
              sizes="100vw"
            />
          </div>
        </div>
      </section>

      <section className="border-b border-border-soft">
        <div className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-8 sm:py-20">
          <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
            Coach dashboard
          </p>
          <h2
            className="mt-3 max-w-2xl text-[clamp(1.6rem,3.5vw,2.4rem)] font-bold leading-tight tracking-[-0.02em] text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Everything you need to coach — in one place.
          </h2>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-text-secondary">
            Brain, inbox, programs, clients, calls, and live. Built for creators who
            already have the audience.
          </p>

          <div className="-mx-5 mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 sm:-mx-8 sm:px-8 [scrollbar-width:thin]">
            {DASHBOARD_SHOTS.map((shot) => (
              <figure
                key={shot.src}
                className="w-[min(88vw,520px)] shrink-0 snap-start sm:w-[480px]"
              >
                <div className="overflow-hidden rounded-2xl border border-border-soft bg-black/50 shadow-[0_24px_60px_-28px_rgba(0,0,0,0.85)]">
                  <Image
                    src={shot.src}
                    alt={shot.alt}
                    width={1200}
                    height={750}
                    className="h-auto w-full object-cover object-top"
                    sizes="(max-width: 640px) 88vw, 480px"
                  />
                </div>
                <figcaption className="mt-3 text-[13px] font-semibold text-text-muted">
                  {shot.label}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      </section>

      <section id="start-coaching">
        <div className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-8 sm:py-24">
          <div className="mx-auto mb-14 max-w-[680px] text-center">
            <p className="mb-4 text-xs font-bold uppercase tracking-[0.18em] text-primary">
              FitFo for creators
            </p>
            <h2
              className="text-balance text-[clamp(1.75rem,4vw,2.75rem)] font-bold leading-[1.1] tracking-[-0.02em] text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Start coaching <span className="text-primary">without starting from zero.</span>
            </h2>
            <p className="text-pretty mt-4 text-base leading-[1.65] text-text-secondary">
              FitFo turns your existing fitness content into structured programs your followers can
              actually follow, log, and pay for. No spreadsheets, no custom app, no complicated setup.
            </p>
          </div>

          <div className="grid gap-8 md:grid-cols-3 md:gap-10">
            {CREATOR_FEATURES.map((feature) => (
              <div key={feature.title}>
                <div className="mb-4 grid h-[42px] w-[42px] place-items-center rounded-xl bg-primary-soft">
                  <FeatureIcon icon={feature.icon} />
                </div>
                <h3 className="mb-2.5 text-lg font-bold text-text-primary">{feature.title}</h3>
                <p className="m-0 text-sm leading-[1.65] text-text-secondary">{feature.body}</p>
              </div>
            ))}
          </div>

          <div className="mt-12 flex flex-col items-center gap-3 sm:flex-row sm:justify-center sm:gap-5">
            <Link
              href="/coaching/apply"
              className="inline-flex min-h-[48px] items-center justify-center rounded-lg bg-primary px-6 text-[15px] font-bold text-black transition hover:bg-primary-bright"
            >
              Apply to bring your community
            </Link>
            <Link
              href="/coaching/join"
              className="text-[14px] font-medium text-text-secondary underline-offset-4 transition hover:text-text-primary hover:underline"
            >
              Already invited? Claim your username
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
