import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Business",
  robots: { index: false, follow: false },
};

export default function AdminBusinessLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return children;
}
