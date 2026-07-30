import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "SMS",
  robots: { index: false, follow: false },
};

export default function AdminSmsLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
