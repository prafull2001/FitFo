import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Funnels",
  robots: { index: false, follow: false },
};

export default function TwoOnOneFunnelLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
