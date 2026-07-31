"use client";

/**
 * Email + SMS suppression lists, side by side.
 *
 * Both lists still live behind /api/admin/campaigns/* and /api/admin/sms/*
 * (not /api/admin/marketing/*) — every sender, including the new automated
 * campaigns engine, checks these same tables before it sends, so removing an
 * entry here re-exposes that person everywhere, not just to broadcasts.
 */

import { useCallback, useEffect, useState } from "react";

import {
  Card,
  ConfirmModal,
  EmptyState,
  InfoNote,
  TextInput,
  formatDate,
  ghostButtonClass,
  useDebounced,
} from "./ui";

const CAMPAIGNS_API = "/api/admin/campaigns";
const SMS_API = "/api/admin/sms";
const PAGE_SIZE = 50;

interface EmailOptOutRow {
  email: string;
  opted_out_at: string;
  source: string;
  last_reason: string | null;
}

interface SmsOptOutRow {
  phone: string;
  opted_out_at: string;
  source: string;
  last_message: string | null;
}

async function apiRequest<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${base}${path}`, { cache: "no-store", ...init });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON error body — fall through to the status-based message
  }
  if (!res.ok) {
    const detail =
      json && typeof json === "object" && "detail" in json
        ? String((json as { detail: unknown }).detail)
        : null;
    throw new Error(
      detail ||
        (res.status === 401
          ? "Admin login required."
          : `Request failed (${res.status}).`),
    );
  }
  return json as T;
}

const campaignsApi = <T,>(path: string, init?: RequestInit) =>
  apiRequest<T>(CAMPAIGNS_API, path, init);
const smsApi = <T,>(path: string, init?: RequestInit) => apiRequest<T>(SMS_API, path, init);

function PaginationRow({
  offset,
  total,
  count,
  onPrev,
  onNext,
}: {
  offset: number;
  total: number;
  count: number;
  onPrev: () => void;
  onNext: () => void;
}) {
  if (total <= count && offset === 0) return null;
  const from = total === 0 ? 0 : offset + 1;
  const to = offset + count;
  return (
    <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-text-muted">
      <span>
        {from}–{to} of {total.toLocaleString()}
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onPrev}
          disabled={offset === 0}
          className={ghostButtonClass}
        >
          Prev
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={offset + count >= total}
          className={ghostButtonClass}
        >
          Next
        </button>
      </div>
    </div>
  );
}

function EmailOptOutsCard({
  onError,
  onNotice,
}: {
  onError: (m: string) => void;
  onNotice: (m: string) => void;
}) {
  const [rows, setRows] = useState<EmailOptOutRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 350);
  const [offset, setOffset] = useState(0);
  const [addValue, setAddValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      const json = await campaignsApi<{ total: number; rows: EmailOptOutRow[] }>(
        `/email-opt-outs?${params}`,
      );
      setRows(json.rows);
      setTotal(json.total);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load email opt-outs.");
    }
  }, [debouncedSearch, offset, onError]);

  useEffect(() => {
    setOffset(0);
  }, [debouncedSearch]);

  useEffect(() => {
    void load();
  }, [load]);

  const addOptOut = useCallback(async () => {
    const email = addValue.trim();
    if (!email) return;
    setBusy(true);
    try {
      await campaignsApi("/email-opt-outs", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setAddValue("");
      onNotice(`Suppressed ${email} from email.`);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to add opt-out.");
    } finally {
      setBusy(false);
    }
  }, [addValue, load, onError, onNotice]);

  const removeOptOut = useCallback(async () => {
    if (!confirmRemove) return;
    setBusy(true);
    try {
      await campaignsApi(`/email-opt-outs?email=${encodeURIComponent(confirmRemove)}`, {
        method: "DELETE",
      });
      onNotice(`${confirmRemove} can receive email again.`);
      setConfirmRemove(null);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to remove opt-out.");
      setConfirmRemove(null);
    } finally {
      setBusy(false);
    }
  }, [confirmRemove, load, onError, onNotice]);

  return (
    <Card
      title="Email opt-outs"
      actions={
        <div className="flex items-center gap-2">
          <span className="text-sm text-text-muted">{total.toLocaleString()}</span>
          <button type="button" onClick={() => void load()} className={ghostButtonClass}>
            Refresh
          </button>
        </div>
      }
    >
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setOffset(0);
        }}
      >
        <TextInput
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search email…"
        />
        <button type="submit" className={ghostButtonClass}>
          Search
        </button>
      </form>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void addOptOut();
        }}
      >
        <TextInput
          type="email"
          value={addValue}
          onChange={(e) => setAddValue(e.target.value)}
          placeholder="Suppress an address…"
        />
        <button type="submit" disabled={busy || !addValue.trim()} className={ghostButtonClass}>
          Add
        </button>
      </form>

      {rows.length === 0 ? (
        <div className="mt-3">
          <EmptyState title={search ? "No opt-outs match." : "No opt-outs yet."} />
        </div>
      ) : (
        <ul className="mt-3 flex flex-col divide-y divide-border-soft">
          {rows.map((row) => (
            <li key={row.email} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate font-mono text-xs text-text-primary">{row.email}</p>
                <p className="truncate text-[11px] text-text-muted">
                  {row.source} · {formatDate(row.opted_out_at)}
                  {row.last_reason ? ` · “${row.last_reason}”` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmRemove(row.email)}
                className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium text-text-muted hover:text-red-300"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <PaginationRow
        offset={offset}
        total={total}
        count={rows.length}
        onPrev={() => setOffset((v) => Math.max(0, v - PAGE_SIZE))}
        onNext={() => setOffset((v) => v + PAGE_SIZE)}
      />

      <ConfirmModal
        open={confirmRemove !== null}
        title="Remove this opt-out?"
        confirmLabel="Remove"
        danger
        busy={busy}
        onCancel={() => setConfirmRemove(null)}
        onConfirm={() => void removeOptOut()}
      >
        <p>
          <span className="font-mono">{confirmRemove}</span> becomes emailable again. Only
          do this if the person explicitly asked to re-subscribe — emailing someone who
          unsubscribed is a CAN-SPAM violation.
        </p>
      </ConfirmModal>
    </Card>
  );
}

function SmsOptOutsCard({
  onError,
  onNotice,
}: {
  onError: (m: string) => void;
  onNotice: (m: string) => void;
}) {
  const [rows, setRows] = useState<SmsOptOutRow[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 350);
  const [offset, setOffset] = useState(0);
  const [addValue, setAddValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      const json = await smsApi<{ total: number; rows: SmsOptOutRow[] }>(`/opt-outs?${params}`);
      setRows(json.rows);
      setTotal(json.total);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load SMS opt-outs.");
    }
  }, [debouncedSearch, offset, onError]);

  useEffect(() => {
    setOffset(0);
  }, [debouncedSearch]);

  useEffect(() => {
    void load();
  }, [load]);

  const addOptOut = useCallback(async () => {
    const phone = addValue.trim();
    if (!phone) return;
    setBusy(true);
    try {
      await smsApi("/opt-outs", { method: "POST", body: JSON.stringify({ phone }) });
      setAddValue("");
      onNotice(`Suppressed ${phone} from SMS.`);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to add opt-out.");
    } finally {
      setBusy(false);
    }
  }, [addValue, load, onError, onNotice]);

  const removeOptOut = useCallback(async () => {
    if (!confirmRemove) return;
    setBusy(true);
    try {
      await smsApi(`/opt-outs?phone=${encodeURIComponent(confirmRemove)}`, { method: "DELETE" });
      onNotice(`${confirmRemove} can receive SMS again.`);
      setConfirmRemove(null);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to remove opt-out.");
      setConfirmRemove(null);
    } finally {
      setBusy(false);
    }
  }, [confirmRemove, load, onError, onNotice]);

  return (
    <Card
      title="SMS opt-outs"
      actions={
        <div className="flex items-center gap-2">
          <span className="text-sm text-text-muted">{total.toLocaleString()}</span>
          <button type="button" onClick={() => void load()} className={ghostButtonClass}>
            Refresh
          </button>
        </div>
      }
    >
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setOffset(0);
        }}
      >
        <TextInput
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search phone…"
        />
        <button type="submit" className={ghostButtonClass}>
          Search
        </button>
      </form>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void addOptOut();
        }}
      >
        <TextInput
          type="tel"
          value={addValue}
          onChange={(e) => setAddValue(e.target.value)}
          placeholder="Suppress a number…"
        />
        <button type="submit" disabled={busy || !addValue.trim()} className={ghostButtonClass}>
          Add
        </button>
      </form>

      {rows.length === 0 ? (
        <div className="mt-3">
          <EmptyState title={search ? "No opt-outs match." : "No opt-outs yet."} />
        </div>
      ) : (
        <ul className="mt-3 flex flex-col divide-y divide-border-soft">
          {rows.map((row) => (
            <li key={row.phone} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="font-mono text-xs text-text-primary">{row.phone}</p>
                <p className="truncate text-[11px] text-text-muted">
                  {row.source} · {formatDate(row.opted_out_at)}
                  {row.last_message ? ` · “${row.last_message}”` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmRemove(row.phone)}
                className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium text-text-muted hover:text-red-300"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <PaginationRow
        offset={offset}
        total={total}
        count={rows.length}
        onPrev={() => setOffset((v) => Math.max(0, v - PAGE_SIZE))}
        onNext={() => setOffset((v) => v + PAGE_SIZE)}
      />

      <ConfirmModal
        open={confirmRemove !== null}
        title="Remove this opt-out?"
        confirmLabel="Remove"
        danger
        busy={busy}
        onCancel={() => setConfirmRemove(null)}
        onConfirm={() => void removeOptOut()}
      >
        <p>
          <span className="font-mono">{confirmRemove}</span> becomes textable again. Only
          do this if the person explicitly asked to re-subscribe — texting someone who
          said STOP is TCPA exposure ($500–$1,500 per message).
        </p>
      </ConfirmModal>
    </Card>
  );
}

export function SuppressionPanel(props: {
  onError: (m: string) => void;
  onNotice: (m: string) => void;
}): React.JSX.Element {
  const { onError, onNotice } = props;
  return (
    <div className="flex flex-col gap-6">
      <InfoNote>
        These two lists are the single source of truth every sender reads before it sends
        — one-off broadcasts here and the automated campaigns engine alike. Removing an
        entry re-exposes that person everywhere on that channel, not just to this page.
      </InfoNote>
      <div className="grid gap-6 lg:grid-cols-2">
        <EmailOptOutsCard onError={onError} onNotice={onNotice} />
        <SmsOptOutsCard onError={onError} onNotice={onNotice} />
      </div>
    </div>
  );
}
