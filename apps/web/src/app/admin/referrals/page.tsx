"use client";

import { AdminPageHeader, ADMIN_PAGE_MAIN_WIDE_CLASS } from "@/components/admin/AdminPageHeader";
import { AdminReferralsDashboard } from "@/components/admin/AdminReferralsDashboard";

export default function AdminReferralsPage() {
  return (
    <main className={ADMIN_PAGE_MAIN_WIDE_CLASS}>
      <AdminPageHeader
        title="Referrals"
        description="Master view of every coaching referral link — clicks, conversions, funnel telemetry, and per-creator or per-coach dashboards."
      />
      <AdminReferralsDashboard />
    </main>
  );
}
