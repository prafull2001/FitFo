"use client";

import { AdminPageHeader, ADMIN_PAGE_MAIN_CLASS } from "@/components/admin/AdminPageHeader";
import { TwoOnOneFunnelSummary } from "@/components/admin/TwoOnOneFunnelSummary";
import { isHttpsUrl } from "@/lib/embedUrl";

export default function TwoOnOneFunnelPage() {
  const posthogOpen = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_URL?.trim() ?? "";

  return (
    <main className={ADMIN_PAGE_MAIN_CLASS}>
      <AdminPageHeader
        title="Funnels"
        description="Conversion funnels for JN Coaching and every creator landing — including where unpaid applicants drop off."
      />
      <div className="mt-8">
        <TwoOnOneFunnelSummary
          projectUrl={isHttpsUrl(posthogOpen) ? posthogOpen : null}
        />
      </div>
    </main>
  );
}
