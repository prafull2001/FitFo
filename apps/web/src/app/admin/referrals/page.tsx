import { redirect } from "next/navigation";

export default function AdminReferralsPage() {
  redirect("/admin/coaching?tab=referrals");
}
