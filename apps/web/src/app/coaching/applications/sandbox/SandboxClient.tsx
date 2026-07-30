"use client";

import { Suspense } from "react";

import { CoachDashboardSandbox } from "@/components/coaching/CoachDashboardSandbox";

export default function SandboxClient() {
  return (
    <Suspense
      fallback={
        <div className="flex h-[100dvh] items-center justify-center bg-black text-amber-300">
          Loading sandbox…
        </div>
      }
    >
      <CoachDashboardSandbox />
    </Suspense>
  );
}
