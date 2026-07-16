import type { CohortClient } from "@/lib/coachingApi";

import { clientHealth } from "./health";

export function HealthBadge({
  client,
  className = "",
}: {
  client: CohortClient;
  className?: string;
}) {
  const health = clientHealth(client);
  return (
    <span
      className={`inline-flex h-6 items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-bold ${className}`}
      style={{ background: health.bg, color: health.color }}
    >
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: health.color }} />
      {health.label}
    </span>
  );
}
