import type { Metadata } from "next";

import { getCoachingAppUrl } from "@/lib/coachingAppUrl";

export const metadata: Metadata = {
  title: "Coaching dashboard",
  robots: { index: false, follow: false },
};

export default function CoachingDashboardPage() {
  const coachingUrl = getCoachingAppUrl();

  if (!coachingUrl) {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-2xl flex-col justify-center gap-4 px-6 py-16">
        <h1
          className="text-3xl font-bold text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Coaching dashboard
        </h1>
        <p className="text-text-secondary">
          Set{" "}
          <code className="rounded bg-surface-muted px-1.5 py-0.5 text-sm text-primary-soft-text">
            NEXT_PUBLIC_COACHING_APP_URL
          </code>{" "}
          in{" "}
          <code className="rounded bg-surface-muted px-1.5 py-0.5 text-sm">
            apps/web/.env.local
          </code>{" "}
          to the deployed coaching app origin, or run the local coaching server
          on port 3456 while developing.
        </p>
        <p className="text-sm text-text-muted">
          Local dev:{" "}
          <code className="rounded bg-surface-muted px-1.5 py-0.5 text-sm">
            pnpm --dir apps/coaching/app dev
          </code>
        </p>
      </main>
    );
  }

  return (
    <main className="flex h-dvh flex-col bg-black">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border-soft bg-surface px-4 py-3 sm:px-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            Fitfo coaching
          </p>
          <h1
            className="text-lg font-bold text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Coach dashboard
          </h1>
        </div>
        <a
          href={coachingUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="shrink-0 rounded-full border border-border-soft bg-surface-raised px-4 py-2 text-xs font-semibold text-text-primary transition-colors hover:border-primary/40 hover:text-primary"
        >
          Open in new tab
        </a>
      </header>
      <iframe
        title="Coaching dashboard"
        src={coachingUrl}
        className="min-h-0 flex-1 border-0"
        sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-downloads"
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </main>
  );
}
