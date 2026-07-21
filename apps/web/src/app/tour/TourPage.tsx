"use client";

import {
  ArrowRight,
  Check,
  CheckCheck,
  Dumbbell,
  Flame,
  Lock,
  MessageCircle,
  RefreshCw,
  Trophy,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";

/**
 * The screen-shareable funnel: hero -> two ways to train (1:1 coaching and
 * the $30 community) -> what's inside -> how the engine adapts -> fake
 * checkout -> handoff into /demo (quiz first). Checkout is a stage prop:
 * nothing is charged, nothing leaves the browser.
 */

const FEATURES = [
  {
    Icon: CheckCheck,
    title: "A daily checklist, not a spreadsheet",
    body: "Workout, check-in, nutrition, cardio. Four taps a day and you always know you did the work.",
  },
  {
    Icon: RefreshCw,
    title: "Programming that adjusts itself",
    body: "Your 30-second check-in feeds an overnight engine. Weight trend, hunger, soreness and sleep move your calories and training one guarded step at a time.",
  },
  {
    Icon: Dumbbell,
    title: "A real set-by-set tracker",
    body: "Every set logged with weight, reps and effort. The plan progresses lift by lift, and backs off before you burn out.",
  },
  {
    Icon: Flame,
    title: "Meals you can actually eat",
    body: "A plan for every slot with one-tap swaps, editable ingredients and room for your own food. Hitting protein stops being a project.",
  },
  {
    Icon: MessageCircle,
    title: "A room that keeps you honest",
    body: "Wins chat, the main room, and form checks reviewed by the coaches. Post the lift, get the fix.",
  },
  {
    Icon: Trophy,
    title: "Challenges with real stakes",
    body: "Monthly challenges and giveaways with entries earned by showing up. Consistency is the whole game.",
  },
];

const STEPS = [
  { n: "01", title: "Take the quiz", body: "Pick Jacob's program, Nuno's, or answer a few questions and get a custom split with your calorie targets." },
  { n: "02", title: "Run the checklist", body: "Train, check in, eat, move. Thirty seconds of honest data a day." },
  { n: "03", title: "Wake up to a better plan", body: "The engine reads your week and adjusts. Miss days and the split reshapes. Grind too hard and it programs the deload for you." },
];

export function TourPage() {
  const checkoutRef = useRef<HTMLDivElement>(null);

  const scrollToCheckout = () =>
    checkoutRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <main className="bg-bg text-text-primary">
      {/* Hero */}
      <section className="relative overflow-hidden px-4 pb-16 pt-20 sm:pt-28">
        <div
          className="pointer-events-none absolute -top-40 left-1/2 h-[480px] w-[720px] -translate-x-1/2 rounded-full opacity-20 blur-3xl"
          style={{ background: "radial-gradient(closest-side, #FF6F22, transparent)" }}
        />
        <div className="relative mx-auto max-w-3xl text-center">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border-soft bg-surface px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-text-secondary">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            Jacob &amp; Nuno on FitFo
          </span>
          <h1 className="mt-5 text-4xl font-bold tracking-tight sm:text-6xl">
            Coaching that runs
            <br />
            <span className="text-primary">even when we sleep.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-text-secondary">
            The same system we use with 1:1 clients, rebuilt as a $30 a month community.
            A daily checklist, programming that adapts to your check-ins, and a room full
            of people doing it with you.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={scrollToCheckout}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-6 py-3.5 text-[15px] font-bold text-black transition-opacity hover:opacity-90"
            >
              Join the community · $30/mo <ArrowRight size={17} />
            </button>
            <Link
              href="/demo"
              className="inline-flex items-center gap-2 rounded-xl border border-border-soft bg-surface px-6 py-3.5 text-[15px] font-bold text-text-primary transition-colors hover:border-primary/50"
            >
              See the app first
            </Link>
          </div>
        </div>
      </section>

      {/* Two ways in */}
      <section className="px-4 py-14">
        <div className="mx-auto max-w-4xl">
          <p className="text-center text-[11px] font-bold uppercase tracking-[2px] text-primary">
            Same coaches, two ways in
          </p>
          <h2 className="mt-2 text-center text-3xl font-bold tracking-tight sm:text-4xl">
            Pick your level of us.
          </h2>

          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {/* 1:1 */}
            <div className="flex flex-col rounded-2xl border border-border-soft bg-surface p-6">
              <p className="text-[11px] font-bold uppercase tracking-[1.5px] text-text-muted">
                The flagship
              </p>
              <h3 className="mt-1 text-2xl font-bold">1:1 Coaching</h3>
              <p className="mt-3 flex-1 text-sm leading-relaxed text-text-secondary">
                Fully custom programming and nutrition, weekly reviews of your check-ins
                and videos, and a direct line to Jacob and Nuno. For people who want us
                in their corner every week. Limited spots, application only.
              </p>
              <ul className="mt-4 flex flex-col gap-2 text-sm text-text-secondary">
                {["Custom program built for you", "Weekly 1:1 check-in reviews", "Direct chat with your coach"].map(
                  (item) => (
                    <li key={item} className="flex items-start gap-2">
                      <Check size={15} className="mt-0.5 shrink-0 text-primary" /> {item}
                    </li>
                  ),
                )}
              </ul>
              <Link
                href="/jacob-and-nuno"
                className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl border border-border-soft px-5 py-3 text-sm font-bold transition-colors hover:border-primary/50"
              >
                Apply for 1:1
              </Link>
            </div>

            {/* Community */}
            <div className="relative flex flex-col rounded-2xl border border-primary/50 bg-surface p-6">
              <span className="absolute -top-3 left-6 rounded-full bg-primary px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-black">
                New
              </span>
              <p className="text-[11px] font-bold uppercase tracking-[1.5px] text-primary">
                The community
              </p>
              <h3 className="mt-1 text-2xl font-bold">
                FitFo Community <span className="text-text-muted">· $30/mo</span>
              </h3>
              <p className="mt-3 flex-1 text-sm leading-relaxed text-text-secondary">
                Our system, automated. The quiz builds your program, your check-ins tune
                it overnight, and the community keeps you showing up. Everything below is
                included, cancel whenever.
              </p>
              <ul className="mt-4 flex flex-col gap-2 text-sm text-text-secondary">
                {[
                  "Adaptive program + nutrition targets",
                  "Wins, community and form-check chats",
                  "Monthly challenges and giveaways",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check size={15} className="mt-0.5 shrink-0 text-primary" /> {item}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={scrollToCheckout}
                className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-bold text-black transition-opacity hover:opacity-90"
              >
                Join for $30/mo <ArrowRight size={15} />
              </button>
            </div>
          </div>

          <p className="mx-auto mt-6 max-w-2xl text-center text-sm leading-relaxed text-text-muted">
            Most people start in the community. When you want eyes on every rep, 1:1 is
            there. Same philosophy, same standards, different amount of us.
          </p>
        </div>
      </section>

      {/* What's inside */}
      <section className="px-4 py-14">
        <div className="mx-auto max-w-4xl">
          <h2 className="text-center text-3xl font-bold tracking-tight sm:text-4xl">
            What $30 actually gets you.
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(({ Icon, title, body }) => (
              <div key={title} className="rounded-2xl border border-border-soft bg-surface p-5">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15">
                  <Icon size={18} className="text-primary" />
                </span>
                <h3 className="mt-3 text-[15px] font-bold">{title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it adapts */}
      <section className="px-4 py-14">
        <div className="mx-auto max-w-3xl">
          <p className="text-center text-[11px] font-bold uppercase tracking-[2px] text-primary">
            The engine
          </p>
          <h2 className="mt-2 text-center text-3xl font-bold tracking-tight sm:text-4xl">
            Thirty seconds in, a better week out.
          </h2>
          <div className="mt-10 flex flex-col gap-4">
            {STEPS.map((step) => (
              <div key={step.n} className="flex gap-4 rounded-2xl border border-border-soft bg-surface p-5">
                <span className="text-2xl font-black text-primary">{step.n}</span>
                <div>
                  <h3 className="text-[15px] font-bold">{step.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-text-secondary">{step.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Checkout */}
      <section ref={checkoutRef} className="px-4 py-16">
        <Checkout />
      </section>

      <footer className="border-t border-border-soft px-4 py-8 text-center text-xs text-text-muted">
        FitFo · Jacob &amp; Nuno&apos;s community · This page is a product walkthrough. No
        payments are processed here.
      </footer>
    </main>
  );
}

/** Stage-prop checkout: looks real, charges nothing, hands off to the quiz. */
function Checkout() {
  const [paid, setPaid] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");

  if (paid) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-border-soft bg-surface p-8 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#31C48D]">
          <Check size={30} strokeWidth={3} className="text-black" />
        </span>
        <h2 className="mt-4 text-2xl font-bold">You&apos;re in.</h2>
        <p className="mt-2 text-sm leading-relaxed text-text-secondary">
          Welcome to the community{name.trim() ? `, ${name.trim().split(" ")[0]}` : ""}. Next
          up: a two-minute quiz so the system can build your program and targets.
        </p>
        <Link
          href="/demo"
          className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3.5 text-[15px] font-bold text-black transition-opacity hover:opacity-90"
        >
          Set up my plan <ArrowRight size={16} />
        </Link>
        <p className="mt-3 text-[11px] text-text-muted">Demo checkout. Nothing was charged.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md">
      <h2 className="text-center text-3xl font-bold tracking-tight">Join the community</h2>
      <div className="mt-8 rounded-2xl border border-border-soft bg-surface p-6">
        {/* Order summary */}
        <div className="flex items-center justify-between border-b border-border-soft pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15">
              <Users size={18} className="text-primary" />
            </span>
            <div>
              <p className="text-sm font-bold">FitFo Community</p>
              <p className="text-xs text-text-muted">Jacob &amp; Nuno · monthly, cancel anytime</p>
            </div>
          </div>
          <p className="text-lg font-black">$30</p>
        </div>

        <div className="mt-4 flex flex-col gap-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Full name"
            className="w-full rounded-xl border border-border-soft bg-bg px-3.5 py-3 text-sm font-medium outline-none placeholder:text-text-muted focus:border-primary/60"
          />
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Email"
            inputMode="email"
            className="w-full rounded-xl border border-border-soft bg-bg px-3.5 py-3 text-sm font-medium outline-none placeholder:text-text-muted focus:border-primary/60"
          />
          <input
            defaultValue="4242 4242 4242 4242"
            readOnly
            aria-label="Card number (demo)"
            className="w-full rounded-xl border border-border-soft bg-bg px-3.5 py-3 text-sm font-medium text-text-muted outline-none"
          />
          <div className="flex gap-3">
            <input
              defaultValue="12 / 28"
              readOnly
              aria-label="Expiry (demo)"
              className="w-full rounded-xl border border-border-soft bg-bg px-3.5 py-3 text-sm font-medium text-text-muted outline-none"
            />
            <input
              defaultValue="424"
              readOnly
              aria-label="CVC (demo)"
              className="w-full rounded-xl border border-border-soft bg-bg px-3.5 py-3 text-sm font-medium text-text-muted outline-none"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => setPaid(true)}
          className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3.5 text-[15px] font-bold text-black transition-opacity hover:opacity-90"
        >
          <Lock size={15} /> Complete purchase · $30/mo
        </button>
        <p className="mt-3 text-center text-[11px] leading-relaxed text-text-muted">
          Demo checkout for the walkthrough. The card is a test number and no payment is
          processed.
        </p>
      </div>
    </div>
  );
}
