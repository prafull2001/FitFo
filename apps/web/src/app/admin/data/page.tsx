"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { DataHubSectionNav } from "@/components/admin/DataHubSectionNav";
import { DataMoreSection } from "@/components/admin/DataMoreSection";
import { DataProductPulseSection } from "@/components/admin/DataProductPulseSection";
import { DataRevenuePulseSection } from "@/components/admin/DataRevenuePulseSection";
import { PostHogButtonSummary } from "@/components/admin/PostHogButtonSummary";
import { UserDataLookupSection } from "@/components/admin/UserDataLookupSection";
import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { isHttpsUrl } from "@/lib/embedUrl";

function DataPageContent() {
  const searchParams = useSearchParams();
  const initialUserId = searchParams.get("user")?.trim() ?? "";
  const initialQuery =
    initialUserId || searchParams.get("q")?.trim() || searchParams.get("search")?.trim() || "";

  const posthogOpen = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_URL?.trim() ?? "";

  return (
    <>
      <DataHubSectionNav />

      <PostHogButtonSummary
        projectUrl={isHttpsUrl(posthogOpen) ? posthogOpen : null}
      />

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
