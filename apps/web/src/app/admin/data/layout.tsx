import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Data",
  robots: { index: false, follow: false },
};

export default function AdminDataLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
