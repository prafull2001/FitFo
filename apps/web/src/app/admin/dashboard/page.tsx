import { redirect } from "next/navigation";

/** Legacy app-health URL — consolidated into the Data board hub tab. */
export default function AdminDashboardRedirectPage() {
  redirect("/admin/board?s=hub#data-posthog");
}
