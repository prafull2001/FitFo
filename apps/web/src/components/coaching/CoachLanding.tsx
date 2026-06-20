import Link from "next/link";
import { CalendarDays, LineChart, Users } from "lucide-react";

const FEATURES = [
  {
    icon: Users,
    title: "Client roster",
    body: "See who's active, who needs a nudge, and open any client in one click.",
  },
  {
    icon: CalendarDays,
    title: "Programs & sessions",
    body: "Build training blocks and keep upcoming sessions in one place.",
  },
  {
    icon: LineChart,
    title: "Progress at a glance",
    body: "Check-ins, adherence, and flags without digging through spreadsheets.",
  },
] as const;

export function CoachLanding() {
  return (
    <main className="relative flex flex-1 flex-col">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,90,20,0.09),transparent_55%)]" />

      <div className="relative mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-5 py-16 sm:px-8 sm:py-20">
        <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-primary">
          FitFo coaching
        </p>
        <h1
          className="mt-3 max-w-2xl text-4xl font-bold tracking-tight text-text-primary sm:text-5xl"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Your coaching dashboard, in one clean place.
        </h1>
        <p className="mt-4 max-w-xl text-base leading-relaxed text-text-secondary sm:text-lg">
          Manage clients, programs, and check-ins from a dashboard built for
          coaches—not a consumer fitness app.
        </p>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          <Link
            href="/coaching/dashboard"
            className="inline-flex rounded-xl bg-primary px-6 py-3 text-sm font-bold text-black transition hover:bg-primary-bright"
          >
            Sign in to dashboard
          </Link>
          <Link
            href="/support"
            className="inline-flex rounded-xl border border-border-soft px-6 py-3 text-sm font-semibold text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
          >
            Get help
          </Link>
        </div>

        <section className="mt-14 grid gap-4 sm:grid-cols-3">
          {FEATURES.map((feature) => {
            const Icon = feature.icon;
            return (
              <div
                key={feature.title}
                className="rounded-2xl border border-border-soft bg-surface/80 p-5 backdrop-blur-sm"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-soft text-primary">
                  <Icon size={18} />
                </div>
                <h2 className="mt-4 text-sm font-bold text-text-primary">{feature.title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-text-muted">{feature.body}</p>
              </div>
            );
          })}
        </section>
      </div>

      <footer className="relative border-t border-border-soft px-5 py-5 sm:px-8">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 text-xs text-text-muted">
          <p>For FitFo coaches only.</p>
          <Link href="/" className="transition hover:text-text-primary">
            ← Back to FitFo app
          </Link>
        </div>
      </footer>
    </main>
  );
}
