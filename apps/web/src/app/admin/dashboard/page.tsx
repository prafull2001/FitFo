import { redirect } from "next/navigation";

/** Legacy app-health URL — consolidated into /admin/data. */
export default function AppHealthDashboardRedirect() {
  redirect("/admin/data#data-posthog");
}
