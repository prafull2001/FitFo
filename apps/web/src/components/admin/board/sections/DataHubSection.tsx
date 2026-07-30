"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { DataHubSectionNav } from "@/components/admin/DataHubSectionNav";
import { DataMoreSection } from "@/components/admin/DataMoreSection";
import { DataProductPulseSection } from "@/components/admin/DataProductPulseSection";
import { DataRevenuePulseSection } from "@/components/admin/DataRevenuePulseSection";
import { PostHogButtonSummary } from "@/components/admin/PostHogButtonSummary";
import { UserDataLookupSection } from "@/components/admin/UserDataLookupSection";
import { BoardSection, SectionBody } from "@/components/admin/board/primitives";
import { isHttpsUrl } from "@/lib/embedUrl";

function DataHubBody() {
  const searchParams = useSearchParams();
  const initialUserId = searchParams.get("user")?.trim() ?? "";
  const initialQuery =
    initialUserId || searchParams.get("q")?.trim() || searchParams.get("search")?.trim() || "";
  const posthogOpen = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_URL?.trim() ?? "";

  return (
    <>
      <DataHubSectionNav />

      <PostHogButtonSummary projectUrl={isHttpsUrl(posthogOpen) ? posthogOpen : null} />

      <div className="mt-10 space-y-10">
        <UserDataLookupSection initialQuery={initialQuery} initialUserId={initialUserId} />
        <DataProductPulseSection />
        <DataRevenuePulseSection />
        <DataMoreSection />
      </div>
    </>
  );
}

export function DataHubSection() {
  return (
    <BoardSection
      id="board-data-hub"
      title="Data hub"
      description="PostHog button taps, per-user dumps, product pulse, and revenue shortcuts — the tools that used to live on a separate Data page."
    >
      <SectionBody loading={false} error={null} available>
        <Suspense fallback={<p className="text-sm text-text-muted">Loading data hub…</p>}>
          <DataHubBody />
        </Suspense>
      </SectionBody>
    </BoardSection>
  );
}
