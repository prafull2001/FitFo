import Link from "next/link";

const POINTS = [
  {
    label: "Turn content into programs",
    body: "Use the workouts you already post. Fitfo helps turn your videos and routines into a real training plan.",
  },
  {
    label: "Start with beginners",
    body: "You don't have to coach everyone. Launch a simple starter program for followers who want structure, consistency, and guidance.",
  },
  {
    label: "Sell without building an app",
    body: "Create a paid training experience under your brand without hiring developers or managing spreadsheets.",
  },
] as const;

export function CoachLanding() {
  return (
    <main className="flex flex-1 flex-col">
      <section className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-5 py-16 sm:px-8 sm:py-24">
        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
          Fitfo for creators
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
          Every fitness creator already has the audience. Fitfo gives them the app,
          product, and monetization engine. You bring the community. We build and run
          the business.
        </p>
        <p className="mt-4 text-[15px] leading-relaxed text-text-muted">
          You post. Fans train in Fitfo and buy your programs. Results become proof.
          More fans join. You earn more. You post more.
        </p>
      </section>

      <section
        id="start-coaching"
        className="border-t border-border-soft"
      >
        <div className="mx-auto w-full max-w-2xl px-5 py-16 sm:px-8 sm:py-24">
          <h2
            className="text-[clamp(1.65rem,4vw,2.35rem)] font-bold leading-[1.1] tracking-[-0.04em] text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Start coaching without starting from zero.
          </h2>
          <p className="mt-5 text-[15px] leading-relaxed text-text-secondary">
            Fitfo turns your existing fitness content into structured programs your
            followers can actually follow, log, and pay for. No spreadsheets, no
            custom app, no complicated setup.
          </p>
          <p className="mt-4 text-[15px] leading-relaxed text-text-muted">
            You don&apos;t need to be a full-time coach. Start by helping the people
            who already follow you train like you.
          </p>

          <ol className="mt-10 space-y-0">
            {POINTS.map((point, index) => (
              <li
                key={point.label}
                className={
                  index === 0
                    ? "border-t border-border-soft py-6"
                    : "border-t border-border-soft py-6 last:pb-0"
                }
              >
                <p className="text-[15px] font-semibold text-text-primary">
                  {point.label}
                </p>
                <p className="mt-1.5 text-[15px] leading-relaxed text-text-secondary">
                  {point.body}
                </p>
              </li>
            ))}
          </ol>

          <p className="mt-8 text-[15px] leading-relaxed text-text-secondary">
            Most creators already have people asking for their workouts. Fitfo gives you
            the structure to help them without pretending to be a 24/7 personal trainer.
            Start with one program, one audience, and one simple offer.
          </p>

          <div className="mt-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
            <Link
              href="/coaching/dashboard"
              className="inline-flex min-h-[48px] items-center justify-center rounded-lg bg-primary px-5 text-[15px] font-bold text-black transition hover:bg-primary-bright"
            >
              Launch your first program
            </Link>
            <Link
              href="/#team"
              className="text-[14px] font-medium text-text-secondary underline-offset-4 transition hover:text-text-primary hover:underline"
            >
              See how creators use Fitfo
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
