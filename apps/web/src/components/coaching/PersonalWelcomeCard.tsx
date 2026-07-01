"use client";

import { MessageCircle } from "lucide-react";

import type { CohortClient } from "@/lib/coachingApi";
import {
  dedupeWelcomeClients,
  formatWelcomePendingLabel,
  isClientNeedingWelcome,
} from "@/lib/coachPersonalWelcome";

export function PersonalWelcomeCard({ clients }: { clients: CohortClient[] }) {
  const pending = dedupeWelcomeClients(clients).filter(isClientNeedingWelcome);
  if (pending.length === 0) return null;

  return (
    <div className="flex items-center gap-3 rounded-xl border border-border-soft bg-surface px-4 py-3.5">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/12">
        <MessageCircle size={18} className="text-primary" aria-hidden />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-text-primary">
          {formatWelcomePendingLabel(pending)}
        </p>
        <p className="mt-0.5 text-xs text-text-muted">Automatic. Nothing for you to do.</p>
      </div>
    </div>
  );
}
