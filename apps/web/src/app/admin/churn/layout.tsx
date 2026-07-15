import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Churn",
  robots: { index: false, follow: false },
};

export default function AdminChurnLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
