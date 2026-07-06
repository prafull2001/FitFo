import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Audience",
  robots: { index: false, follow: false },
};

export default function AdminAudienceLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
