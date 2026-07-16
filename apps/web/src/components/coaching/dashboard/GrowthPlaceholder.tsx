"use client";

import { LineChart } from "lucide-react";

import { dash } from "./dashboardTheme";

export function GrowthPlaceholder() {
  return (
    <div className={`flex flex-col items-center justify-center gap-3 ${dash.card} px-8 py-20 text-center`}>
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.05] text-[#71717a]">
        <LineChart size={22} />
      </span>
      <p className="text-[15px] font-bold text-[#f5f5f4]">Growth is coming in Phase 5</p>
      <p className="max-w-sm text-[13px] text-[#a1a1aa]">
        Referral links, funnel analytics, and revenue attribution will live here soon.
      </p>
    </div>
  );
}
