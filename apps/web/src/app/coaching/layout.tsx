import { CoachingShell } from "@/components/coaching/CoachingShell";

export default function CoachingLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <CoachingShell />
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
