import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Payouts",
  robots: { index: false, follow: false },
};

export default function AdminPayoutsLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
