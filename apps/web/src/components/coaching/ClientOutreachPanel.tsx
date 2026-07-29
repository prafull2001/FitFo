"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, Loader2, RefreshCw, Send, X } from "lucide-react";

import {
  sendClientDirectMessage,
  suggestClientNudges,
  suggestClientOutreach,
  type CohortClient,
  type CoachNudgeOption,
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
import { dismissOutreachIds, loadDismissedOutreachIds } from "./outreachDismiss";

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return (c.preferred_name || c.name || "Client").trim() || "Client";
}

function clientInitials(c: { preferred_name?: string | null; name?: string | null }): string {
  const label = clientLabel(c);
  const parts = label.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return label.slice(0, 2).toUpperCase();
}

type DraftState = Record<string, string>;

function outreachDraftKey(clientId: string, reason: InactivityReason): string {
  return `${clientId}:${reason}`;
}

const INITIAL_VISIBLE = 5;

export function ClientOutreachPanel({
  clients,
  coachId,
  onSent,
}: {
  clients: CohortClient[];
  coachId?: string | null;
  onSent?: (clientId: string) => void;
}) {
  const outreachClients = useMemo(() => getWorkoutOutreachClients(clients), [clients]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<DraftState>({});
  const [altOptions, setAltOptions] = useState<Record<string, CoachNudgeOption[]>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sentIds, setSentIds] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);

  const visible = useMemo(
    () => outreachClients.filter((row) => !dismissed.has(row.client.id) && !sentIds.has(row.client.id)),
    [dismissed, outreachClients, sentIds],
  );

  const displayed = showAll ? visible : visible.slice(0, INITIAL_VISIBLE);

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

  // Hydrate persisted dismissals so tapping the X survives reload / nav.
  useEffect(() => {
    if (!coachId) return;
    setDismissed((prev) => {
      const stored = loadDismissedOutreachIds(coachId);
      if (!stored.size) return prev;
      const next = new Set(prev);
      for (const id of stored) next.add(id);
      return next;
    });
  }, [coachId]);

  const dismissClient = useCallback(
    (clientId: string) => {
      setDismissed((prev) => new Set(prev).add(clientId));
      if (coachId) dismissOutreachIds(coachId, [clientId]);
    },
    [coachId],
  );

  const setDraft = useCallback((clientId: string, reason: InactivityReason, value: string) => {
    const key = outreachDraftKey(clientId, reason);
    setDrafts((prev) => ({ ...prev, [key]: value }));
  }, []);

  const regenerate = useCallback(async (row: InactiveClientSnapshot) => {
    setRegeneratingId(row.client.id);
    setError(null);
    try {
      const res = await suggestClientNudges(row.client.id, row.primaryReason);
      const options = res.options ?? [];
      if (options[0]?.body) {
        setDraft(row.client.id, row.primaryReason, options[0].body);
      } else {
        const single = await suggestClientOutreach(row.client.id, row.primaryReason);
        setDraft(row.client.id, row.primaryReason, single.suggestion);
      }
      setAltOptions((prev) => ({ ...prev, [row.client.id]: options.slice(1) }));
    } catch {
      try {
        const res = await suggestClientOutreach(row.client.id, row.primaryReason);
        setDraft(row.client.id, row.primaryReason, res.suggestion);
      } catch {
        setError("Couldn't refresh that draft. Try again.");
      }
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
      if (coachId) dismissOutreachIds(coachId, [row.client.id]);
      onSent?.(row.client.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send the message.");
    } finally {
      setSendingId(null);
    }
  }, [coachId, drafts, onSent]);

  if (!visible.length) {
    return null;
  }

  return (
    <details className="group overflow-hidden rounded-xl border border-border-soft bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-3.5 transition hover:bg-surface-muted/40 group-open:border-b group-open:border-border-soft sm:px-5 [&::-webkit-details-marker]:hidden">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-text-primary">{INACTIVE_HEADLINE}</h3>
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-bold tabular-nums text-primary">
              {visible.length}
            </span>
          </div>
          <p className="mt-1 text-xs text-text-muted">{INACTIVE_NOTE}</p>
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
        {displayed.map((row) => {
          const key = outreachDraftKey(row.client.id, row.primaryReason);
          const draft = drafts[key] ?? "";
          const busy = sendingId === row.client.id;
          const regenBusy = regeneratingId === row.client.id;
          const reasonLabel = inactivityReasonLabel(row.primaryReason);

          return (
            <li key={row.client.id} className="px-4 py-3 sm:px-5">
              <div className="flex items-start gap-3">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[11px] font-bold text-text-secondary"
                  aria-hidden
                >
                  {clientInitials(row.client)}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-text-primary">
                        {clientLabel(row.client)}
                      </p>
                      <p className="text-[11px] text-text-muted">{reasonLabel}</p>
                    </div>
                    <button
                      type="button"
                      title="Dismiss for now"
                      onClick={() => dismissClient(row.client.id)}
                      className="-mr-1 shrink-0 rounded-md p-1 text-text-muted transition hover:bg-surface-muted hover:text-text-primary"
                    >
                      <X size={14} />
                    </button>
                  </div>

                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(row.client.id, row.primaryReason, e.target.value)}
                    rows={2}
                    className="mt-2 w-full resize-none rounded-lg border border-border-soft bg-bg px-3 py-2 text-sm leading-snug text-text-primary outline-none transition placeholder:text-text-muted focus:border-primary/40"
                    placeholder="Draft message…"
                  />

                  {(altOptions[row.client.id] ?? []).length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {(altOptions[row.client.id] ?? []).map((opt) => (
                        <button
                          key={`${row.client.id}:${opt.label}`}
                          type="button"
                          title={opt.body}
                          onClick={() => setDraft(row.client.id, row.primaryReason, opt.body)}
                          className="rounded-md border border-border-soft bg-bg px-2 py-1 text-[11px] font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  <div className="mt-2 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={regenBusy || busy}
                      onClick={() => void regenerate(row)}
                      title="Redraft message"
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-text-muted transition hover:bg-surface-muted hover:text-text-primary disabled:opacity-50"
                    >
                      <RefreshCw size={13} className={regenBusy ? "animate-spin" : undefined} />
                      {regenBusy ? "Drafting…" : "Redraft"}
                    </button>
                    <button
                      type="button"
                      disabled={busy || !draft.trim()}
                      onClick={() => void sendOutreach(row)}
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
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-soft px-4 py-2.5 sm:px-5">
        <p className="text-[11px] text-text-muted">You approve every message — nothing sends automatically.</p>
        {visible.length > INITIAL_VISIBLE ? (
          <button
            type="button"
            onClick={() => setShowAll((open) => !open)}
            className="text-[11px] font-medium text-primary transition hover:text-primary-bright"
          >
            {showAll ? "Show fewer" : `Show all ${visible.length}`}
          </button>
        ) : null}
      </div>
    </details>
  );
}
