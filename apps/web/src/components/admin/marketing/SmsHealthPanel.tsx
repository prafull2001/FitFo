"use client";

/**
 * SMS channel health, ported from the retired standalone /admin/sms page.
 *
 * Still calls /api/admin/sms/* (the legacy Telnyx service), not
 * /api/admin/marketing/* (see ./api.ts) — composing and sending broadcasts
 * now happens exclusively in BroadcastPanel against /api/admin/campaigns/*;
 * this panel is read-only health/ops surface plus a manual test send.
 */

import { useCallback, useEffect, useState } from "react";

import {
  Card,
  ConfirmModal,
  EmptyState,
  InfoNote,
  StatChips,
  TextArea,
  TextInput,
  WarnNote,
  formatDate,
  ghostButtonClass,
} from "./ui";

const SMS_API = "/api/admin/sms";

interface SmsHealthConfig {
  telnyx_configured: boolean;
  from_number: string | null;
  messaging_profile_set: boolean;
  webhook_public_key_set: boolean;
  tables_ready: boolean;
  send_rate_per_sec: string;
  allowed_prefixes: string;
  autoreply_enabled: boolean;
}

interface InboundRow {
  phone: string;
  to_number: string | null;
  body: string | null;
  keyword: string | null;
  received_at: string;
}

interface BatchRow {
  batch_key: string;
  body: string;
  first_created_at: string | null;
  last_updated_at: string | null;
  total: number;
  by_status: Record<string, number>;
}

async function smsApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${SMS_API}${path}`, { cache: "no-store", ...init });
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

function etHourNow(): number {
  return Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      hour12: false,
    }).format(new Date()),
  );
}

function insideSendWindow(): boolean {
  const hour = etHourNow();
  return hour >= 14 && hour < 20;
}

function SetupDot({ ok }: { ok: boolean }) {
  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${ok ? "bg-emerald-400" : "bg-red-400"}`}
    />
  );
}

const KEYWORD_STYLES: Record<string, string> = {
  stop: "bg-red-500/15 text-red-300",
  start: "bg-emerald-500/15 text-emerald-300",
  help: "bg-amber-500/15 text-amber-300",
};

function KeywordChip({ keyword }: { keyword: string | null }) {
  if (!keyword) {
    return (
      <span className="rounded-full border border-border-soft px-2 py-0.5 text-[11px] text-text-muted">
        reply
      </span>
    );
  }
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${KEYWORD_STYLES[keyword] ?? "bg-surface text-text-muted"}`}
    >
      {keyword}
    </span>
  );
}

export function SmsHealthPanel(props: {
  onError: (m: string) => void;
  onNotice: (m: string) => void;
}): React.JSX.Element {
  const { onError, onNotice } = props;

  const [config, setConfig] = useState<SmsHealthConfig | null>(null);
  const inWindow = insideSendWindow();

  const [testPhone, setTestPhone] = useState("");
  const [testBody, setTestBody] = useState(
    "FitFo: test message from the admin dashboard. Reply STOP to opt out.",
  );
  const [testBusy, setTestBusy] = useState(false);
  const [confirmTest, setConfirmTest] = useState(false);

  const [inbound, setInbound] = useState<InboundRow[]>([]);
  const [inboundTotal, setInboundTotal] = useState(0);

  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(true);

  const loadConfig = useCallback(async () => {
    try {
      setConfig(await smsApi<SmsHealthConfig>("/config"));
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load SMS config.");
    }
  }, [onError]);

  const loadInbound = useCallback(async () => {
    try {
      const json = await smsApi<{ total: number; rows: InboundRow[] }>("/inbound?limit=50");
      setInbound(json.rows);
      setInboundTotal(json.total);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load the inbound log.");
    }
  }, [onError]);

  const loadBatches = useCallback(async () => {
    setBatchesLoading(true);
    try {
      const json = await smsApi<{ batches: BatchRow[] }>("/batches?limit=15");
      setBatches(json.batches);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load recent blasts.");
    } finally {
      setBatchesLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void loadConfig();
    void loadInbound();
    void loadBatches();
  }, [loadConfig, loadInbound, loadBatches]);

  const submitTestSend = useCallback(async () => {
    setTestBusy(true);
    try {
      const json = await smsApi<{
        sent: boolean;
        telnyx_message_id: string | null;
        phone: string;
      }>("/test-send", {
        method: "POST",
        body: JSON.stringify({ phone: testPhone.trim(), body: testBody.trim() }),
      });
      onNotice(
        `Sent to ${json.phone}${json.telnyx_message_id ? ` — ${json.telnyx_message_id}` : ""}.`,
      );
      setConfirmTest(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Test send failed.");
      setConfirmTest(false);
    } finally {
      setTestBusy(false);
    }
  }, [testPhone, testBody, onError, onNotice]);

  return (
    <div className="flex flex-col gap-6">
      {/* Setup */}
      <Card
        title="Setup"
        actions={
          <div className="flex items-center gap-2">
            <span
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                inWindow
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-amber-500/15 text-amber-300"
              }`}
            >
              {inWindow ? "Inside" : "Outside"} the 2–8pm ET send window
            </span>
            <button type="button" onClick={() => void loadConfig()} className={ghostButtonClass}>
              Refresh
            </button>
          </div>
        }
      >
        {!config ? (
          <p className="text-sm text-text-muted">Loading…</p>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <span className="flex items-center gap-2 text-sm text-text-secondary">
                <SetupDot ok={config.telnyx_configured} />
                Telnyx API key + sender
              </span>
              <span className="flex items-center gap-2 text-sm text-text-secondary">
                <SetupDot ok={config.messaging_profile_set} />
                Messaging profile pinned
              </span>
              <span className="flex items-center gap-2 text-sm text-text-secondary">
                <SetupDot ok={config.webhook_public_key_set} />
                Webhook signature key
              </span>
              <span className="flex items-center gap-2 text-sm text-text-secondary">
                <SetupDot ok={config.tables_ready} />
                Database tables (migration 166)
              </span>
            </div>
            <p className="mt-3 text-xs text-text-muted">
              Send rate {config.send_rate_per_sec}/sec · allowed prefixes{" "}
              {config.allowed_prefixes} · STOP/START/HELP auto-replies{" "}
              {config.autoreply_enabled ? "on" : "off"}
            </p>
            {!config.telnyx_configured ? (
              <div className="mt-2">
                <WarnNote>
                  Sends will fail until TELNYX_API_KEY and TELNYX_FROM_NUMBER are set in
                  the API server env. Dry runs and audience counts work without them.
                </WarnNote>
              </div>
            ) : null}
          </>
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-5">
        {/* Recent blasts */}
        <div className="xl:col-span-3">
          <Card
            title="Recent blasts"
            actions={
              <button type="button" onClick={() => void loadBatches()} className={ghostButtonClass}>
                Refresh
              </button>
            }
          >
            {batchesLoading ? (
              <p className="text-sm text-text-muted">Loading…</p>
            ) : batches.length === 0 ? (
              <EmptyState
                title="No blasts yet."
                hint="The first one will show up here with per-status delivery counts."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead>
                    <tr className="text-text-muted">
                      <th className="pb-2 pr-3 font-medium">Batch</th>
                      <th className="pb-2 pr-3 font-medium">Started</th>
                      <th className="pb-2 pr-3 font-medium">Status</th>
                      <th className="pb-2 font-medium">Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.map((batch) => (
                      <tr key={batch.batch_key} className="border-t border-border-soft">
                        <td className="max-w-[160px] truncate py-2 pr-3 font-mono text-text-secondary">
                          {batch.batch_key}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3 text-text-muted">
                          {formatDate(batch.first_created_at)}
                        </td>
                        <td className="py-2 pr-3">
                          <StatChips counts={batch.by_status} />
                        </td>
                        <td className="max-w-[220px] truncate py-2 text-text-muted">
                          {batch.body}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        {/* Right column */}
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-2">
          {/* Test send */}
          <Card title="Test send">
            <p className="-mt-2 mb-3 text-xs text-text-muted">
              One real SMS to a single number (use your own). Costs ~1¢. Any number
              format works — spaces, dashes, and parens are fine.
            </p>
            <div className="flex flex-col gap-3">
              <TextInput
                type="tel"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                placeholder="+1 917 555 1234"
              />
              <TextArea
                value={testBody}
                onChange={(e) => setTestBody(e.target.value)}
                rows={3}
                maxLength={1000}
                className="resize-none"
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={testBusy || !testPhone.trim() || !testBody.trim()}
                  onClick={() => setConfirmTest(true)}
                  className="rounded-lg border border-amber-500/40 px-3 py-1.5 text-xs font-semibold text-amber-300 disabled:opacity-40"
                >
                  {testBusy ? "…" : "Send test SMS"}
                </button>
                <span className="text-xs text-text-muted">
                  Then reply STOP / START / HELP to check the auto-replies.
                </span>
              </div>
            </div>
          </Card>

          {/* Inbound */}
          <Card title="Inbound texts" actions={<span className="text-sm text-text-muted">{inboundTotal.toLocaleString()}</span>}>
            <div className="mb-3">
              <InfoNote>
                Replies are also captured in the new marketing Inbox tab and
                auto-forwarded to support@fitfo.app. This log is the raw webhook record
                underneath that.
              </InfoNote>
            </div>
            {inbound.length === 0 ? (
              <EmptyState
                title="Nothing yet."
                hint="STOP/START/HELP replies and every other inbound text land here via the Telnyx webhook."
              />
            ) : (
              <ul className="flex flex-col divide-y divide-border-soft">
                {inbound.map((row, index) => (
                  <li key={`${row.phone}-${row.received_at}-${index}`} className="py-2">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono text-xs text-text-primary">{row.phone}</span>
                      <span className="flex items-center gap-2">
                        <KeywordChip keyword={row.keyword} />
                        <span className="text-[11px] text-text-muted">
                          {formatDate(row.received_at)}
                        </span>
                      </span>
                    </div>
                    {row.body ? (
                      <p className="mt-1 break-words text-xs text-text-secondary">{row.body}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      <ConfirmModal
        open={confirmTest}
        title="Send 1 real test SMS?"
        confirmLabel="Send it"
        danger
        busy={testBusy}
        onCancel={() => setConfirmTest(false)}
        onConfirm={() => void submitTestSend()}
      >
        <p>
          Sends one live message to <span className="font-mono">{testPhone.trim()}</span>{" "}
          via Telnyx (~1¢). Use your own phone.
        </p>
      </ConfirmModal>
    </div>
  );
}
