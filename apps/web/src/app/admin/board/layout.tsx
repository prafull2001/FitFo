import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Data board",
  robots: { index: false, follow: false },
};

export default function AdminBoardLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
