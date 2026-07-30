import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Campaigns",
  robots: { index: false, follow: false },
};

export default function AdminCampaignsLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
