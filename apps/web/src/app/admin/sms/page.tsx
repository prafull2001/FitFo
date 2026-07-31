import { redirect } from "next/navigation";

/**
 * /admin/sms merged into the tabbed /admin/campaigns page (SMS health tab).
 * The /api/admin/sms/* proxy routes stay — the marketing panels still call them.
 */
export default function AdminSmsPage() {
  redirect("/admin/campaigns?tab=sms");
}
