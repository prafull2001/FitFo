import { redirect } from "next/navigation";

export default function CoachingSubscribersRedirectPage() {
  redirect("/admin/coaching?tab=subscribers");
}
