import type { Metadata } from "next";

import { AdminLoginGate } from "@/components/admin/AdminLoginGate";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { isAdminAuthenticated } from "@/lib/adminSession";

export const metadata: Metadata = {
  title: "Fitfo admin",
  robots: { index: false, follow: false },
};

export default async function AdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Gate the whole /admin hub behind the dashboard password when it's
  // configured. If it isn't set, don't lock anyone out (data proxies still
  // enforce the X-Admin-Token on the API side).
  const passwordConfigured = Boolean(
    (process.env.ADMIN_DASHBOARD_PASSWORD || "").trim(),
  );
  const authed = await isAdminAuthenticated();

  if (passwordConfigured && !authed) {
    return <AdminLoginGate />;
  }

  return (
    <div className="min-h-dvh bg-bg text-text-primary md:flex">
      <AdminSidebar />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
