"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, Loader2, RefreshCw, Send, X } from "lucide-react";

import {
  dismissNurtureDraft,
  listNurtureDrafts,
  regenerateNurtureDrafts,
  sendNurtureDraft,
  type NurtureDraft,
} from "@/lib/coachingApi";

const HEADLINE = "Messages ready to send";
const NOTE =
  "After check-ins, workouts, plans, and joins — personal drafts you approve before they go out.";

function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || "?";
}

function kindLabel(draft: NurtureDraft): string {
  return (draft.kind_label || draft.kind || "Message").trim() || "Message";
}

type Group = {
  clientId: string;
  clientName: string;
  drafts: NurtureDraft[];
};

export function ClientNurturePanel({ onSent }: { onSent?: (clientId: string) => void }) {
  const [drafts, setDrafts] = useState<NurtureDraft[]>([]);
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [regenClientId, setRegenClientId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dismissedClients, setDismissedClients] = useState<Set<string>>(new Set());

  const load = useCallback(async (initial: boolean) => {
    if (initial) setLoading(true);
    try {
      const res = await listNurtureDrafts();
      setDrafts(res.drafts ?? []);
      setBodies((prev) => {
        const next = { ...prev };
        for (const d of res.drafts ?? []) {
          if (next[d.id] == null) next[d.id] = d.body;
        }
        return next;
      });
      setError(null);
    } catch {
      if (initial) setError("Couldn't load welcome drafts.");
    } finally {
      if (initial) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(false), 20000);
    return () => window.clearInterval(timer);
  }, [load]);

  const groups = useMemo(() => {
    const byClient = new Map<string, Group>();
    for (const draft of drafts) {
      if (draft.status !== "pending") continue;
      if (dismissedClients.has(draft.client_id)) continue;
      const existing = byClient.get(draft.client_id);
      if (existing) {
        existing.drafts.push(draft);
      } else {
        byClient.set(draft.client_id, {
          clientId: draft.client_id,
          clientName: (draft.client_name || "Client").trim() || "Client",
          drafts: [draft],
        });
      }
    }
    return Array.from(byClient.values()).map((g) => ({
      ...g,
      drafts: [...g.drafts].sort((a, b) => a.sequence_index - b.sequence_index),
    }));
  }, [dismissedClients, drafts]);

  const sendOne = useCallback(
    async (draft: NurtureDraft) => {
      const body = (bodies[draft.id] ?? draft.body).trim();
      if (!body) {
        setError("Write a message before sending.");
        return;
      }
      setSendingId(draft.id);
      setError(null);
      try {
        await sendNurtureDraft(draft.id, body);
        setDrafts((prev) => prev.filter((d) => d.id !== draft.id));
        onSent?.(draft.client_id);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't send the message.");
      } finally {
        setSendingId(null);
      }
    },
    [bodies, onSent],
  );

  const dismissOne = useCallback(async (draft: NurtureDraft) => {
    setError(null);
    try {
      await dismissNurtureDraft(draft.id);
      setDrafts((prev) => prev.filter((d) => d.id !== draft.id));
    } catch {
      setError("Couldn't dismiss that draft.");
    }
  }, []);

  const dismissClient = useCallback(
    async (group: Group) => {
      setDismissedClients((prev) => new Set(prev).add(group.clientId));
      await Promise.allSettled(group.drafts.map((d) => dismissNurtureDraft(d.id)));
      setDrafts((prev) => prev.filter((d) => d.client_id !== group.clientId));
    },
    [],
  );

  const regenerate = useCallback(async (clientId: string) => {
    setRegenClientId(clientId);
    setError(null);
    try {
      const res = await regenerateNurtureDrafts(clientId);
      setDrafts((prev) => {
        const kept = prev.filter((d) => d.client_id !== clientId);
        return [...kept, ...(res.drafts ?? [])];
      });
      setBodies((prev) => {
        const next = { ...prev };
        for (const d of res.drafts ?? []) next[d.id] = d.body;
        return next;
      });
    } catch {
      setError("Couldn't redraft — try again.");
    } finally {
      setRegenClientId(null);
    }
  }, []);

  if (loading && !groups.length) {
    return null;
  }
  if (!groups.length) {
    return null;
  }

  return (
    <details className="group overflow-hidden rounded-xl border border-border-soft bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-3.5 transition hover:bg-surface-muted/40 group-open:border-b group-open:border-border-soft sm:px-5 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-text-primary">{HEADLINE}</h3>
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-bold tabular-nums text-primary">
              {groups.length}
            </span>
          </div>
          <p className="mt-1 text-xs text-text-muted">{NOTE}</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-text-secondary">
          Review drafts
          <ChevronDown
            size={15}
            className="transition-transform group-open:rotate-180"
            aria-hidden
          />
        </span>
      </summary>

      {error ? (
        <p className="border-b border-border-soft px-4 py-2 text-xs text-red-400 sm:px-5">{error}</p>
      ) : null}

      <ul className="divide-y divide-border-soft/70">
        {groups.map((group) => {
          const regenBusy = regenClientId === group.clientId;
          return (
            <li key={group.clientId} className="px-4 py-3 sm:px-5">
              <div className="flex items-start gap-3">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[11px] font-bold text-text-secondary"
                  aria-hidden
                >
                  {initials(group.clientName)}
                </div>
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-text-primary">
                        {group.clientName}
                      </p>
                      <p className="text-[11px] text-text-muted">
                        {group.drafts.length} message{group.drafts.length === 1 ? "" : "s"} ready
                        {group.drafts[0]
                          ? ` · ${[...new Set(group.drafts.map(kindLabel))].join(", ")}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {group.drafts.some((d) => d.kind === "join") ? (
                        <button
                          type="button"
                          disabled={regenBusy}
                          title="Redraft welcome messages"
                          onClick={() => void regenerate(group.clientId)}
                          className="rounded-md p-1 text-text-muted transition hover:bg-surface-muted hover:text-text-primary disabled:opacity-50"
                        >
                          <RefreshCw size={14} className={regenBusy ? "animate-spin" : undefined} />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        title="Dismiss all"
                        onClick={() => void dismissClient(group)}
                        className="rounded-md p-1 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>

                  {group.drafts.map((draft, index) => {
                    const busy = sendingId === draft.id;
                    const value = bodies[draft.id] ?? draft.body;
                    return (
                      <div key={draft.id} className="rounded-lg border border-border-soft/80 bg-bg/40 p-2.5">
                        <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                          {kindLabel(draft)}
                          {group.drafts.length > 1 ? ` · ${index + 1}` : ""}
                          {draft.focus?.length ? ` · ${draft.focus.join(", ")}` : ""}
                        </p>
                        <textarea
                          value={value}
                          onChange={(e) =>
                            setBodies((prev) => ({ ...prev, [draft.id]: e.target.value }))
                          }
                          rows={2}
                          className="w-full resize-none rounded-lg border border-border-soft bg-bg px-3 py-2 text-sm leading-snug text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary/40"
                          placeholder="Draft message…"
                        />
                        <div className="mt-2 flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void dismissOne(draft)}
                            className="rounded-lg px-2 py-1.5 text-xs font-medium text-text-muted transition hover:bg-surface-muted hover:text-text-primary disabled:opacity-50"
                          >
                            Skip
                          </button>
                          <button
                            type="button"
                            disabled={busy || !value.trim()}
                            onClick={() => void sendOne(draft)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {busy ? (
                              <>
                                <Loader2 size={13} className="animate-spin" />
                                Sending…
                              </>
                            ) : (
                              <>
                                <Send size={13} />
                                Send
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="border-t border-border-soft px-4 py-2.5 sm:px-5">
        <p className="text-[11px] text-text-muted">
          Nothing sends until you tap Send — edit freely first.
        </p>
      </div>
    </details>
  );
}
