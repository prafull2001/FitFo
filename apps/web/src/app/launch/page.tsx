import type { Metadata } from "next";
import { Suspense } from "react";

import { LaunchFlow } from "./LaunchFlow";

export const metadata: Metadata = {
  title: "Your FitFo Launch",
  description: "Lock your spot in the Jacob & Nuno launch.",
  robots: { index: false, follow: false },
};

export default function LaunchPage() {
  return (
    <Suspense fallback={null}>
      <LaunchFlow />
    </Suspense>
  );
}
