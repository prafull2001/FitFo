import { redirect } from "next/navigation";

export default function AdminCreatorsRedirectPage() {
  redirect("/admin/coaching?tab=creators");
}
