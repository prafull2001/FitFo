import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "VC outreach",
  robots: { index: false, follow: false },
};

export default function AdminVcOutreachLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
