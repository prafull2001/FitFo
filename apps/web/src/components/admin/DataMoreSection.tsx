"use client";

import Link from "next/link";

import {
  AnalyticsEmbedPanel,
  resolvePosthogEmbedUrl,
  resolveShotEmbedUrl,
} from "@/components/admin/AnalyticsEmbedPanel";
import {
  APP_STORE_ID,
  APP_STORE_URL,
} from "@/lib/siteUrls";
import { isHttpsUrl } from "@/lib/embedUrl";

function ExternalTile({
  href,
  title,
  description,
}: {
  href: string;
  title: string;
  description: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className="group rounded-2xl border border-border bg-surface-muted/80 p-5 transition-colors hover:border-primary/35 hover:bg-surface-raised"
    >
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
        Open
      </p>
      <p
        className="mt-2 text-lg font-bold text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {title}
        <span className="ml-1 inline-block text-primary transition-transform group-hover:translate-x-0.5">
          →
        </span>
      </p>
      <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
        {description}
      </p>
    </a>
  );
}

function InternalTile({
  href,
  title,
  description,
}: {
  href: string;
  title: string;
  description: string;
}) {
  return (
    <Link
      href={href}
      className="group rounded-2xl border border-border bg-surface-muted/80 p-5 transition-colors hover:border-primary/35 hover:bg-surface-raised"
    >
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
        Admin
      </p>
      <p
        className="mt-2 text-lg font-bold text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {title}
        <span className="ml-1 inline-block text-primary transition-transform group-hover:translate-x-0.5">
          →
        </span>
      </p>
      <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
        {description}
      </p>
    </Link>
  );
}

export function DataMoreSection() {
  const shotEmbed = resolveShotEmbedUrl();
  const shotOpen = process.env.NEXT_PUBLIC_SHOT_DASHBOARD_URL?.trim() ?? "";
  const posthogOpen = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_URL?.trim() ?? "";
  const expoOpen = process.env.NEXT_PUBLIC_EXPO_PROJECT_URL?.trim() ?? "";
  const ascMetrics = `https://appstoreconnect.apple.com/apps/${APP_STORE_ID}/distribution/metrics`;

  return (
    <section
      id="data-more"
      className="scroll-mt-24 space-y-8 rounded-2xl border border-border bg-surface/40 p-5 sm:p-6"
    >
      <div>
        <h2
          className="text-lg font-bold text-text-primary"
          style={{ fontFamily: "var(--font-display)" }}
        >
          More data &amp; tools
        </h2>
        <p className="mt-1 text-sm text-text-secondary">
          Deep dives, outreach lists, and external dashboards linked from one
          place.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <InternalTile
          href="/admin/audience"
          title="Audience"
          description="Demographics, engagement tiers, activation intel, and weekly trends."
        />
        <InternalTile
          href="/admin/business"
          title="Business"
          description="Coaching GMV, leads pipeline, transactions, and operating costs."
        />
        <InternalTile
          href="/admin/power-users"
          title="Power users"
          description="High-intent accounts for outreach and retention."
        />
        <InternalTile
          href="/admin/churn"
          title="Churn"
          description="Cancelled Pro and coaching subscriptions with feedback."
        />
        <InternalTile
          href="/admin/cancellations"
          title="Cancellations"
          description="Trial and subscription cancellation reasons."
        />
        <InternalTile
          href="/admin/referrals"
          title="Referrals"
          description="Invite codes, redemptions, and referral funnel."
        />
      </div>

      {shotEmbed || isHttpsUrl(shotOpen) ? (
        <AnalyticsEmbedPanel
          title="Shot"
          subtitle="Status page or second analytics surface (optional embed)."
          embedUrl={shotEmbed}
          openUrl={isHttpsUrl(shotOpen) ? shotOpen : null}
          hostLabel="Shot"
          minHeightClass="min-h-[min(50vh,520px)]"
          emptyBody={
            <p className="max-w-sm text-sm text-text-secondary">
              Set{" "}
              <code className="rounded bg-surface-muted px-1 text-xs">
                NEXT_PUBLIC_SHOT_DASHBOARD_EMBED_URL
              </code>{" "}
              for an iframe embed.
            </p>
          }
        />
      ) : null}

      <div>
        <h3 className="text-sm font-semibold text-text-primary">Quick links</h3>
        <p className="mt-1 text-xs text-text-muted">
          Opens in a new tab. Stay signed into each product in your browser.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <ExternalTile
            href={
              isHttpsUrl(posthogOpen)
                ? posthogOpen
                : "https://us.posthog.com/"
            }
            title="PostHog project"
            description="Insights, dashboards, session replay, and feature flags."
          />
          {isHttpsUrl(shotOpen) ? (
            <ExternalTile
              href={shotOpen}
              title="Shot (direct)"
              description="Opens your configured Shot dashboard."
            />
          ) : null}
          <ExternalTile
            href={ascMetrics}
            title="App Store Connect"
            description="Acquisition, crashes, impressions, and version metrics."
          />
          <ExternalTile
            href={APP_STORE_URL}
            title="App Store listing"
            description="Public store page for Fitfo."
          />
          <ExternalTile
            href={
              isHttpsUrl(expoOpen)
                ? expoOpen
                : "https://expo.dev/accounts"
            }
            title="Expo / EAS"
            description="Builds, updates, and credentials."
          />
        </div>
      </div>
    </section>
  );
}
