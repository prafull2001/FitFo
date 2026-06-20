import { CalendarCheck, Dumbbell, Users } from "lucide-react";

const FEATURES = [
  {
    icon: Users,
    title: "Clients",
    body: "See who's active, who needs a nudge, and link app accounts.",
  },
  {
    icon: Dumbbell,
    title: "Programs",
    body: "Build templates, assign plans, and publish in a few clicks.",
  },
  {
    icon: CalendarCheck,
    title: "Check-ins",
    body: "Track adherence and weekly progress without chasing spreadsheets.",
  },
] as const;

export function CoachLanding() {
  return (
    <main className="relative flex flex-1 flex-col overflow-hidden">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,90,20,0.08),transparent_55%)]" />

      <div className="relative mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-5 py-16 sm:px-8 sm:py-24">
        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-primary">
          Fitfo coaching
        </p>
        <h1
          className="mt-3 max-w-xl text-[2.5rem] font-bold leading-[1.05] tracking-[-0.04em] text-text-primary sm:text-5xl"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Your roster, programs, and check-ins in one place.
        </h1>
        <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-text-secondary">
          The coach dashboard for FitFo. Manage clients, write programs, and see
          who&apos;s on track — athletes see their plan in the app.
        </p>

        <div className="mt-10 grid gap-3 sm:grid-cols-3">
          {FEATURES.map((feature) => {
            const Icon = feature.icon;
            return (
              <div
                key={feature.title}
                className="rounded-2xl border border-border-soft bg-surface/80 p-4 backdrop-blur-sm"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
                  <Icon size={18} strokeWidth={2} />
                </span>
                <p className="mt-3 text-sm font-semibold text-text-primary">{feature.title}</p>
                <p className="mt-1 text-[13px] leading-relaxed text-text-muted">
                  {feature.body}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}
