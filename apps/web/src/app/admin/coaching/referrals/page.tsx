import { redirect } from "next/navigation";

export default function CoachingReferralsRedirectPage() {
  redirect("/admin/coaching?tab=referrals");
}
