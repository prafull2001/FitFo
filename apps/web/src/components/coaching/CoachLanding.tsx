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
  return (
    <main className="flex flex-1 flex-col">
      <section className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-5 py-16 sm:px-8 sm:py-24">
        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
          FitFo for creators
        </p>
        <h1
          className="mt-3 text-[2.5rem] font-bold leading-[1.05] tracking-[-0.04em] text-text-primary sm:text-5xl"
          style={{ fontFamily: "var(--font-display)" }}
        >
          The business layer for fitness creators.
        </h1>
        <p className="mt-5 text-[15px] leading-relaxed text-text-secondary">
          We give fitness creators the coaching business they would never have time
          to build, run it for them, and take a cut while their community drives the
          sales.
        </p>
        <p className="mt-4 text-[15px] leading-relaxed text-text-secondary">
          Every fitness creator already has the audience. FitFo gives them the app,
          product, and monetization engine. You bring the community. We build and run
          the business.
        </p>
        <p className="mt-4 text-[15px] leading-relaxed text-text-muted">
          You post. Fans train in FitFo and buy your programs. Results become proof.
          More fans join. You earn more. You post more.
        </p>
      </section>

      <section id="start-coaching" className="border-t border-border-soft">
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

          <div className="grid gap-5 md:grid-cols-3">
            {CREATOR_FEATURES.map((feature) => (
              <div
                key={feature.title}
                className="rounded-3xl border border-border-soft bg-surface/60 px-7 py-8 transition hover:border-primary/50"
              >
                <div className="mb-5 grid h-[42px] w-[42px] place-items-center rounded-xl bg-primary-soft">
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
