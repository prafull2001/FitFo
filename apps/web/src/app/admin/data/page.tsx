import { redirect } from "next/navigation";

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Legacy /admin/data URL — merged into the Data board hub tab. */
export default async function AdminDataRedirectPage({ searchParams }: Props) {
  const sp = await searchParams;
  const params = new URLSearchParams();
  params.set("s", "hub");

  for (const [key, value] of Object.entries(sp)) {
    if (key === "s") continue;
    if (typeof value === "string") params.set(key, value);
    else if (Array.isArray(value) && value[0]) params.set(key, value[0]);
  }

  redirect(`/admin/board?${params.toString()}`);
}
