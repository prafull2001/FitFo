import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Systems",
  robots: { index: false, follow: false },
};

export default function AdminSystemsLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
