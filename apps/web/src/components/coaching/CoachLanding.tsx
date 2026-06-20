import Link from "next/link";
import { ArrowRight, Smartphone, UserRound, Video } from "lucide-react";

const BENEFIT_CARDS = [
  {
    icon: Video,
    title: "Turn content into programs",
    description:
      "Use the workouts you already post. Fitfo helps turn your videos and routines into a real training plan.",
  },
  {
    icon: UserRound,
    title: "Start with beginners",
    description:
      "You don't have to coach everyone. Launch a simple starter program for followers who want structure, consistency, and guidance.",
  },
  {
    icon: Smartphone,
    title: "Sell without building an app",
    description:
      "Create a paid training experience under your brand without hiring developers or managing spreadsheets.",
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
        className="border-t border-border-soft bg-surface/40 py-16 sm:py-24"
      >
        <div className="mx-auto w-full max-w-6xl px-5 sm:px-8">
          <div className="mx-auto max-w-3xl text-center">
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
              Start small
            </p>
            <h2
              className="mt-3 text-[clamp(1.75rem,4vw,2.75rem)] font-bold leading-[1.08] tracking-[-0.04em] text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Start coaching without starting from zero.
            </h2>
            <p className="mt-5 text-[15px] leading-relaxed text-text-secondary sm:text-base">
              Fitfo turns your existing fitness content into structured programs your
              followers can actually follow, log, and pay for — no spreadsheets, no
              custom app, no complicated setup.
            </p>
            <p className="mt-4 text-[14px] leading-relaxed text-text-muted">
              You don&apos;t need to be a full-time coach. Start by helping the people
              who already follow you train like you.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-5">
            {BENEFIT_CARDS.map((card) => (
              <article
                key={card.title}
                className="rounded-2xl border border-border-soft bg-surface-muted/80 p-6 transition-colors hover:border-primary/25"
              >
                <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft text-primary">
                  <card.icon className="h-5 w-5" strokeWidth={2} aria-hidden />
                </div>
                <h3 className="text-[17px] font-bold tracking-[-0.02em] text-text-primary">
                  {card.title}
                </h3>
                <p className="mt-2 text-[14px] leading-relaxed text-text-secondary">
                  {card.description}
                </p>
              </article>
            ))}
          </div>

          <p className="mx-auto mt-10 max-w-2xl text-center text-[15px] leading-relaxed text-text-secondary">
            Most creators already have people asking for their workouts. Fitfo gives you
            the structure to help them without pretending to be a 24/7 personal trainer.
            Start with one program, one audience, and one simple offer.
          </p>

          <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row sm:gap-4">
            <Link
              href="/coaching/dashboard"
              className="group inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 text-[15px] font-bold text-black transition hover:bg-primary-bright sm:w-auto"
            >
              Launch your first program
              <ArrowRight
                className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                strokeWidth={2.5}
                aria-hidden
              />
            </Link>
            <Link
              href="/#team"
              className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border border-border bg-surface-muted px-6 text-[15px] font-semibold text-text-primary transition hover:border-primary/35 hover:bg-surface-raised sm:w-auto"
            >
              See how creators use Fitfo
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
