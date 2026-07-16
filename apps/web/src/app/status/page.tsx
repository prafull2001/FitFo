import type { Metadata } from "next";
import Link from "next/link";

import { Footer } from "@/components/site/Footer";
import { Nav } from "@/components/site/Nav";
import {
  STATUS_INCIDENTS,
  STATUS_PAGE_META,
  type IncidentLifecycle,
  type ServiceStatus,
  type StatusIncident,
} from "@/content/systemStatus";
import {
  formatIncidentStatus,
  formatStatusLabel,
  formatStatusTimestamp,
  resolveSystemComponents,
  worstStatus,
  type ResolvedComponent,
} from "@/lib/systemHealth";
import { ErrorReportHourlyChart } from "@/components/status/ErrorReportHourlyChart";

export const metadata: Metadata = {
  title: "System Status",
  description:
    "Live Fitfo system status: mobile app, API, video imports, sign-in, subscriptions, and known issues we are fixing.",
  alternates: {
    canonical: "/status",
  },
};

export const revalidate = 60;

export default async function StatusPage() {
  const { components, publicStatus } = await resolveSystemComponents();
  const manualOverall = worstStatus(components.map((component) => component.status));
  const overallStatus = publicStatus?.overall_status
    ? worstStatus([manualOverall, publicStatus.overall_status])
    : manualOverall;
  const activeIncidents = STATUS_INCIDENTS.filter(
    (incident) => incident.status !== "resolved",
  );
  const resolvedIncidents = STATUS_INCIDENTS.filter(
    (incident) => incident.status === "resolved",
  );

  return (
    <>
      <Nav />
      <main className="flex flex-1 flex-col">
        <section className="relative overflow-hidden">
          <div className="mx-auto max-w-4xl px-5 pb-20 pt-20 sm:px-8 sm:pb-24 sm:pt-28">
            <p
              className="text-[10px] font-black uppercase tracking-[0.3em] text-[var(--primary-bright)]"
              style={{ fontFamily: "var(--font-sans)" }}
            >
              System status
            </p>
            <h1
              className="mt-3 text-4xl font-bold leading-[1.02] tracking-[-0.03em] sm:text-5xl text-balance"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Is Fitfo <span className="text-[var(--primary)]">up</span>?
            </h1>
            <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-[var(--text-secondary)] text-pretty sm:text-base">
              Current health across the app, API, imports, and billing. When we
              are fixing something, you will see it here with updates as we
              ship patches.
            </p>

            <OverallStatusBanner
              status={overallStatus}
              score={publicStatus?.health_score?.score}
            />

            <p className="mt-4 text-[12px] text-[var(--text-muted)]">
              Page reviewed{" "}
              {formatStatusTimestamp(STATUS_PAGE_META.lastReviewedAt)}
            </p>
          </div>
        </section>

        {publicStatus?.error_buckets?.length ? (
          <section className="border-t border-[var(--border-soft)]">
            <div className="mx-auto max-w-4xl px-5 py-14 sm:px-8 sm:py-16">
              <SectionHeading
                eyebrow="Reports"
                title="App error reports over time"
                body="Each bar is one hour (UTC). Spikes here can move the mobile app status above."
              />
              <ErrorReportHourlyChart
                buckets={publicStatus.error_buckets}
                totals={publicStatus.error_totals}
              />
            </div>
          </section>
        ) : null}

        <section className="border-t border-[var(--border-soft)]">
          <div className="mx-auto max-w-4xl px-5 py-14 sm:px-8 sm:py-16">
            <SectionHeading
              eyebrow="Services"
              title="Component status"
              body="Each part of Fitfo listed separately so you can see what is affected."
            />
            <div className="mt-8 divide-y divide-[var(--border-soft)] rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)]">
              {components.map((component) => (
                <ComponentRow key={component.id} component={component} />
              ))}
            </div>
          </div>
        </section>

        <section className="border-t border-[var(--border-soft)]">
          <div className="mx-auto max-w-4xl px-5 py-14 sm:px-8 sm:py-16">
            <SectionHeading
              eyebrow="Incidents"
              title="Active issues & fixes in progress"
              body="When something is broken or we are rolling out a fix, updates land here."
            />

            {activeIncidents.length === 0 ? (
              <div className="mt-8 rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] px-6 py-8 sm:px-8">
                <p className="text-[15px] text-[var(--text-secondary)]">
                  No active incidents right now. If something feels off, email{" "}
                  <a
                    href={`mailto:${STATUS_PAGE_META.supportEmail}`}
                    className="text-[var(--primary-bright)] underline underline-offset-2"
                  >
                    {STATUS_PAGE_META.supportEmail}
                  </a>{" "}
                  and we will post an update here.
                </p>
              </div>
            ) : (
              <div className="mt-8 space-y-5">
                {activeIncidents.map((incident) => (
                  <IncidentCard key={incident.id} incident={incident} />
                ))}
              </div>
            )}

            {resolvedIncidents.length > 0 ? (
              <div className="mt-10">
                <h3 className="text-sm font-bold uppercase tracking-[0.2em] text-[var(--text-muted)]">
                  Recently resolved
                </h3>
                <div className="mt-4 space-y-4">
                  {resolvedIncidents.map((incident) => (
                    <IncidentCard key={incident.id} incident={incident} compact />
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </section>

        <section className="border-t border-[var(--border-soft)]">
          <div className="mx-auto max-w-4xl px-5 py-14 sm:px-8 sm:py-16">
            <SectionHeading
              eyebrow="Need help?"
              title="Still stuck?"
              body="Status covers platform-wide issues. Account-specific problems are faster through support."
            />
            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              <HelpCard
                title="Help center"
                body="FAQ for imports, billing, account deletion, and common app issues."
                href="/support"
                cta="Open support"
              />
              <HelpCard
                title="Email us"
                body="Best when your issue is unique to your account or a specific workout."
                href={`mailto:${STATUS_PAGE_META.supportEmail}`}
                cta={STATUS_PAGE_META.supportEmail}
              />
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}

function SectionHeading({
  eyebrow,
  title,
  body,
}: {
  eyebrow: string;
  title: string;
  body: string;
}) {
  return (
    <div>
      <p
        className="text-[10px] font-black uppercase tracking-[0.3em] text-[var(--primary-bright)]"
        style={{ fontFamily: "var(--font-sans)" }}
      >
        {eyebrow}
      </p>
      <h2
        className="mt-2 text-2xl font-bold tracking-[-0.02em] sm:text-3xl"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {title}
      </h2>
      <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[var(--text-secondary)]">
        {body}
      </p>
    </div>
  );
}

function OverallStatusBanner({
  status,
  score,
}: {
  status: ServiceStatus;
  score?: number;
}) {
  const copy = getOverallCopy(status);
  const displayedScore = Number.isFinite(score)
    ? Number(score)
    : fallbackHealthScore(status);

  return (
    <div
      className={`mt-10 rounded-3xl border px-6 py-5 sm:px-7 ${copy.panelClass}`}
    >
      <div className="flex items-start gap-4">
        <StatusDot status={status} large />
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-white/55">
            Overall status
          </p>
          <p
            className="mt-1 text-2xl font-bold tracking-[-0.02em] sm:text-[1.7rem]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {copy.headline}
          </p>
          <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-white/72">
            {copy.body}
          </p>
        </div>
        <p
          className="shrink-0 pt-0.5 text-[10px] font-medium tabular-nums tracking-wide text-white/45"
          title="24-hour health score based on API reliability, successful logins, workout and nutrition logging, and reported app errors."
        >
          Health <span className="text-white/65">{displayedScore.toFixed(1)}/10</span>
        </p>
      </div>
    </div>
  );
}

function fallbackHealthScore(status: ServiceStatus): number {
  switch (status) {
    case "operational":
      return 9.8;
    case "maintenance":
      return 8.8;
    case "degraded":
      return 7.9;
    case "outage":
      return 3.0;
  }
}

function getOverallCopy(status: ServiceStatus): {
  headline: string;
  body: string;
  panelClass: string;
} {
  switch (status) {
    case "operational":
      return {
        headline: "All systems operational",
        body: "Fitfo is running normally. If your issue is not listed below, check support or email us.",
        panelClass:
          "border-emerald-500/25 bg-emerald-500/[0.08]",
      };
    case "degraded":
      return {
        headline: "Some systems degraded",
        body: "Core features work but one or more services are slow or partial. See details below.",
        panelClass:
          "border-amber-500/25 bg-amber-500/[0.08]",
      };
    case "outage":
      return {
        headline: "Major outage in progress",
        body: "We are actively working on fixes. Please be patient while we get everything back up. Follow incident updates below for the latest.",
        panelClass:
          "border-red-500/30 bg-red-500/[0.1]",
      };
    case "maintenance":
      return {
        headline: "Scheduled maintenance",
        body: "We are upgrading infrastructure. Some features may be briefly unavailable.",
        panelClass:
          "border-sky-500/25 bg-sky-500/[0.08]",
      };
  }
}

function ComponentRow({ component }: { component: ResolvedComponent }) {
  return (
    <div className="flex flex-col gap-3 px-6 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-7">
      <div className="min-w-0">
        <p className="text-[15px] font-semibold text-[var(--text-primary)]">
          {component.name}
        </p>
        <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {component.description}
        </p>
      </div>
      <StatusPill status={component.status} />
    </div>
  );
}

function IncidentCard({
  incident,
  compact = false,
}: {
  incident: StatusIncident;
  compact?: boolean;
}) {
  const sortedUpdates = [...incident.updates].sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
  );

  return (
    <article className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-6 sm:p-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[var(--text-muted)]">
            {formatStatusTimestamp(incident.startedAt)}
            {incident.resolvedAt
              ? ` → ${formatStatusTimestamp(incident.resolvedAt)}`
              : null}
          </p>
          <h3 className="mt-2 text-xl font-bold tracking-[-0.02em] text-[var(--text-primary)]">
            {incident.title}
          </h3>
        </div>
        <div className="flex flex-wrap gap-2">
          <LifecyclePill status={incident.status} />
          <StatusPill status={incident.impact} />
        </div>
      </div>

      {!compact ? (
        <ul className="mt-6 space-y-4 border-t border-[var(--border-soft)] pt-5">
          {sortedUpdates.map((update) => (
            <li key={`${incident.id}-${update.at}`} className="flex gap-4">
              <div className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[var(--primary)]" />
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">
                  {formatStatusTimestamp(update.at)}
                </p>
                <p className="mt-1 text-[14px] leading-relaxed text-[var(--text-secondary)]">
                  {update.message}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-[14px] leading-relaxed text-[var(--text-secondary)]">
          {sortedUpdates[0]?.message}
        </p>
      )}
    </article>
  );
}

function HelpCard({
  title,
  body,
  href,
  cta,
}: {
  title: string;
  body: string;
  href: string;
  cta: string;
}) {
  const external = href.startsWith("mailto:");

  return (
    <div className="rounded-3xl border border-[var(--border-soft)] bg-[var(--surface)] p-6">
      <h3 className="text-lg font-bold text-[var(--text-primary)]">{title}</h3>
      <p className="mt-2 text-[14px] leading-relaxed text-[var(--text-secondary)]">
        {body}
      </p>
      {external ? (
        <a
          href={href}
          className="mt-4 inline-flex text-[14px] font-semibold text-[var(--primary-bright)] underline underline-offset-2"
        >
          {cta}
        </a>
      ) : (
        <Link
          href={href}
          className="mt-4 inline-flex text-[14px] font-semibold text-[var(--primary-bright)] underline underline-offset-2"
        >
          {cta}
        </Link>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: ServiceStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em] ${statusPillClass(status)}`}
    >
      <StatusDot status={status} />
      {formatStatusLabel(status)}
    </span>
  );
}

function LifecyclePill({ status }: { status: IncidentLifecycle }) {
  return (
    <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--text-secondary)]">
      {formatIncidentStatus(status)}
    </span>
  );
}

function StatusDot({
  status,
  large = false,
}: {
  status: ServiceStatus;
  large?: boolean;
}) {
  const size = large ? "h-3.5 w-3.5" : "h-2 w-2";
  const color = statusDotColor(status);
  const pulse = status === "operational" ? "pulse-dot" : "";

  return (
    <span
      aria-hidden
      className={`inline-block shrink-0 rounded-full ${size} ${color} ${pulse}`}
    />
  );
}

function statusDotColor(status: ServiceStatus): string {
  switch (status) {
    case "operational":
      return "bg-emerald-400";
    case "degraded":
      return "bg-amber-400";
    case "outage":
      return "bg-red-400";
    case "maintenance":
      return "bg-sky-400";
  }
}

function statusPillClass(status: ServiceStatus): string {
  switch (status) {
    case "operational":
      return "border-emerald-500/25 bg-emerald-500/10 text-emerald-300";
    case "degraded":
      return "border-amber-500/25 bg-amber-500/10 text-amber-200";
    case "outage":
      return "border-red-500/30 bg-red-500/10 text-red-200";
    case "maintenance":
      return "border-sky-500/25 bg-sky-500/10 text-sky-200";
  }
}
