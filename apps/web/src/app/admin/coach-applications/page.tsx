import { redirect } from "next/navigation";

/** Coach applications now live inside the Coaching page. */
export default function CoachApplicationsPage() {
  redirect("/admin/coaching?tab=applications");
}
