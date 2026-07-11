"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Send, Sparkles, X } from "lucide-react";

import {
  sendClientDirectMessage,
  suggestClientOutreach,
  type CohortClient,
} from "@/lib/coachingApi";
import {
  buildReengagementMessage,
  getWorkoutOutreachClients,
  INACTIVE_HEADLINE,
  INACTIVE_NOTE,
  inactivityReasonLabel,
  type InactiveClientSnapshot,
  type InactivityReason,
} from "@/lib/coachClientActivity";

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return (c.preferred_name || c.name || "Client").trim() || "Client";
}

type DraftState = Record<string, string>;

function outreachDraftKey(clientId: string, reason: InactivityReason): string {
  return `${clientId}:${reason}`;
}

export function ClientOutreachPanel({
  clients,
  onSent,
}: {
  clients: CohortClient[];
  onSent?: (clientId: string) => void;
}) {
  const outreachClients = useMemo(() => getWorkoutOutreachClients(clients), [clients]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<DraftState>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<Set<string>>(new Set());

  const visible = useMemo(
    () => outreachClients.filter((row) => !dismissed.has(row.client.id) && !sentIds.has(row.client.id)),
    [dismissed, outreachClients, sentIds],
  );

  useEffect(() => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const row of outreachClients) {
        const key = outreachDraftKey(row.client.id, row.primaryReason);
        if (!next[key]) {
          next[key] = buildReengagementMessage(row.client, row.primaryReason);
        }
      }
      return next;
    });
  }, [outreachClients]);

  const setDraft = useCallback((clientId: string, reason: InactivityReason, value: string) => {
    const key = outreachDraftKey(clientId, reason);
    setDrafts((prev) => ({ ...prev, [key]: value }));
  }, []);

  const regenerate = useCallback(async (row: InactiveClientSnapshot) => {
    setRegeneratingId(row.client.id);
    setError(null);
    try {
      const res = await suggestClientOutreach(row.client.id, row.primaryReason);
      setDraft(row.client.id, row.primaryReason, res.suggestion);
    } catch {
      setError("Couldn't refresh that draft — try again.");
    } finally {
      setRegeneratingId(null);
    }
  }, [setDraft]);

  const sendOutreach = useCallback(async (row: InactiveClientSnapshot) => {
    const key = outreachDraftKey(row.client.id, row.primaryReason);
    const message = (drafts[key] || "").trim();
    if (!message) {
      setError("Write a message before sending.");
      return;
    }
    setSendingId(row.client.id);
    setError(null);
    try {
      await sendClientDirectMessage(row.client.id, message);
      setSentIds((prev) => new Set(prev).add(row.client.id));
      onSent?.(row.client.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send the message.");
    } finally {
      setSendingId(null);
    }
  }, [drafts, onSent]);

  if (!visible.length) {
    return null;
  }

  return (
    <section className="overflow-hidden rounded-xl border border-amber-500/25 bg-amber-500/5">
      <div className="border-b border-amber-500/20 px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-amber-200/90">
              {INACTIVE_HEADLINE}
            </p>
            <p className="mt-1 text-sm text-text-secondary">{INACTIVE_NOTE}</p>
            <p className="mt-2 text-xs font-semibold text-text-primary">
              {visible.length === 1
                ? "1 client ready for outreach"
                : `${visible.length} clients ready for outreach`}
            </p>
          </div>
          <Sparkles size={18} className="shrink-0 text-amber-300/80" />
        </div>
        {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
      </div>

      <ul className="divide-y divide-border-soft/60">
        {visible.slice(0, 12).map((row) => {
          const key = outreachDraftKey(row.client.id, row.primaryReason);
          const draft = drafts[key] ?? "";
          const busy = sendingId === row.client.id;
          const regenBusy = regeneratingId === row.client.id;
          const workoutReasons = row.reasons.filter((r) => r !== "waiting_on_you");

          return (
            <li key={row.client.id} className="px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-text-primary">{clientLabel(row.client)}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {workoutReasons.slice(0, 3).map((reason) => (
                      <span
                        key={reason}
                        className="inline-flex rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-100/90"
                      >
                        {inactivityReasonLabel(reason)}
                      </span>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  title="Dismiss for now"
                  onClick={() => setDismissed((prev) => new Set(prev).add(row.client.id))}
                  className="rounded-full p-1 text-text-muted transition hover:text-text-primary"
                >
                  <X size={16} />
                </button>
              </div>

              <textarea
                value={draft}
                onChange={(e) => setDraft(row.client.id, row.primaryReason, e.target.value)}
                rows={3}
                className="mt-3 w-full resize-y rounded-xl border border-border-soft bg-surface px-3.5 py-2.5 text-sm leading-relaxed text-text-primary outline-none transition focus:border-primary/40"
                placeholder="Draft message…"
              />

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy || !draft.trim()}
                  onClick={() => void sendOutreach(row)}
                  className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-bold text-black transition hover:bg-primary-bright disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Sending…
                    </>
                  ) : (
                    <>
                      <Send size={16} />
                      Send
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={regenBusy || busy}
                  onClick={() => void regenerate(row)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border-soft bg-surface px-3 py-2 text-sm font-medium text-text-secondary transition hover:text-text-primary disabled:opacity-50"
                >
                  <RefreshCw size={14} className={regenBusy ? "animate-spin" : undefined} />
                  {regenBusy ? "Drafting…" : "Redraft"}
                </button>
                <p className="text-[11px] text-text-muted">
                  You approve every message — nothing sends automatically.
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
