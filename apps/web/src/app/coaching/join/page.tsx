import type { Metadata } from "next";

import { AdminLoginGate } from "@/components/admin/AdminLoginGate";
import { CoachSignup } from "@/components/coaching/CoachSignup";
import { isAdminAuthenticated } from "@/lib/adminSession";

export const metadata: Metadata = {
  title: "Become a FitFo coach",
  robots: { index: false, follow: false },
};

// Invite-only: only the FitFo team (signed-in admins) can create coach accounts
// for now. Mirrors the /admin gate — when the dashboard password is configured,
// require an admin session before showing the signup wizard. The actual create
// call goes through an admin-gated proxy (/api/coaching/coach-signup), so this
// can't be bypassed even if someone reaches the wizard.
export default async function CoachJoinPage() {
  const passwordConfigured = Boolean(
    (process.env.ADMIN_DASHBOARD_PASSWORD || "").trim(),
  );
  const authed = await isAdminAuthenticated();

  if (passwordConfigured && !authed) {
    return <AdminLoginGate />;
  }

  return <CoachSignup />;
}
