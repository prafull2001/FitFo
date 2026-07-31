"use client";

/**
 * One-off broadcast composer, ported from the old /admin/campaigns page.
 *
 * This still talks to /api/admin/campaigns/* (the broadcast/one-off send
 * service) — NOT /api/admin/marketing/* (the new journeys engine, see
 * ./api.ts). The two are separate backend services with separate tables;
 * merging their UIs into tabs does not merge their data models.
 *
 * The preview -> dry run -> canary -> full send sequence, the typed-audience
 * confirmation, and the dryRunFresh staleness guard are load-bearing TCPA/
 * cost-control gates, not UI polish — a mistake here is a real message to a
 * real audience. Behaviour is preserved exactly from the source page.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  Card,
  ConfirmModal,
  Field,
  Select,
  StatChips,
  TextArea,
  TextInput,
  WarnNote,
  dangerButtonClass,
  formatDate,
  formatUsd,
  ghostButtonClass,
  labelClass,
  primaryButtonClass,
  useDebounced,
} from "./ui";

const CAMPAIGNS_API = "/api/admin/campaigns";
const SMS_API = "/api/admin/sms";

type Channel = "sms" | "email";

// Mirrors _GSM_CHARS in apps/api/app/services/sms_marketing.py — the backend
// estimate_segments() is the source of truth; this only powers live feedback.
const GSM_CHARS = new Set(
  (
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?" +
    "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑܧ¿abcdefghijklmnopqrstuvwxyzäöñüà" +
    "^{}\\[~]|€"
  ).split(""),
);

const SMS_COST_PER_SEGMENT = 0.008;
const EMAIL_COST_EACH = 0.0004;

interface SegmentMeta {
  key: string;
  label: string;
  description: string;
  needs: "coach" | "community" | "manual" | null;
}

interface PickerItem {
  id: string;
  name: string;
}

interface ChannelConfig {
  configured: boolean;
  from_number?: string | null;
  from_address?: string | null;
  messaging_profile_set?: boolean;
  webhook_public_key_set?: boolean;
  send_rate_per_sec: string;
  allowed_prefixes?: string;
}

interface CampaignConfig {
  sms: ChannelConfig;
  email: ChannelConfig;
  tables_ready: boolean;
}

/** From /api/admin/sms/config — the SMS page's richer readiness picture. */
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

interface Person {
  profile_id: string;
  name: string;
  username: string | null;
  email: string | null;
  phone: string | null;
  sms_opt_in: boolean;
}

interface PreviewResult {
  channel: string;
  audience_label: string;
  recipients: number;
  sample: { recipient: string; name: string | null }[];
}

interface SendSummary {
  batch_key: string;
  channel: string;
  audience_label: string;
  recipients: number;
  segments_per_message: number | null;
  estimated_cost_usd: number;
  dry_run: boolean;
}

interface CampaignRow {
  batch_key: string;
  name: string | null;
  channel: string;
  audience_label: string | null;
  subject: string | null;
  body: string;
  status: string;
  recipient_count: number;
  created_at: string;
  by_status: Record<string, number>;
}

interface BatchStatus {
  batch_key: string;
  total: number;
  by_status: Record<string, number>;
}

interface SendLogRow {
  recipient: string;
  status: string;
  error: string | null;
  updated_at: string;
}

function estimateSegments(body: string): number {
  if (!body) return 0;
  const chars = Array.from(body);
  const isGsm = chars.every((ch) => GSM_CHARS.has(ch));
  if (isGsm) return body.length <= 160 ? 1 : Math.ceil(body.length / 153);
  return chars.length <= 70 ? 1 : Math.ceil(chars.length / 67);
}

/** The actual offending characters, for a "here's why" message (max 6). */
function nonGsmChars(body: string): string[] {
  const seen = new Set<string>();
  for (const ch of Array.from(body)) {
    if (!GSM_CHARS.has(ch)) seen.add(ch);
    if (seen.size >= 6) break;
  }
  return Array.from(seen);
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

async function apiRequest<T>(
  base: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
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
const smsApi = <T,>(path: string, init?: RequestInit) =>
  apiRequest<T>(SMS_API, path, init);

/** ui.tsx's StatusPill has no bar-fill variant, so the progress bar keeps its
 * own tiny color map. Hues match ui.tsx's StatusPill map for the same statuses. */
const BATCH_BAR_COLOR: Record<string, string> = {
  delivered: "bg-emerald-500",
  sent: "bg-sky-500",
  failed: "bg-red-500",
  skipped: "bg-amber-500",
  queued: "bg-amber-500",
};

function ReadinessDot({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className="flex items-center gap-2 text-sm text-text-secondary">
      <span
        className={`inline-block h-2 w-2 shrink-0 rounded-full ${ok ? "bg-emerald-400" : "bg-red-400"}`}
      />
      {label}
    </span>
  );
}

export function BroadcastPanel(props: {
  onError: (m: string) => void;
  onNotice: (m: string) => void;
}): React.JSX.Element {
  const { onError, onNotice } = props;

  const [config, setConfig] = useState<CampaignConfig | null>(null);
  const [smsHealth, setSmsHealth] = useState<SmsHealthConfig | null>(null);

  const [segments, setSegments] = useState<SegmentMeta[]>([]);
  const [coaches, setCoaches] = useState<PickerItem[]>([]);
  const [communities, setCommunities] = useState<PickerItem[]>([]);

  // --- composer ---
  const [channel, setChannel] = useState<Channel>("sms");
  const [segment, setSegment] = useState("all_users");
  const [coachId, setCoachId] = useState("");
  const [communityId, setCommunityId] = useState("");
  const [picked, setPicked] = useState<Person[]>([]);
  const [pastedRecipients, setPastedRecipients] = useState("");
  const [campaignName, setCampaignName] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [batchKey, setBatchKey] = useState("");
  const [canaryLimit, setCanaryLimit] = useState("10");

  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [dryRun, setDryRun] = useState<SendSummary | null>(null);
  const [dryRunSnapshot, setDryRunSnapshot] = useState("");
  const [confirmCanary, setConfirmCanary] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);

  // --- people search (two independent boxes: audience builder and single send) ---
  const [personQuery, setPersonQuery] = useState("");
  const [personResults, setPersonResults] = useState<Person[]>([]);
  const [personSearching, setPersonSearching] = useState(false);
  const debouncedPersonQuery = useDebounced(personQuery, 300);
  const [oneQuery, setOneQuery] = useState("");
  const [oneResults, setOneResults] = useState<Person[]>([]);
  const debouncedOneQuery = useDebounced(oneQuery, 300);

  // --- active batch ---
  const [activeBatch, setActiveBatch] = useState<string | null>(null);
  const [batchStatus, setBatchStatus] = useState<BatchStatus | null>(null);
  const [failures, setFailures] = useState<SendLogRow[]>([]);
  const pollTicks = useRef(0);

  // --- history ---
  const [history, setHistory] = useState<CampaignRow[]>([]);

  // --- single send ---
  const [oneChannel, setOneChannel] = useState<Channel>("sms");
  const [oneRecipient, setOneRecipient] = useState("");
  const [oneSubject, setOneSubject] = useState("");
  const [oneBody, setOneBody] = useState("");
  const [oneBusy, setOneBusy] = useState(false);
  const [confirmOne, setConfirmOne] = useState(false);

  const segmentMeta = useMemo(
    () => segments.find((s) => s.key === segment) ?? null,
    [segments, segment],
  );
  const needs = segmentMeta?.needs ?? null;
  const isSms = channel === "sms";
  const smsSegments = useMemo(() => estimateSegments(body), [body]);
  const unicodeOffenders = useMemo(() => nonGsmChars(body), [body]);
  const inWindow = insideSendWindow();

  const manualRecipients = useMemo(
    () =>
      pastedRecipients
        .split(/[\s,;]+/)
        .map((v) => v.trim())
        .filter(Boolean),
    [pastedRecipients],
  );

  const audienceSpec = useMemo(
    () => ({
      segment,
      coach_id: coachId || null,
      community_id: communityId || null,
      profile_ids: picked.map((p) => p.profile_id),
      recipients: manualRecipients,
    }),
    [segment, coachId, communityId, picked, manualRecipients],
  );

  const composeSnapshot = JSON.stringify({ channel, audienceSpec, body, subject });
  const dryRunFresh = dryRun !== null && dryRunSnapshot === composeSnapshot;

  const audienceReady =
    (needs !== "coach" || Boolean(coachId)) &&
    (needs !== "community" || Boolean(communityId));
  const manualReady =
    needs !== "manual" || picked.length > 0 || manualRecipients.length > 0;
  const composeReady =
    !busy &&
    body.trim().length > 0 &&
    (channel === "sms" || subject.trim().length > 0) &&
    audienceReady &&
    manualReady;

  const batchKeyValid =
    batchKey.trim() === "" || /^[A-Za-z0-9._-]{1,120}$/.test(batchKey.trim());

  const estCost = preview
    ? isSms
      ? preview.recipients * Math.max(smsSegments, 1) * SMS_COST_PER_SEGMENT
      : preview.recipients * EMAIL_COST_EACH
    : null;

  const loadConfig = useCallback(async () => {
    const [campaignsResult, smsResult] = await Promise.allSettled([
      campaignsApi<CampaignConfig>("/config"),
      smsApi<SmsHealthConfig>("/config"),
    ]);
    if (campaignsResult.status === "fulfilled") {
      setConfig(campaignsResult.value);
    } else {
      onError(
        campaignsResult.reason instanceof Error
          ? campaignsResult.reason.message
          : "Failed to load campaign channel config.",
      );
    }
    if (smsResult.status === "fulfilled") {
      setSmsHealth(smsResult.value);
    } else {
      onError(
        smsResult.reason instanceof Error
          ? smsResult.reason.message
          : "Failed to load SMS channel health.",
      );
    }
  }, [onError]);

  const loadOptions = useCallback(async () => {
    try {
      const json = await campaignsApi<{
        segments: SegmentMeta[];
        coaches: PickerItem[];
        communities: PickerItem[];
      }>("/options");
      setSegments(json.segments);
      setCoaches(json.coaches);
      setCommunities(json.communities);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load audience options.");
    }
  }, [onError]);

  const loadHistory = useCallback(async () => {
    try {
      const json = await campaignsApi<{ campaigns: CampaignRow[] }>("?limit=20");
      setHistory(json.campaigns);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to load campaign history.");
    }
  }, [onError]);

  const refreshBatchStatus = useCallback(async (key: string) => {
    try {
      const status = await campaignsApi<BatchStatus>(`/status/${encodeURIComponent(key)}`);
      setBatchStatus(status);
      if ((status.by_status.failed ?? 0) > 0) {
        const json = await campaignsApi<{ rows: SendLogRow[] }>(
          `/send-log?${new URLSearchParams({ batch_key: key, status: "failed", limit: "20" })}`,
        );
        setFailures(json.rows);
      } else {
        setFailures([]);
      }
    } catch {
      // transient poll failure — keep the last status
    }
  }, []);

  useEffect(() => {
    void loadConfig();
    void loadOptions();
    void loadHistory();
  }, [loadConfig, loadOptions, loadHistory]);

  // Debounced people search for the audience builder.
  useEffect(() => {
    const term = debouncedPersonQuery.trim();
    if (term.length < 2) {
      setPersonResults([]);
      return;
    }
    let cancelled = false;
    setPersonSearching(true);
    void (async () => {
      try {
        const json = await campaignsApi<{ people: Person[] }>(
          `/people?q=${encodeURIComponent(term)}&limit=15`,
        );
        if (!cancelled) setPersonResults(json.people);
      } catch {
        if (!cancelled) setPersonResults([]);
      } finally {
        if (!cancelled) setPersonSearching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [debouncedPersonQuery]);

  // Same search, kept separate so typing in one box doesn't populate the other's results.
  useEffect(() => {
    const term = debouncedOneQuery.trim();
    if (term.length < 2) {
      setOneResults([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const json = await campaignsApi<{ people: Person[] }>(
          `/people?q=${encodeURIComponent(term)}&limit=15`,
        );
        if (!cancelled) setOneResults(json.people);
      } catch {
        if (!cancelled) setOneResults([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [debouncedOneQuery]);

  useEffect(() => {
    if (!activeBatch) return;
    pollTicks.current = 0;
    setBatchStatus(null);
    setFailures([]);
    void refreshBatchStatus(activeBatch);
    const timer = setInterval(() => {
      pollTicks.current += 1;
      if (pollTicks.current > 600) {
        clearInterval(timer);
        return;
      }
      void refreshBatchStatus(activeBatch);
    }, 3000);
    return () => clearInterval(timer);
  }, [activeBatch, refreshBatchStatus]);

  const activeQueued = batchStatus?.by_status.queued ?? 0;
  useEffect(() => {
    if (activeBatch && batchStatus && activeQueued === 0 && pollTicks.current > 3) {
      pollTicks.current = 601; // park the poller; manual refresh still works
    }
  }, [activeBatch, batchStatus, activeQueued]);

  const runPreview = useCallback(async () => {
    setBusy(true);
    try {
      const json = await campaignsApi<PreviewResult>("/preview", {
        method: "POST",
        body: JSON.stringify({ channel, audience: audienceSpec }),
      });
      setPreview(json);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Preview failed.");
    } finally {
      setBusy(false);
    }
  }, [channel, audienceSpec, onError]);

  const runSend = useCallback(
    async (opts: { dryRun: boolean; limit?: number }) => {
      setBusy(true);
      try {
        const payload: Record<string, unknown> = {
          channel,
          audience: audienceSpec,
          body: body.trim(),
          subject: channel === "email" ? subject.trim() : null,
          name: campaignName.trim() || null,
          dry_run: opts.dryRun,
        };
        if (opts.limit !== undefined) payload.limit = opts.limit;
        if (batchKey.trim()) payload.batch_key = batchKey.trim();
        const json = await campaignsApi<SendSummary & { batch_key: string }>("/send", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        if (opts.dryRun) {
          setDryRun(json);
          setDryRunSnapshot(composeSnapshot);
        } else {
          setDryRun(null);
          setActiveBatch(json.batch_key);
          void loadHistory();
          onNotice(
            `Queued ${json.recipients.toLocaleString()} ${isSms ? "texts" : "emails"} — batch ${json.batch_key}.`,
          );
        }
        return true;
      } catch (err) {
        onError(err instanceof Error ? err.message : "Request failed.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [channel, audienceSpec, body, subject, campaignName, batchKey, composeSnapshot, loadHistory, onError, onNotice, isSms],
  );

  const submitSendOne = useCallback(async () => {
    setOneBusy(true);
    try {
      const json = await campaignsApi<{ provider_message_id: string | null; recipient: string }>(
        "/send-one",
        {
          method: "POST",
          body: JSON.stringify({
            channel: oneChannel,
            recipient: oneRecipient.trim(),
            body: oneBody.trim(),
            subject: oneChannel === "email" ? oneSubject.trim() : null,
          }),
        },
      );
      onNotice(
        `Sent to ${json.recipient}${json.provider_message_id ? ` (${json.provider_message_id})` : ""}.`,
      );
      setConfirmOne(false);
      setOneBody("");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Send failed.");
      setConfirmOne(false);
    } finally {
      setOneBusy(false);
    }
  }, [oneChannel, oneRecipient, oneSubject, oneBody, onError, onNotice]);

  const canaryCount = Math.max(1, Number.parseInt(canaryLimit, 10) || 1);
  const confirmWord = segmentMeta?.label ?? segment;

  const addPerson = (person: Person) => {
    setSegment("manual");
    setPicked((prev) =>
      prev.some((p) => p.profile_id === person.profile_id) ? prev : [...prev, person],
    );
    setPersonQuery("");
    setPersonResults([]);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Channel readiness */}
      <Card
        title="Channels"
        actions={
          <div className="flex items-center gap-2">
            {isSms ? (
              <span
                className={`rounded-full px-3 py-1 text-xs font-medium ${
                  inWindow
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-amber-500/15 text-amber-300"
                }`}
              >
                {inWindow ? "Inside" : "Outside"} the 2–8pm ET send window
              </span>
            ) : null}
            <button type="button" onClick={() => void loadConfig()} className={ghostButtonClass}>
              Refresh
            </button>
          </div>
        }
      >
        {!config ? (
          <p className="text-sm text-text-muted">Loading…</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {(["sms", "email"] as const).map((key) => {
              const cfg = config[key];
              return (
                <div key={key} className="rounded-xl border border-border-soft px-3 py-2.5">
                  <p className="flex items-center gap-2 text-sm font-medium text-text-primary">
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${cfg.configured ? "bg-emerald-400" : "bg-red-400"}`}
                    />
                    {key === "sms" ? "SMS (Telnyx)" : "Email (Resend)"}
                  </p>
                  <p className="mt-1 text-xs text-text-muted">
                    {cfg.configured ? "Ready" : "Not configured — sends will fail"} ·{" "}
                    {key === "sms" ? (cfg.from_number ?? "no sender set") : cfg.from_address}{" "}
                    · {cfg.send_rate_per_sec}/sec
                  </p>
                </div>
              );
            })}
          </div>
        )}
        {config && !config.tables_ready ? (
          <div className="mt-3">
            <WarnNote>
              Campaign tables are missing — run apps/api/sql/231_campaigns.sql in the
              Supabase SQL editor.
            </WarnNote>
          </div>
        ) : null}

        {smsHealth ? (
          <div className="mt-4 grid gap-2 border-t border-border-soft pt-4 sm:grid-cols-2 xl:grid-cols-3">
            <ReadinessDot ok={smsHealth.messaging_profile_set} label="Messaging profile pinned" />
            <ReadinessDot ok={smsHealth.webhook_public_key_set} label="Webhook signature key set" />
            <span className="text-sm text-text-secondary">
              STOP/START/HELP autoreply {smsHealth.autoreply_enabled ? "on" : "off"} · allowed
              prefixes {smsHealth.allowed_prefixes}
            </span>
          </div>
        ) : null}
      </Card>

      <div className="grid gap-6 xl:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-3">
          {/* Composer */}
          <Card title="New campaign">
            <p className="-mt-2 mb-4 text-xs text-text-muted">
              Ship sequence: preview → dry run → canary → send. The full send unlocks
              after a dry run of the exact message.
            </p>

            {/* Channel toggle */}
            <div className="mb-4 inline-flex rounded-xl border border-border p-1">
              {(["sms", "email"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setChannel(key);
                    setPreview(null);
                    setDryRun(null);
                  }}
                  className={`rounded-lg px-4 py-1.5 text-xs font-semibold ${
                    channel === key
                      ? "bg-primary text-black"
                      : "text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {key === "sms" ? "SMS" : "Email"}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Audience" hint={segmentMeta?.description}>
                  <Select
                    value={segment}
                    onChange={(e) => {
                      setSegment(e.target.value);
                      setPreview(null);
                      setDryRun(null);
                    }}
                  >
                    {segments.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                {needs === "coach" ? (
                  <Field label="Coach">
                    <Select
                      value={coachId}
                      onChange={(e) => {
                        setCoachId(e.target.value);
                        setPreview(null);
                        setDryRun(null);
                      }}
                    >
                      <option value="">Pick a coach…</option>
                      {coaches.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : null}

                {needs === "community" ? (
                  <Field label="Community">
                    <Select
                      value={communityId}
                      onChange={(e) => {
                        setCommunityId(e.target.value);
                        setPreview(null);
                        setDryRun(null);
                      }}
                    >
                      <option value="">Pick a community…</option>
                      {communities.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ) : null}

                <Field label="Campaign name (optional)">
                  <TextInput
                    type="text"
                    value={campaignName}
                    onChange={(e) => setCampaignName(e.target.value)}
                    placeholder="August winback"
                  />
                </Field>
              </div>

              {/* Manual recipient builder */}
              {needs === "manual" ? (
                <div className="rounded-xl border border-border-soft p-3">
                  <p className={labelClass}>Pick people</p>
                  <TextInput
                    type="text"
                    value={personQuery}
                    onChange={(e) => setPersonQuery(e.target.value)}
                    placeholder="Search by name, username, email, or phone…"
                    className="mt-2"
                  />
                  {personSearching ? (
                    <p className="mt-1 text-[11px] text-text-muted">Searching…</p>
                  ) : null}
                  {personResults.length > 0 ? (
                    <ul className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-border-soft">
                      {personResults.map((p) => (
                        <li key={p.profile_id}>
                          <button
                            type="button"
                            onClick={() => addPerson(p)}
                            className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-border-soft/40"
                          >
                            <span className="min-w-0">
                              <span className="block truncate text-xs text-text-primary">
                                {p.name}
                              </span>
                              <span className="block truncate text-[11px] text-text-muted">
                                {isSms ? p.phone ?? "no phone" : p.email ?? "no email"}
                                {isSms && !p.sms_opt_in ? " · no SMS consent" : ""}
                              </span>
                            </span>
                            <span className="shrink-0 text-[11px] text-primary">Add</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {picked.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {picked.map((p) => (
                        <span
                          key={p.profile_id}
                          className="flex items-center gap-1.5 rounded-full bg-border-soft/60 px-2.5 py-1 text-[11px] text-text-primary"
                        >
                          {p.name}
                          <button
                            type="button"
                            onClick={() =>
                              setPicked((prev) => prev.filter((x) => x.profile_id !== p.profile_id))
                            }
                            className="text-text-muted hover:text-red-300"
                            aria-label={`Remove ${p.name}`}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : null}

                  <TextArea
                    value={pastedRecipients}
                    onChange={(e) => setPastedRecipients(e.target.value)}
                    rows={2}
                    placeholder={
                      isSms
                        ? "…or paste phone numbers, one per line"
                        : "…or paste email addresses, one per line"
                    }
                    className="mt-2 resize-y"
                  />
                </div>
              ) : null}

              {channel === "email" ? (
                <Field label="Subject">
                  <TextInput
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    maxLength={200}
                    placeholder="Your streak is waiting"
                  />
                </Field>
              ) : null}

              <Field label="Message">
                <TextArea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={isSms ? 4 : 8}
                  maxLength={isSms ? 1000 : 20000}
                  placeholder={
                    isSms
                      ? "FitFo: … Reply STOP to opt out."
                      : "Write the email. Blank lines become paragraphs."
                  }
                  className="resize-y"
                />
              </Field>

              {isSms ? (
                <div className="flex flex-wrap items-center gap-2">
                  {!body.startsWith("FitFo") ? (
                    <button
                      type="button"
                      onClick={() => setBody((b) => `FitFo: ${b}`)}
                      className={ghostButtonClass}
                    >
                      + “FitFo:” prefix
                    </button>
                  ) : null}
                  {!/stop/i.test(body) ? (
                    <button
                      type="button"
                      onClick={() => setBody((b) => `${b.trimEnd()} Reply STOP to opt out.`)}
                      className={ghostButtonClass}
                    >
                      + STOP opt-out line
                    </button>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
                {isSms ? (
                  <span>
                    {Array.from(body).length} chars · {smsSegments} segment
                    {smsSegments === 1 ? "" : "s"}/message
                  </span>
                ) : (
                  <span>{body.length} chars</span>
                )}
                {preview ? (
                  <span>
                    {preview.recipients.toLocaleString()} recipients
                    {estCost !== null ? ` · est ${formatUsd(estCost)}` : ""}
                  </span>
                ) : null}
              </div>

              {isSms && unicodeOffenders.length > 0 ? (
                <WarnNote>
                  Non-GSM character{unicodeOffenders.length === 1 ? "" : "s"}{" "}
                  {unicodeOffenders.map((c) => `“${c}”`).join(", ")} in this message —
                  just one of them drops the per-segment budget from 160 to 70 characters
                  (and roughly doubles the per-segment cost).
                </WarnNote>
              ) : null}

              {isSms && body.trim() && (!/stop/i.test(body) || !body.startsWith("FitFo")) ? (
                <WarnNote>
                  Marketing texts should open with the FitFo name and include a STOP
                  reminder (carrier + TCPA hygiene).
                </WarnNote>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Batch key (optional)"
                  hint="Re-using a key resumes it idempotently — nobody gets messaged twice."
                >
                  <TextInput
                    type="text"
                    value={batchKey}
                    onChange={(e) => setBatchKey(e.target.value)}
                    placeholder="auto — e.g. winback-2026-08-01"
                  />
                </Field>
              </div>
              {!batchKeyValid ? (
                <p className="text-xs text-red-400">
                  Batch key must be letters, digits, dot, dash, or underscore.
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-3 border-t border-border-soft pt-3">
                <button
                  type="button"
                  disabled={busy || !audienceReady || !manualReady}
                  onClick={() => void runPreview()}
                  className={ghostButtonClass}
                >
                  {busy ? "…" : "Preview audience"}
                </button>
                <button
                  type="button"
                  disabled={!composeReady || !batchKeyValid}
                  onClick={() => void runSend({ dryRun: true })}
                  className={primaryButtonClass}
                >
                  {busy ? "…" : "Dry run (sends nothing)"}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!composeReady || !batchKeyValid}
                    onClick={() => setConfirmCanary(true)}
                    className="rounded-lg border border-amber-500/40 px-3 py-2 text-xs font-semibold text-amber-300 disabled:opacity-40"
                  >
                    Send canary
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={canaryLimit}
                    onChange={(e) => setCanaryLimit(e.target.value)}
                    aria-label="Canary size"
                    className="w-16 rounded-lg border border-border bg-surface px-2 py-2 text-xs text-text-primary outline-none focus:border-primary/50"
                  />
                </div>
                <button
                  type="button"
                  disabled={!composeReady || !batchKeyValid || !dryRunFresh}
                  onClick={() => setConfirmSend(true)}
                  title={dryRunFresh ? undefined : "Run a dry run of this exact message first"}
                  className={dangerButtonClass}
                >
                  Send to everyone…
                </button>
              </div>

              {preview ? (
                <div className="rounded-xl border border-border-soft px-4 py-3">
                  <p className="text-sm font-medium text-text-primary">
                    {preview.audience_label} — {preview.recipients.toLocaleString()}{" "}
                    recipients
                  </p>
                  {preview.sample.length > 0 ? (
                    <p className="mt-1 break-words text-xs text-text-muted">
                      e.g. {preview.sample.map((s) => s.recipient).join(", ")}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-amber-300">
                      Nobody matches — check consent, the picked people, or the channel.
                    </p>
                  )}
                </div>
              ) : null}

              {dryRun ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
                  <p className="font-semibold">Dry run — nothing was sent.</p>
                  <p className="mt-1 text-emerald-200/90">
                    {dryRun.recipients.toLocaleString()} recipients · {dryRun.audience_label}{" "}
                    · est {formatUsd(dryRun.estimated_cost_usd)}
                  </p>
                  {!dryRunFresh ? (
                    <p className="mt-1 text-xs text-amber-300">
                      Message or audience changed since this dry run — run it again to
                      unlock the full send.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Card>

          {/* Active batch */}
          {activeBatch ? (
            <Card
              title="Sending"
              actions={
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void refreshBatchStatus(activeBatch)}
                    className={ghostButtonClass}
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBatch(null);
                      setBatchStatus(null);
                    }}
                    className={ghostButtonClass}
                  >
                    Close
                  </button>
                </div>
              }
            >
              <p className="-mt-3 mb-3 font-mono text-xs text-text-secondary">{activeBatch}</p>
              {!batchStatus || batchStatus.total === 0 ? (
                <p className="text-sm text-text-muted">Queueing recipients…</p>
              ) : (
                <>
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-border-soft">
                    {(["delivered", "sent", "failed", "skipped", "queued"] as const).map(
                      (status) => {
                        const count = batchStatus.by_status[status] ?? 0;
                        if (count === 0) return null;
                        return (
                          <div
                            key={status}
                            className={BATCH_BAR_COLOR[status] ?? "bg-zinc-500"}
                            style={{ width: `${(count / batchStatus.total) * 100}%` }}
                            title={`${count} ${status}`}
                          />
                        );
                      },
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <StatChips counts={batchStatus.by_status} />
                    <span className="text-xs text-text-muted">
                      {batchStatus.total.toLocaleString()} total
                      {activeQueued > 0 ? " · sending…" : " · settled"}
                    </span>
                  </div>
                  {failures.length > 0 ? (
                    <div className="mt-4 overflow-x-auto">
                      <p className="text-xs font-medium text-red-300">
                        Failures (latest {failures.length})
                      </p>
                      <table className="mt-2 w-full min-w-[420px] text-left text-xs">
                        <tbody>
                          {failures.map((row) => (
                            <tr
                              key={`${row.recipient}-${row.updated_at}`}
                              className="border-t border-border-soft"
                            >
                              <td className="py-1.5 pr-3 font-mono text-text-secondary">
                                {row.recipient}
                              </td>
                              <td className="py-1.5 pr-3 text-text-muted">
                                {row.error ?? "unknown error"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </>
              )}
            </Card>
          ) : null}

          {/* History */}
          <Card
            title="Campaign history"
            actions={
              <button type="button" onClick={() => void loadHistory()} className={ghostButtonClass}>
                Refresh
              </button>
            }
          >
            {history.length === 0 ? (
              <p className="text-sm text-text-muted">
                No campaigns yet. Sent campaigns show up here with their audience and
                delivery counts.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead>
                    <tr className="text-text-muted">
                      <th className="pb-2 pr-3 font-medium">Campaign</th>
                      <th className="pb-2 pr-3 font-medium">Channel</th>
                      <th className="pb-2 pr-3 font-medium">Audience</th>
                      <th className="pb-2 pr-3 font-medium">Sent</th>
                      <th className="pb-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((row) => (
                      <tr
                        key={row.batch_key}
                        onClick={() => setActiveBatch(row.batch_key)}
                        className="cursor-pointer border-t border-border-soft hover:bg-border-soft/30"
                      >
                        <td className="max-w-[180px] truncate py-2 pr-3 text-text-primary">
                          {row.name || row.subject || row.batch_key}
                        </td>
                        <td className="py-2 pr-3 uppercase text-text-muted">{row.channel}</td>
                        <td className="max-w-[160px] truncate py-2 pr-3 text-text-muted">
                          {row.audience_label ?? "—"}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3 text-text-muted">
                          {formatDate(row.created_at)}
                        </td>
                        <td className="py-2">
                          <StatChips counts={row.by_status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        {/* Right column — message one person */}
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-2">
          <Card title="Message one person">
            <p className="-mt-2 mb-3 text-xs text-text-muted">
              A single real SMS or email. Search a user to fill in their contact, or
              type it directly.
            </p>

            <div className="mb-3 inline-flex rounded-xl border border-border p-1">
              {(["sms", "email"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setOneChannel(key)}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                    oneChannel === key
                      ? "bg-primary text-black"
                      : "text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {key === "sms" ? "SMS" : "Email"}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-3">
              <TextInput
                type="text"
                value={oneQuery}
                onChange={(e) => setOneQuery(e.target.value)}
                placeholder="Search a user to fill in…"
              />
              {oneResults.length > 0 ? (
                <ul className="max-h-40 overflow-y-auto rounded-lg border border-border-soft">
                  {oneResults.map((p) => {
                    const contact = oneChannel === "sms" ? p.phone : p.email;
                    return (
                      <li key={`one-${p.profile_id}`}>
                        <button
                          type="button"
                          disabled={!contact}
                          onClick={() => {
                            setOneRecipient(contact ?? "");
                            setOneQuery("");
                            setOneResults([]);
                          }}
                          className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-border-soft/40 disabled:opacity-40"
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-xs text-text-primary">
                              {p.name}
                            </span>
                            <span className="block truncate text-[11px] text-text-muted">
                              {contact ?? `no ${oneChannel === "sms" ? "phone" : "email"}`}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              <TextInput
                type="text"
                value={oneRecipient}
                onChange={(e) => setOneRecipient(e.target.value)}
                placeholder={oneChannel === "sms" ? "+1 917 555 1234" : "person@email.com"}
              />
              {oneChannel === "email" ? (
                <TextInput
                  type="text"
                  value={oneSubject}
                  onChange={(e) => setOneSubject(e.target.value)}
                  placeholder="Subject"
                />
              ) : null}
              <TextArea
                value={oneBody}
                onChange={(e) => setOneBody(e.target.value)}
                rows={4}
                placeholder="Message"
                className="resize-y"
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={
                    oneBusy ||
                    !oneRecipient.trim() ||
                    !oneBody.trim() ||
                    (oneChannel === "email" && !oneSubject.trim())
                  }
                  onClick={() => setConfirmOne(true)}
                  className="rounded-lg border border-amber-500/40 px-3 py-1.5 text-xs font-semibold text-amber-300 disabled:opacity-40"
                >
                  {oneBusy ? "…" : `Send ${oneChannel === "sms" ? "text" : "email"}`}
                </button>
                <span className="text-xs text-text-muted">Opt-outs are still enforced.</span>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* Canary confirm */}
      <ConfirmModal
        open={confirmCanary}
        title={`Send canary to ${canaryCount}?`}
        confirmLabel={`Send ${canaryCount}`}
        danger
        busy={busy}
        onCancel={() => setConfirmCanary(false)}
        onConfirm={() => {
          void runSend({ dryRun: false, limit: canaryCount }).then((ok) => {
            if (ok) setConfirmCanary(false);
          });
        }}
      >
        <p>
          Sends {canaryCount} real {isSms ? "texts" : "emails"} to the first{" "}
          {canaryCount} of this audience.
        </p>
        {isSms && !inWindow ? (
          <p className="text-amber-300">Heads up: it&apos;s outside the 2–8pm ET window.</p>
        ) : null}
      </ConfirmModal>

      {/* Single send confirm */}
      <ConfirmModal
        open={confirmOne}
        title={`Send one real ${oneChannel === "sms" ? "text" : "email"}?`}
        confirmLabel="Send it"
        danger
        busy={oneBusy}
        onCancel={() => setConfirmOne(false)}
        onConfirm={() => void submitSendOne()}
      >
        <p>
          Goes to <span className="font-mono">{oneRecipient.trim()}</span> right now.
        </p>
      </ConfirmModal>

      {/* Full send confirm — typed audience name required */}
      <ConfirmModal
        open={confirmSend}
        title="Send this campaign?"
        confirmLabel={busy ? "Sending…" : "Send campaign"}
        requirePhrase={confirmWord}
        danger
        busy={busy}
        onCancel={() => setConfirmSend(false)}
        onConfirm={() => {
          void runSend({ dryRun: false }).then((ok) => {
            if (ok) setConfirmSend(false);
          });
        }}
      >
        <p>
          {dryRun ? (
            <>
              <span className="font-semibold">{dryRun.recipients.toLocaleString()}</span>{" "}
              real {isSms ? "texts" : "emails"} to{" "}
              <span className="font-semibold">{dryRun.audience_label}</span> — est{" "}
              {formatUsd(dryRun.estimated_cost_usd)}. This cannot be unsent.
            </>
          ) : (
            <>Sends to the whole audience. This cannot be unsent.</>
          )}
        </p>
        {isSms && !inWindow ? (
          <p className="text-amber-300">It&apos;s outside the 2–8pm ET send window.</p>
        ) : null}
      </ConfirmModal>
    </div>
  );
}
