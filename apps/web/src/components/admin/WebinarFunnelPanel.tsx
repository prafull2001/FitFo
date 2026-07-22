"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  COACHES_API_BASE,
  coachAdminApi,
  type CoachSummary,
} from "@/components/admin/coachAdminShared";

type FunnelBucket = "signed_up" | "attended" | "no_show" | "unmatched_signups" | "walk_ins";

type WebinarAudience = "signed_up" | "attended" | "no_show" | "unmatched_signups";

interface LiveSessionOption {
  id: string;
  title: string | null;
  status: string;
  is_public: boolean;
  scheduled_start_at: string | null;
  started_at: string | null;
}

interface FunnelLeadRow {
  lead_id?: string;
  name: string | null;
  phone: string | null;
  email?: string | null;
  signed_up_at?: string | null;
  notified_at?: string | null;
  profile_id?: string | null;
  attendance_status: string;
  display_name?: string | null;
  joined_at?: string | null;
}

interface WebinarFunnelResponse {
  session_id: string;
  session_title: string | null;
  session_status: string | null;
  session_started_at: string | null;
  summary: {
    signed_up: number;
    attended: number;
    no_show: number;
    unmatched_signups: number;
    member_walk_ins: number;
    guest_viewers: number;
    total_audience_rows: number;
  };
  signed_up: FunnelLeadRow[];
  attended: FunnelLeadRow[];
  no_show: FunnelLeadRow[];
  unmatched_signups: FunnelLeadRow[];
  walk_ins: FunnelLeadRow[];
}

interface BlastResult {
  candidates: number;
  sent: number;
  failed: number;
  dry_run: boolean;
  queued: boolean;
}

const MESSAGE_MAX = 1200;

const BUCKET_LABELS: Record<FunnelBucket, string> = {
  signed_up: "Signed up",
  attended: "Showed up",
  no_show: "No-show",
  unmatched_signups: "Signed up (no app match)",
  walk_ins: "Walk-ins / guests",
};

const AUDIENCE_OPTIONS: { key: WebinarAudience; label: string }[] = [
  { key: "signed_up", label: "All live signups" },
  { key: "no_show", label: "No-shows only" },
  { key: "attended", label: "Attended only" },
  { key: "unmatched_signups", label: "Signups without app match" },
];

function coachLabel(c: CoachSummary): string {
  return (
    c.brand_name?.trim() ||
    c.name?.trim() ||
    (c.handle ? `@${c.handle}` : null) ||
    c.email?.trim() ||
    c.id.slice(0, 8)
  );
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "—";
}

function firstName(name: string | null | undefined): string {
  return ((name || "").trim().split(/\s+/)[0] || "there").toLowerCase();
}

/** Latest funnel touch for a webinar user row (signup → texted → joined live). */
function mostRecentAction(row: FunnelLeadRow): { label: string; at: string | null } {
  const events: { label: string; at: string | null | undefined }[] = [
    { label: "Signed up", at: row.signed_up_at },
    { label: "Texted", at: row.notified_at },
    { label: "Joined live", at: row.joined_at },
  ];
  let best: { label: string; at: string | null; ts: number } | null = null;
  for (const event of events) {
    const raw = (event.at || "").trim();
    if (!raw) continue;
    const ts = Date.parse(raw);
    if (!Number.isFinite(ts)) continue;
    if (!best || ts >= best.ts) {
      best = { label: event.label, at: raw, ts };
    }
  }
  if (best) return { label: best.label, at: best.at };
  const fallback = (row.attendance_status || "").replace(/_/g, " ").trim();
  return { label: fallback || "—", at: null };
}

function defaultReminderMessage(title: string | null): string {
  const label = (title || "the live stream").trim();
  return `{name}, reminder — ${label} is today. See you there!\n\nreply STOP to opt out.`;
}

function defaultNoShowMessage(title: string | null): string {
  const label = (title || "the live stream").trim();
  return `{name}, we missed you at ${label}. Reply here if you want the replay link.\n\nreply STOP to opt out.`;
}

function smsHref(phone: string | null, body: string): string | null {
  const to = (phone || "").replace(/[^\d+]/g, "");
  if (to.replace(/\D/g, "").length < 7) return null;
  return `sms:${to}?&body=${encodeURIComponent(body)}`;
}

export function WebinarFunnelPanel() {
  const [coaches, setCoaches] = useState<CoachSummary[]>([]);
  const [coachId, setCoachId] = useState("");
  const [sessions, setSessions] = useState<LiveSessionOption[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [funnel, setFunnel] = useState<WebinarFunnelResponse | null>(null);
  const [bucket, setBucket] = useState<FunnelBucket>("signed_up");

  const [audience, setAudience] = useState<WebinarAudience>("signed_up");
  const [message, setMessage] = useState("");
  const [onlyPending, setOnlyPending] = useState(true);

  const [loadingCoaches, setLoadingCoaches] = useState(true);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingFunnel, setLoadingFunnel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blastResult, setBlastResult] = useState<BlastResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await coachAdminApi<CoachSummary[]>(COACHES_API_BASE);
        if (cancelled) return;
        setCoaches(rows);
        if (rows.length > 0) setCoachId(rows[0].id);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load coaches.");
        }
      } finally {
        if (!cancelled) setLoadingCoaches(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!coachId) {
      setSessions([]);
      setSessionId("");
      return;
    }
    let cancelled = false;
    setLoadingSessions(true);
    setError(null);
    (async () => {
      try {
        const json = await coachAdminApi<{ sessions?: LiveSessionOption[] }>(
          `${COACHES_API_BASE}/${encodeURIComponent(coachId)}/live-sessions`,
        );
        if (cancelled) return;
        const list = json.sessions ?? [];
        setSessions(list);
        setSessionId(list[0]?.id ?? "");
      } catch (err) {
        if (!cancelled) {
          setSessions([]);
          setSessionId("");
          setError(err instanceof Error ? err.message : "Failed to load sessions.");
        }
      } finally {
        if (!cancelled) setLoadingSessions(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [coachId]);

  const loadFunnel = useCallback(async () => {
    if (!coachId || !sessionId) return;
    setLoadingFunnel(true);
    setError(null);
    setBlastResult(null);
    try {
      const json = await coachAdminApi<WebinarFunnelResponse>(
        `${COACHES_API_BASE}/${encodeURIComponent(coachId)}/webinar-funnel?session_id=${encodeURIComponent(sessionId)}`,
      );
      setFunnel(json);
      setMessage((prev) =>
        prev.trim() ? prev : defaultReminderMessage(json.session_title),
      );
    } catch (err) {
      setFunnel(null);
      setError(err instanceof Error ? err.message : "Failed to load funnel.");
    } finally {
      setLoadingFunnel(false);
    }
  }, [coachId, sessionId]);

  useEffect(() => {
    void loadFunnel();
  }, [loadFunnel]);

  const rows = useMemo(() => {
    if (!funnel) return [];
    return funnel[bucket] ?? [];
  }, [bucket, funnel]);

  const sendBlast = useCallback(
    async (dryRun: boolean) => {
      if (!coachId || !message.trim()) return;
      if (audience !== "signed_up" && !sessionId) {
        setError("Pick a live session for attended / no-show segments.");
        return;
      }
      setBusy(true);
      setError(null);
      setBlastResult(null);
      try {
        const res = await fetch(
          `${COACHES_API_BASE}/${encodeURIComponent(coachId)}/webinar-blast`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              message: message.trim(),
              dry_run: dryRun,
              only_pending: onlyPending,
              source: "live",
              webinar_audience: audience,
              session_id: sessionId || null,
            }),
          },
        );
        const json = (await res.json()) as BlastResult & { detail?: string };
        if (!res.ok) throw new Error(json.detail || `Request failed (${res.status}).`);
        setBlastResult(json);
        if (!dryRun) void loadFunnel();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Blast failed.");
      } finally {
        setBusy(false);
      }
    },
    [audience, coachId, loadFunnel, message, onlyPending, sessionId],
  );

  const summary = funnel?.summary;

  return (
    <section className="mt-8 rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <h2 className="font-display text-lg font-bold text-text-primary sm:text-xl">
        Live stream user tracking
      </h2>
      <p className="mt-1 text-sm text-text-secondary">
        Track everyone who showed up to the live and where they initially came
        from — pre-sale, the live link, or already in the app. Send SMS manually —
        nothing goes out automatically.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <select
          value={coachId}
          disabled={loadingCoaches}
          onChange={(e) => setCoachId(e.target.value)}
          aria-label="Coach"
          className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50 disabled:opacity-60"
        >
          {loadingCoaches ? (
            <option>Loading coaches…</option>
          ) : (
            coaches.map((c) => (
              <option key={c.id} value={c.id}>
                {coachLabel(c)}
              </option>
            ))
          )}
        </select>

        <select
          value={sessionId}
          disabled={loadingSessions || sessions.length === 0}
          onChange={(e) => setSessionId(e.target.value)}
          aria-label="Live session"
          className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50 disabled:opacity-60"
        >
          {loadingSessions ? (
            <option>Loading sessions…</option>
          ) : sessions.length === 0 ? (
            <option>No live sessions</option>
          ) : (
            sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {(s.title || "Untitled").trim()} · {s.status}
                {s.is_public ? " · public" : ""} · {fmtDate(s.started_at || s.scheduled_start_at)}
              </option>
            ))
          )}
        </select>
      </div>

      {summary ? (
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(
            [
              ["signed_up", summary.signed_up],
              ["attended", summary.attended],
              ["no_show", summary.no_show],
              ["unmatched_signups", summary.unmatched_signups],
            ] as const
          ).map(([key, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setBucket(key)}
              className={`rounded-xl border px-3 py-2 text-left transition ${
                bucket === key
                  ? "border-primary/40 bg-primary/10"
                  : "border-border-soft bg-surface-muted hover:border-border"
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider text-text-muted">
                {BUCKET_LABELS[key]}
              </div>
              <div className="mt-1 text-xl font-bold text-text-primary">{count}</div>
            </button>
          ))}
        </div>
      ) : null}

      {summary ? (
        <p className="mt-2 text-xs text-text-muted">
          Walk-ins / guests: {summary.member_walk_ins + summary.guest_viewers} · Total
          audience joins: {summary.total_audience_rows}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {(Object.keys(BUCKET_LABELS) as FunnelBucket[]).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setBucket(key)}
            className={`rounded-full border px-3 py-1 text-xs font-medium ${
              bucket === key
                ? "border-primary/40 bg-primary/15 text-primary"
                : "border-border-soft text-text-secondary"
            }`}
          >
            {BUCKET_LABELS[key]}
          </button>
        ))}
        <button
          type="button"
          disabled={loadingFunnel || !sessionId}
          onClick={() => void loadFunnel()}
          className="ml-auto rounded-lg border border-border-soft px-3 py-1 text-xs text-text-secondary disabled:opacity-40"
        >
          {loadingFunnel ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <div className="mt-4 overflow-x-auto rounded-xl border border-border-soft">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-border-soft bg-surface-muted text-xs uppercase tracking-wide text-text-muted">
            <tr>
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2">Phone</th>
              <th className="px-3 py-2">Attendance</th>
              <th className="px-3 py-2">Last action</th>
              <th className="px-3 py-2">When</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {loadingFunnel ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-text-muted">
                  Loading…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-text-muted">
                  No rows in this bucket.
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => {
                const name = row.name || row.display_name;
                const phone = row.phone;
                const smsBody = message.replace("{name}", firstName(name));
                const href = smsHref(phone ?? null, smsBody);
                const rowKey = row.lead_id || row.profile_id || `${bucket}-${idx}`;
                const action = mostRecentAction(row);
                return (
                  <tr key={rowKey} className="border-b border-border-soft/60">
                    <td className="px-3 py-2 text-text-primary">{name || "—"}</td>
                    <td className="px-3 py-2 font-mono text-xs text-text-secondary">
                      {phone || "—"}
                    </td>
                    <td className="px-3 py-2 capitalize text-text-secondary">
                      {row.attendance_status.replace(/_/g, " ")}
                    </td>
                    <td className="px-3 py-2">
                      <span className="inline-flex rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                        {action.label}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-text-muted">{fmtDate(action.at)}</td>
                    <td className="px-3 py-2">
                      {href ? (
                        <a
                          href={href}
                          className="text-xs font-semibold text-primary hover:underline"
                        >
                          Text
                        </a>
                      ) : (
                        <span className="text-xs text-text-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-6 border-t border-border-soft pt-5">
        <h3 className="text-sm font-bold text-text-primary">Manual SMS blast</h3>
        <p className="mt-1 text-xs text-text-muted">
          Preview first. Uses Twilio like other presale blasts.{" "}
          <code className="rounded bg-surface-muted px-1">{"{name}"}</code> is replaced per
          lead.
        </p>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <select
            value={audience}
            onChange={(e) => {
              const next = e.target.value as WebinarAudience;
              setAudience(next);
              if (next === "no_show") {
                setMessage(defaultNoShowMessage(funnel?.session_title ?? null));
              } else if (next === "signed_up") {
                setMessage(defaultReminderMessage(funnel?.session_title ?? null));
              }
            }}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
          >
            {AUDIENCE_OPTIONS.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>

          <label className="flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={onlyPending}
              onChange={(e) => setOnlyPending(e.target.checked)}
            />
            Skip people already texted
          </label>
        </div>

        <textarea
          value={message}
          maxLength={MESSAGE_MAX}
          onChange={(e) => setMessage(e.target.value)}
          rows={4}
          placeholder="SMS message"
          className="mt-3 w-full resize-none rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-text-primary outline-none focus:border-primary/50"
        />

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className="text-xs text-text-muted">{message.length}/{MESSAGE_MAX}</span>
          <button
            type="button"
            disabled={busy || !message.trim()}
            onClick={() => void sendBlast(true)}
            className="rounded-lg border border-border-soft px-3 py-1.5 text-xs font-medium text-text-secondary disabled:opacity-40"
          >
            {busy ? "…" : "Preview count"}
          </button>
          <button
            type="button"
            disabled={busy || !message.trim()}
            onClick={() => void sendBlast(false)}
            className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-40"
          >
            {busy ? "…" : "Send SMS"}
          </button>
        </div>

        {blastResult ? (
          <p className="mt-2 text-sm text-text-secondary">
            {blastResult.dry_run
              ? `Would text ${blastResult.candidates.toLocaleString()} people`
              : blastResult.queued
                ? `Queued — texting ${blastResult.candidates.toLocaleString()} people`
                : `Sent ${blastResult.sent.toLocaleString()} (${blastResult.failed} failed)`}
          </p>
        ) : null}
      </div>

      {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
    </section>
  );
}
