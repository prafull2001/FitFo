"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  AdminPageHeader,
  ADMIN_PAGE_MAIN_CLASS,
} from "@/components/admin/AdminPageHeader";
import { AdminConfirmModal } from "@/components/admin/AdminConfirmModal";

const API = "/api/admin/campaigns";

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

function insideSendWindow(): boolean {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      hour12: false,
    }).format(new Date()),
  );
  return hour >= 14 && hour < 20;
}

function fmtWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function fmtUsd(value: number): string {
  return value.toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, { cache: "no-store", ...init });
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

const STATUS_STYLES: Record<string, { chip: string; bar: string }> = {
  queued: { chip: "bg-surface text-text-muted border border-border-soft", bar: "bg-zinc-500" },
  sent: { chip: "bg-sky-500/15 text-sky-300", bar: "bg-sky-500" },
  delivered: { chip: "bg-emerald-500/15 text-emerald-300", bar: "bg-emerald-500" },
  failed: { chip: "bg-red-500/15 text-red-300", bar: "bg-red-500" },
  skipped: { chip: "bg-amber-500/15 text-amber-300", bar: "bg-amber-500" },
};

function statusStyle(status: string) {
  return (
    STATUS_STYLES[status] ?? {
      chip: "bg-surface text-text-muted border border-border-soft",
      bar: "bg-zinc-500",
    }
  );
}

function StatusChips({ byStatus }: { byStatus: Record<string, number> }) {
  const entries = Object.entries(byStatus ?? {}).filter(([, n]) => n > 0);
  if (entries.length === 0) {
    return <span className="text-xs text-text-muted">no rows</span>;
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      {entries.map(([status, count]) => (
        <span
          key={status}
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusStyle(status).chip}`}
        >
          {count.toLocaleString()} {status}
        </span>
      ))}
    </span>
  );
}

const inputClass =
  "w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50 disabled:opacity-60";
const cardClass = "rounded-2xl border border-border bg-surface p-4 sm:p-5";
const cardTitleClass = "font-display text-lg font-bold text-text-primary";
const ghostButtonClass =
  "rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary hover:text-text-primary disabled:opacity-40";

export default function AdminCampaignsPage() {
  const [config, setConfig] = useState<CampaignConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);

  const [segments, setSegments] = useState<SegmentMeta[]>([]);
  const [coaches, setCoaches] = useState<PickerItem[]>([]);
  const [communities, setCommunities] = useState<PickerItem[]>([]);
  const [optionsError, setOptionsError] = useState<string | null>(null);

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
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [dryRun, setDryRun] = useState<SendSummary | null>(null);
  const [dryRunSnapshot, setDryRunSnapshot] = useState("");
  const [confirmCanary, setConfirmCanary] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);
  const [typedConfirm, setTypedConfirm] = useState("");

  // --- people search (two independent boxes: audience builder and single send) ---
  const [personQuery, setPersonQuery] = useState("");
  const [personResults, setPersonResults] = useState<Person[]>([]);
  const [personSearching, setPersonSearching] = useState(false);
  const [oneQuery, setOneQuery] = useState("");
  const [oneResults, setOneResults] = useState<Person[]>([]);

  // --- active batch ---
  const [activeBatch, setActiveBatch] = useState<string | null>(null);
  const [batchStatus, setBatchStatus] = useState<BatchStatus | null>(null);
  const [failures, setFailures] = useState<SendLogRow[]>([]);
  const pollTicks = useRef(0);

  // --- history ---
  const [history, setHistory] = useState<CampaignRow[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // --- single send ---
  const [oneChannel, setOneChannel] = useState<Channel>("sms");
  const [oneRecipient, setOneRecipient] = useState("");
  const [oneSubject, setOneSubject] = useState("");
  const [oneBody, setOneBody] = useState("");
  const [oneBusy, setOneBusy] = useState(false);
  const [oneError, setOneError] = useState<string | null>(null);
  const [oneResult, setOneResult] = useState<string | null>(null);
  const [confirmOne, setConfirmOne] = useState(false);

  const segmentMeta = useMemo(
    () => segments.find((s) => s.key === segment) ?? null,
    [segments, segment],
  );
  const needs = segmentMeta?.needs ?? null;
  const isSms = channel === "sms";
  const smsSegments = useMemo(() => estimateSegments(body), [body]);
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
    try {
      setConfig(await api<CampaignConfig>("/config"));
      setConfigError(null);
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : "Failed to load config.");
    }
  }, []);

  const loadOptions = useCallback(async () => {
    try {
      const json = await api<{
        segments: SegmentMeta[];
        coaches: PickerItem[];
        communities: PickerItem[];
      }>("/options");
      setSegments(json.segments);
      setCoaches(json.coaches);
      setCommunities(json.communities);
      setOptionsError(null);
    } catch (err) {
      setOptionsError(
        err instanceof Error ? err.message : "Failed to load audience options.",
      );
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const json = await api<{ campaigns: CampaignRow[] }>("?limit=20");
      setHistory(json.campaigns);
      setHistoryError(null);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : "Failed to load history.");
    }
  }, []);

  const refreshBatchStatus = useCallback(async (key: string) => {
    try {
      const status = await api<BatchStatus>(
        `/status/${encodeURIComponent(key)}`,
      );
      setBatchStatus(status);
      if ((status.by_status.failed ?? 0) > 0) {
        const json = await api<{ rows: SendLogRow[] }>(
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

  // Debounced people search.
  useEffect(() => {
    const term = personQuery.trim();
    if (term.length < 2) {
      setPersonResults([]);
      return;
    }
    let cancelled = false;
    setPersonSearching(true);
    const timer = setTimeout(async () => {
      try {
        const json = await api<{ people: Person[] }>(
          `/people?q=${encodeURIComponent(term)}&limit=15`,
        );
        if (!cancelled) setPersonResults(json.people);
      } catch {
        if (!cancelled) setPersonResults([]);
      } finally {
        if (!cancelled) setPersonSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [personQuery]);

  // Same debounce for the single-send box, kept separate so typing in one
  // search field doesn't populate the other's result list.
  useEffect(() => {
    const term = oneQuery.trim();
    if (term.length < 2) {
      setOneResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const json = await api<{ people: Person[] }>(
          `/people?q=${encodeURIComponent(term)}&limit=15`,
        );
        if (!cancelled) setOneResults(json.people);
      } catch {
        if (!cancelled) setOneResults([]);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [oneQuery]);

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
    setError(null);
    try {
      const json = await api<PreviewResult>("/preview", {
        method: "POST",
        body: JSON.stringify({ channel, audience: audienceSpec }),
      });
      setPreview(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preview failed.");
    } finally {
      setBusy(false);
    }
  }, [channel, audienceSpec]);

  const runSend = useCallback(
    async (opts: { dryRun: boolean; limit?: number }) => {
      setBusy(true);
      setError(null);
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
        const json = await api<SendSummary & { batch_key: string }>("/send", {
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
        }
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Request failed.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [
      channel,
      audienceSpec,
      body,
      subject,
      campaignName,
      batchKey,
      composeSnapshot,
      loadHistory,
    ],
  );

  const submitSendOne = useCallback(async () => {
    setOneBusy(true);
    setOneError(null);
    setOneResult(null);
    try {
      const json = await api<{ provider_message_id: string | null; recipient: string }>(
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
      setOneResult(`Sent to ${json.recipient}${json.provider_message_id ? ` (${json.provider_message_id})` : ""}`);
      setConfirmOne(false);
    } catch (err) {
      setOneError(err instanceof Error ? err.message : "Send failed.");
      setConfirmOne(false);
    } finally {
      setOneBusy(false);
    }
  }, [oneChannel, oneRecipient, oneSubject, oneBody]);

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
    <main className={`${ADMIN_PAGE_MAIN_CLASS} flex min-h-dvh flex-col`}>
      <AdminPageHeader
        title="Campaigns"
        description="Send SMS or email to any audience — everyone, paid, a coach's roster, one community, or a hand-picked list. Dry runs are free and send nothing."
        actions={
          isSms ? (
            <span
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                inWindow
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-amber-500/15 text-amber-300"
              }`}
            >
              {inWindow ? "Inside" : "Outside"} the 2–8pm ET send window
            </span>
          ) : null
        }
      />

      {/* Channel readiness */}
      <section className={`${cardClass} mt-6`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className={cardTitleClass}>Channels</h2>
          <button type="button" onClick={() => void loadConfig()} className={ghostButtonClass}>
            Refresh
          </button>
        </div>
        {configError ? (
          <p className="mt-3 text-sm text-red-400">{configError}</p>
        ) : !config ? (
          <p className="mt-3 text-sm text-text-muted">Loading…</p>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {(["sms", "email"] as const).map((key) => {
              const cfg = config[key];
              return (
                <div
                  key={key}
                  className="rounded-xl border border-border-soft px-3 py-2.5"
                >
                  <p className="flex items-center gap-2 text-sm font-medium text-text-primary">
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${cfg.configured ? "bg-emerald-400" : "bg-red-400"}`}
                    />
                    {key === "sms" ? "SMS (Telnyx)" : "Email (Resend)"}
                  </p>
                  <p className="mt-1 text-xs text-text-muted">
                    {cfg.configured ? "Ready" : "Not configured — sends will fail"} ·{" "}
                    {key === "sms"
                      ? cfg.from_number ?? "no sender set"
                      : cfg.from_address}{" "}
                    · {cfg.send_rate_per_sec}/sec
                  </p>
                </div>
              );
            })}
          </div>
        )}
        {config && !config.tables_ready ? (
          <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            Campaign tables are missing — run apps/api/sql/231_campaigns.sql in
            the Supabase SQL editor.
          </p>
        ) : null}
      </section>

      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-3">
          {/* Composer */}
          <section className={cardClass}>
            <h2 className={cardTitleClass}>New campaign</h2>
            <p className="mt-1 text-xs text-text-muted">
              Ship sequence: preview → dry run → canary → send. The full send
              unlocks after a dry run of the exact message.
            </p>

            {/* Channel toggle */}
            <div className="mt-4 inline-flex rounded-xl border border-border p-1">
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

            <div className="mt-4 flex flex-col gap-3">
              {optionsError ? (
                <p className="text-xs text-red-400">{optionsError}</p>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">Audience</span>
                  <select
                    value={segment}
                    onChange={(e) => {
                      setSegment(e.target.value);
                      setPreview(null);
                      setDryRun(null);
                    }}
                    className={inputClass}
                  >
                    {segments.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                  <span className="text-[11px] text-text-muted">
                    {segmentMeta?.description}
                  </span>
                </label>

                {needs === "coach" ? (
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-text-secondary">Coach</span>
                    <select
                      value={coachId}
                      onChange={(e) => {
                        setCoachId(e.target.value);
                        setPreview(null);
                        setDryRun(null);
                      }}
                      className={inputClass}
                    >
                      <option value="">Pick a coach…</option>
                      {coaches.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                {needs === "community" ? (
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-text-secondary">
                      Community
                    </span>
                    <select
                      value={communityId}
                      onChange={(e) => {
                        setCommunityId(e.target.value);
                        setPreview(null);
                        setDryRun(null);
                      }}
                      className={inputClass}
                    >
                      <option value="">Pick a community…</option>
                      {communities.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Campaign name (optional)
                  </span>
                  <input
                    type="text"
                    value={campaignName}
                    onChange={(e) => setCampaignName(e.target.value)}
                    placeholder="August winback"
                    className={inputClass}
                  />
                </label>
              </div>

              {/* Manual recipient builder */}
              {needs === "manual" ? (
                <div className="rounded-xl border border-border-soft p-3">
                  <p className="text-xs font-medium text-text-secondary">
                    Pick people
                  </p>
                  <input
                    type="text"
                    value={personQuery}
                    onChange={(e) => setPersonQuery(e.target.value)}
                    placeholder="Search by name, username, email, or phone…"
                    className={`${inputClass} mt-2`}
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
                              setPicked((prev) =>
                                prev.filter((x) => x.profile_id !== p.profile_id),
                              )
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

                  <textarea
                    value={pastedRecipients}
                    onChange={(e) => setPastedRecipients(e.target.value)}
                    rows={2}
                    placeholder={
                      isSms
                        ? "…or paste phone numbers, one per line"
                        : "…or paste email addresses, one per line"
                    }
                    className={`${inputClass} mt-2 resize-y`}
                  />
                </div>
              ) : null}

              {channel === "email" ? (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">Subject</span>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    maxLength={200}
                    placeholder="Your streak is waiting"
                    className={inputClass}
                  />
                </label>
              ) : null}

              <label className="flex flex-col gap-1">
                <span className="text-xs font-medium text-text-secondary">Message</span>
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={isSms ? 4 : 8}
                  maxLength={isSms ? 1000 : 20000}
                  placeholder={
                    isSms
                      ? "FitFo: … Reply STOP to opt out."
                      : "Write the email. Blank lines become paragraphs."
                  }
                  className={`${inputClass} resize-y`}
                />
              </label>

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
                      onClick={() =>
                        setBody((b) => `${b.trimEnd()} Reply STOP to opt out.`)
                      }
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
                    {estCost !== null ? ` · est ${fmtUsd(estCost)}` : ""}
                  </span>
                ) : null}
              </div>

              {isSms && body.trim() && (!/stop/i.test(body) || !body.startsWith("FitFo")) ? (
                <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                  Marketing texts should open with the FitFo name and include a
                  STOP reminder (carrier + TCPA hygiene).
                </p>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-text-secondary">
                    Batch key (optional)
                  </span>
                  <input
                    type="text"
                    value={batchKey}
                    onChange={(e) => setBatchKey(e.target.value)}
                    placeholder="auto — e.g. winback-2026-08-01"
                    className={inputClass}
                  />
                  <span className="text-[11px] text-text-muted">
                    Re-using a key resumes it idempotently — nobody gets messaged
                    twice.
                  </span>
                </label>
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
                  className="rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-black disabled:opacity-40"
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
                  onClick={() => {
                    setTypedConfirm("");
                    setConfirmSend(true);
                  }}
                  title={
                    dryRunFresh ? undefined : "Run a dry run of this exact message first"
                  }
                  className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  Send to everyone…
                </button>
              </div>

              {error ? <p className="text-sm text-red-400">{error}</p> : null}

              {preview ? (
                <div className="rounded-xl border border-border-soft px-4 py-3">
                  <p className="text-sm font-medium text-text-primary">
                    {preview.audience_label} —{" "}
                    {preview.recipients.toLocaleString()} recipients
                  </p>
                  {preview.sample.length > 0 ? (
                    <p className="mt-1 break-words text-xs text-text-muted">
                      e.g. {preview.sample.map((s) => s.recipient).join(", ")}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-amber-300">
                      Nobody matches — check consent, the picked people, or the
                      channel.
                    </p>
                  )}
                </div>
              ) : null}

              {dryRun ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
                  <p className="font-semibold">Dry run — nothing was sent.</p>
                  <p className="mt-1 text-emerald-200/90">
                    {dryRun.recipients.toLocaleString()} recipients ·{" "}
                    {dryRun.audience_label} · est{" "}
                    {fmtUsd(dryRun.estimated_cost_usd)}
                  </p>
                  {!dryRunFresh ? (
                    <p className="mt-1 text-xs text-amber-300">
                      Message or audience changed since this dry run — run it
                      again to unlock the full send.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>

          {/* Active batch */}
          {activeBatch ? (
            <section className={cardClass}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className={cardTitleClass}>
                  Sending{" "}
                  <span className="font-mono text-sm text-text-secondary">
                    {activeBatch}
                  </span>
                </h2>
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
              </div>
              {!batchStatus || batchStatus.total === 0 ? (
                <p className="mt-3 text-sm text-text-muted">Queueing recipients…</p>
              ) : (
                <>
                  <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-border-soft">
                    {(["delivered", "sent", "failed", "skipped", "queued"] as const).map(
                      (status) => {
                        const count = batchStatus.by_status[status] ?? 0;
                        if (count === 0) return null;
                        return (
                          <div
                            key={status}
                            className={statusStyle(status).bar}
                            style={{ width: `${(count / batchStatus.total) * 100}%` }}
                            title={`${count} ${status}`}
                          />
                        );
                      },
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <StatusChips byStatus={batchStatus.by_status} />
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
            </section>
          ) : null}

          {/* History */}
          <section className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className={cardTitleClass}>Campaign history</h2>
              <button type="button" onClick={() => void loadHistory()} className={ghostButtonClass}>
                Refresh
              </button>
            </div>
            {historyError ? (
              <p className="mt-3 text-sm text-red-400">{historyError}</p>
            ) : history.length === 0 ? (
              <p className="mt-3 text-sm text-text-muted">
                No campaigns yet. Sent campaigns show up here with their audience
                and delivery counts.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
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
                        <td className="py-2 pr-3 uppercase text-text-muted">
                          {row.channel}
                        </td>
                        <td className="max-w-[160px] truncate py-2 pr-3 text-text-muted">
                          {row.audience_label ?? "—"}
                        </td>
                        <td className="whitespace-nowrap py-2 pr-3 text-text-muted">
                          {fmtWhen(row.created_at)}
                        </td>
                        <td className="py-2">
                          <StatusChips byStatus={row.by_status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right column — message one person */}
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-2">
          <section className={cardClass}>
            <h2 className={cardTitleClass}>Message one person</h2>
            <p className="mt-1 text-xs text-text-muted">
              A single real SMS or email. Search a user to fill in their contact,
              or type it directly.
            </p>

            <div className="mt-3 inline-flex rounded-xl border border-border p-1">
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

            <div className="mt-3 flex flex-col gap-3">
              <input
                type="text"
                value={oneQuery}
                onChange={(e) => setOneQuery(e.target.value)}
                placeholder="Search a user to fill in…"
                className={inputClass}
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

              <input
                type="text"
                value={oneRecipient}
                onChange={(e) => setOneRecipient(e.target.value)}
                placeholder={oneChannel === "sms" ? "+1 917 555 1234" : "person@email.com"}
                className={inputClass}
              />
              {oneChannel === "email" ? (
                <input
                  type="text"
                  value={oneSubject}
                  onChange={(e) => setOneSubject(e.target.value)}
                  placeholder="Subject"
                  className={inputClass}
                />
              ) : null}
              <textarea
                value={oneBody}
                onChange={(e) => setOneBody(e.target.value)}
                rows={4}
                placeholder="Message"
                className={`${inputClass} resize-y`}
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
                <span className="text-xs text-text-muted">
                  Opt-outs are still enforced.
                </span>
              </div>
              {oneError ? <p className="text-sm text-red-400">{oneError}</p> : null}
              {oneResult ? (
                <p className="break-words text-sm text-emerald-300">{oneResult}</p>
              ) : null}
            </div>
          </section>
        </div>
      </div>

      {/* Canary confirm */}
      <AdminConfirmModal
        open={confirmCanary}
        title={`Send canary to ${canaryCount}?`}
        confirmLabel={`Send ${canaryCount}`}
        variant="danger"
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
          <p className="mt-1 text-amber-300">
            Heads up: it&apos;s outside the 2–8pm ET window.
          </p>
        ) : null}
      </AdminConfirmModal>

      {/* Single send confirm */}
      <AdminConfirmModal
        open={confirmOne}
        title={`Send one real ${oneChannel === "sms" ? "text" : "email"}?`}
        confirmLabel="Send it"
        variant="danger"
        busy={oneBusy}
        onCancel={() => setConfirmOne(false)}
        onConfirm={() => void submitSendOne()}
      >
        <p>
          Goes to <span className="font-mono">{oneRecipient.trim()}</span> right
          now.
        </p>
      </AdminConfirmModal>

      {/* Full send confirm — typed audience name required */}
      {confirmSend ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          onClick={busy ? undefined : () => setConfirmSend(false)}
        >
          <div
            className="w-full max-w-sm rounded-xl border border-border-soft bg-surface p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="font-display text-base font-bold text-text-primary">
              Send this campaign?
            </h2>
            <div className="mt-1.5 text-xs leading-relaxed text-text-secondary">
              <p>
                {dryRun ? (
                  <>
                    <span className="font-semibold">
                      {dryRun.recipients.toLocaleString()}
                    </span>{" "}
                    real {isSms ? "texts" : "emails"} to{" "}
                    <span className="font-semibold">{dryRun.audience_label}</span>{" "}
                    — est {fmtUsd(dryRun.estimated_cost_usd)}. This cannot be
                    unsent.
                  </>
                ) : (
                  <>Sends to the whole audience. This cannot be unsent.</>
                )}
              </p>
              {isSms && !inWindow ? (
                <p className="mt-1 text-amber-300">
                  It&apos;s outside the 2–8pm ET send window.
                </p>
              ) : null}
              <p className="mt-2">
                Type{" "}
                <span className="font-mono font-semibold">{confirmWord}</span> to
                confirm:
              </p>
              <input
                type="text"
                value={typedConfirm}
                onChange={(e) => setTypedConfirm(e.target.value)}
                autoFocus
                className="mt-1.5 w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm text-text-primary outline-none focus:border-red-500/60"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmSend(false)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-text-muted hover:text-text-primary disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || typedConfirm.trim() !== confirmWord}
                onClick={() => {
                  void runSend({ dryRun: false }).then((ok) => {
                    if (ok) setConfirmSend(false);
                  });
                }}
                className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
              >
                {busy ? "…" : "Send campaign"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
