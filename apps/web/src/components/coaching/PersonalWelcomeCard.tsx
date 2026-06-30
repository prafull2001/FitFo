"use client";

import { CheckCircle2, Clock3 } from "lucide-react";

import type { CohortClient } from "@/lib/coachingApi";
import {
  PERSONAL_WELCOME_HEADLINE,
  PERSONAL_WELCOME_NOTE,
  buildPersonalWelcomeMessage,
  isClientNeedingWelcome,
} from "@/lib/coachPersonalWelcome";

const NEW_CLIENT_WINDOW_MS = 14 * 86400000;

function isRecentClient(client: CohortClient): boolean {
  if (!client.created_at) return false;
  const created = new Date(client.created_at).getTime();
  return Number.isFinite(created) && Date.now() - created < NEW_CLIENT_WINDOW_MS;
}

export function PersonalWelcomeCard({ clients }: { clients: CohortClient[] }) {
  const recent = clients.filter(isRecentClient);
  if (recent.length === 0) return null;

  const pending = clients.filter(isClientNeedingWelcome);
  const example = buildPersonalWelcomeMessage("bro");

  return (
    <section className="rounded-xl border border-primary/25 bg-primary/6 p-5">
      <p className="text-[11px] font-bold uppercase tracking-wide text-primary">{PERSONAL_WELCOME_HEADLINE}</p>
      <p className="mt-2 text-sm leading-relaxed text-text-secondary">{PERSONAL_WELCOME_NOTE}</p>
      <blockquote className="mt-3 rounded-lg border border-border-soft bg-surface/80 px-4 py-3 text-sm leading-relaxed text-text-primary">
        &ldquo;{example}&rdquo;
      </blockquote>

      <div className="mt-4 space-y-2">
        <p className="text-xs font-medium text-text-muted">
          {pending.length > 0
            ? `Sending welcome to ${pending.length} new client${pending.length === 1 ? "" : "s"}…`
            : `${recent.length} recent client${recent.length === 1 ? "" : "s"} welcomed in chat`}
        </p>
        {recent.slice(0, 5).map((client) => {
          const name = client.preferred_name || client.name || "Client";
          const welcomed = Boolean(client.coach_welcome_sent_at);
          return (
            <div
              key={client.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-soft bg-surface px-3 py-2.5"
            >
              <span className="min-w-0 truncate text-sm font-medium text-text-primary">{name}</span>
              <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-text-muted">
                {welcomed ? <CheckCircle2 size={14} className="text-primary" /> : <Clock3 size={14} />}
                {welcomed ? "Welcomed" : "Queued"}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
