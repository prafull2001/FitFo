"use client";

/**
 * The reply inbox. marketing_inbound.py's docstring calls a reply "the
 * highest-intent event this system produces" — this panel treats it like a
 * queue (open/closed, forward pending/failed) rather than a passive log.
 */

import { useCallback, useEffect, useState } from "react";

import type { InboundMessage } from "./types";
import { marketingApi } from "./api";
import {
  Card,
  EmptyState,
  InfoNote,
  Metric,
  Select,
  StatusPill,
  TextInput,
  formatDate,
  ghostButtonClass,
  primaryButtonClass,
  useDebounced,
} from "./ui";

const fmtNum = (value: number) => value.toLocaleString();

const KEYWORD_STYLES: Record<string, string> = {
  stop: "bg-red-500/15 text-red-300",
  start: "bg-emerald-500/15 text-emerald-300",
  help: "bg-amber-500/15 text-amber-300",
};

function KeywordPill({ keyword }: { keyword: string }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${
        KEYWORD_STYLES[keyword.toLowerCase()] ?? "bg-surface-muted text-text-muted"
      }`}
    >
      {keyword}
    </span>
  );
}

function ChannelBadge({ channel }: { channel: "sms" | "email" }) {
  return (
    <span className="rounded-full border border-border-soft px-2 py-0.5 text-[11px] font-medium uppercase text-text-secondary">
      {channel}
    </span>
  );
}

export function InboxPanel({
  onError,
  onNotice,
}: {
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}): React.JSX.Element {
  const [rows, setRows] = useState<InboundMessage[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<{
    total: number;
    open: number;
    pending_forward: number;
    failed_forward: number;
    by_channel: Record<string, number>;
    by_keyword: Record<string, number>;
  } | null>(null);
  const [channel, setChannel] = useState<"all" | "sms" | "email">("all");
  const [handledFilter, setHandledFilter] = useState<"all" | "open" | "closed">("all");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 350);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [forwardBusy, setForwardBusy] = useState(false);
  const [forwardEmail, setForwardEmail] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await marketingApi.inbox({
        channel: channel === "all" ? undefined : channel,
        handled_status: handledFilter === "all" ? undefined : handledFilter,
        search: debouncedSearch || undefined,
        limit: 50,
      });
      setRows(result.rows);
      setTotal(result.total);
      setSummary(result.summary);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load inbox.");
    }
  }, [channel, handledFilter, debouncedSearch, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  // Replies are the highest-intent event this system produces, so the queue
  // stays live without a manual refresh while the tab is open.
  useEffect(() => {
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    marketingApi
      .settings()
      .then((res) => setForwardEmail(res.settings.inbound_forward_email))
      .catch((err) => onError(err instanceof Error ? err.message : "Failed to load forwarding settings."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleHandled = useCallback(
    async (row: InboundMessage) => {
      setBusyId(row.id);
      try {
        await marketingApi.setHandled(row.id, row.handled_status === "open" ? "closed" : "open");
        await load();
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to update status.");
      } finally {
        setBusyId(null);
      }
    },
    [load, onError],
  );

  const retry = useCallback(
    async (row: InboundMessage) => {
      setBusyId(row.id);
      try {
        await marketingApi.retryForward(row.id);
        await load();
        onNotice("Retried forwarding.");
      } catch (err) {
        onError(err instanceof Error ? err.message : "Failed to retry forward.");
      } finally {
        setBusyId(null);
      }
    },
    [load, onError, onNotice],
  );

  const forwardAll = useCallback(async () => {
    setForwardBusy(true);
    try {
      const result = await marketingApi.forwardPending();
      onNotice(`Forwarded ${result.forwarded}${result.failed ? `, ${result.failed} failed` : ""}.`);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to forward pending messages.");
    } finally {
      setForwardBusy(false);
    }
  }, [load, onError, onNotice]);

  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Inbox"
        actions={
          <button type="button" onClick={() => void forwardAll()} disabled={forwardBusy} className={primaryButtonClass}>
            {forwardBusy ? "Forwarding…" : "Forward pending now"}
          </button>
        }
      >
        {summary ? (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Metric label="Total" value={fmtNum(summary.total)} />
              <Metric label="Open" value={fmtNum(summary.open)} />
              <Metric label="Pending forward" value={fmtNum(summary.pending_forward)} />
              <Metric
                label="Failed forward"
                value={fmtNum(summary.failed_forward)}
                tone={summary.failed_forward > 0 ? "bad" : "default"}
              />
            </div>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-text-muted">By channel</p>
                <p className="flex flex-wrap gap-1.5">
                  {Object.entries(summary.by_channel).map(([key, count]) => (
                    <span key={key} className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-text-secondary">
                      {key}: {fmtNum(count)}
                    </span>
                  ))}
                </p>
              </div>
              <div>
                <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-text-muted">By keyword</p>
                <p className="flex flex-wrap gap-1.5">
                  {Object.entries(summary.by_keyword).map(([key, count]) => (
                    <span key={key} className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-text-secondary">
                      {key}: {fmtNum(count)}
                    </span>
                  ))}
                </p>
              </div>
            </div>
          </>
        ) : null}
        <div className="mt-3">
          <InfoNote>
            {forwardEmail ? (
              <>
                Replies forward to <span className="font-medium text-text-primary">{forwardEmail}</span>.{" "}
              </>
            ) : null}
            STOP/START/HELP keyword traffic is logged here but not forwarded — the provider webhook handles those
            automatically, and forwarding them would bury the replies that actually need a human.
          </InfoNote>
        </div>
      </Card>

      <Card title="Messages">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="w-36">
            <Select value={channel} onChange={(e) => setChannel(e.target.value as "all" | "sms" | "email")}>
              <option value="all">All channels</option>
              <option value="sms">SMS</option>
              <option value="email">Email</option>
            </Select>
          </div>
          <div className="w-36">
            <Select
              value={handledFilter}
              onChange={(e) => setHandledFilter(e.target.value as "all" | "open" | "closed")}
            >
              <option value="all">All statuses</option>
              <option value="open">Open</option>
              <option value="closed">Closed</option>
            </Select>
          </div>
          <div className="max-w-xs flex-1">
            <TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search sender…" />
          </div>
          <span className="text-xs text-text-muted">{fmtNum(total)} total</span>
        </div>

        {rows.length === 0 ? (
          <EmptyState title="No messages match" hint="Replies and inbound texts will show up here." />
        ) : (
          <ul className="flex flex-col divide-y divide-border-soft">
            {rows.map((row) => {
              const expanded = expandedId === row.id;
              const joinedName = [row.contact?.first_name, row.contact?.last_name].filter(Boolean).join(" ");
              const contactName = row.contact?.full_name ?? (joinedName || null);
              return (
                <li key={row.id} className="py-3">
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : row.id)}
                    className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <ChannelBadge channel={row.channel} />
                      <span className="truncate font-mono text-xs text-text-primary">{row.from_address}</span>
                      {contactName ? <span className="text-xs text-text-muted">({contactName})</span> : null}
                      {row.keyword ? <KeywordPill keyword={row.keyword} /> : null}
                    </span>
                    <span className="flex items-center gap-2">
                      <StatusPill status={row.forward_status} />
                      <StatusPill status={row.handled_status} />
                      <span className="text-[11px] text-text-muted">{formatDate(row.received_at)}</span>
                    </span>
                  </button>
                  <p className="mt-1.5 truncate text-xs text-text-secondary">{row.body}</p>
                  {expanded ? (
                    <div className="mt-2 rounded-lg border border-border-soft bg-surface-muted/40 px-3 py-2.5">
                      <p className="whitespace-pre-wrap text-xs text-text-secondary">{row.body || "(no text)"}</p>
                      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-text-muted">
                        <span>Forwarded to: {row.forwarded_to ?? "—"}</span>
                        <span>Forwarded at: {formatDate(row.forwarded_at)}</span>
                        {row.forward_error ? <span className="text-red-300">Error: {row.forward_error}</span> : null}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busyId === row.id}
                          onClick={() => void toggleHandled(row)}
                          className={ghostButtonClass}
                        >
                          {row.handled_status === "open" ? "Mark handled" : "Reopen"}
                        </button>
                        {row.forward_status === "failed" ? (
                          <button
                            type="button"
                            disabled={busyId === row.id}
                            onClick={() => void retry(row)}
                            className={ghostButtonClass}
                          >
                            Retry forward
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
