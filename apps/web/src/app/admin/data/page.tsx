"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import {
  AnalyticsEmbedPanel,
  resolvePosthogEmbedUrl,
} from "@/components/admin/AnalyticsEmbedPanel";
import { DataHubSectionNav } from "@/components/admin/DataHubSectionNav";
import { DataMoreSection } from "@/components/admin/DataMoreSection";
import { DataProductPulseSection } from "@/components/admin/DataProductPulseSection";
import { DataRevenuePulseSection } from "@/components/admin/DataRevenuePulseSection";
import { UserDataLookupSection } from "@/components/admin/UserDataLookupSection";
import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { isHttpsUrl } from "@/lib/embedUrl";

function DataPageContent() {
  const searchParams = useSearchParams();
  const initialUserId = searchParams.get("user")?.trim() ?? "";
  const initialQuery =
    initialUserId || searchParams.get("q")?.trim() || searchParams.get("search")?.trim() || "";

  const posthogEmbed = resolvePosthogEmbedUrl();
  const posthogOpen = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_URL?.trim() ?? "";

  return (
    <>
      <DataHubSectionNav />

      <section id="data-posthog" className="scroll-mt-24">
        <AnalyticsEmbedPanel
          title="PostHog"
          subtitle="Button taps, funnels, retention, feature usage, and session replay."
          embedUrl={posthogEmbed}
          openUrl={isHttpsUrl(posthogOpen) ? posthogOpen : null}
          hostLabel="PostHog"
          emptyBody={
            <>
              <p className="max-w-md text-sm text-text-secondary">
                In PostHog: open a dashboard → <strong>Share</strong> →{" "}
                <strong>Embed</strong>, then paste the HTTPS embed URL into{" "}
                <code className="rounded bg-surface-muted px-1 text-xs">
                  NEXT_PUBLIC_POSTHOG_DASHBOARD_EMBED_URL
                </code>
                . Mobile and web send autocaptured button/touch events when{" "}
                <code className="rounded bg-surface-muted px-1 text-xs">
                  NEXT_PUBLIC_POSTHOG_KEY
                </code>{" "}
                /{" "}
                <code className="rounded bg-surface-muted px-1 text-xs">
                  POSTHOG_PROJECT_TOKEN
                </code>{" "}
                are set.
              </p>
              {isHttpsUrl(posthogOpen) ? (
                <a
                  href={posthogOpen}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 text-sm font-semibold text-primary hover:underline"
                >
                  Open PostHog project →
                </a>
              ) : null}
            </>
          }
        />
      </section>

      <div className="mt-10 space-y-10">
        <UserDataLookupSection
          initialQuery={initialQuery}
          initialUserId={initialUserId}
        />
        <DataProductPulseSection />
        <DataRevenuePulseSection />
        <DataMoreSection />
      </div>
    </>
  );
}

export default function AdminDataPage() {
  return (
    <main className={ADMIN_PAGE_MAIN_CLASS}>
      <AdminPageHeader
        title="Data"
        description="PostHog, per-user dumps, and every metric FitFo collects — one hub."
      />
      <Suspense
        fallback={
          <p className="mt-8 text-sm text-text-muted">Loading data hub…</p>
        }
      >
        <DataPageContent />
      </Suspense>
    </main>
  );
}
