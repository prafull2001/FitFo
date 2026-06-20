export default function CoachingLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <div className="flex min-h-dvh flex-col bg-bg">{children}</div>;
}
