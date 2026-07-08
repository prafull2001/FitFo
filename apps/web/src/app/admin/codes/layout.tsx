import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Codes",
};

export default function AdminCodesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
