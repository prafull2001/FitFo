"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { SITE_URL } from "@/lib/siteUrls";

import { COACHES_API_BASE, coachAdminApi } from "./coachAdminShared";

interface PresaleLead {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  source: string | null;
  notified_at: string | null;
  created_at: string;
}

interface PresaleResponse {
  presale_enabled: boolean;
  total: number;
  notified: number;
  pending?: number;
  sms_configured?: boolean;
  leads: PresaleLead[];
}

interface BlastResult {
  candidates: number;
  sent: number;
  failed: number;
  dry_run: boolean;
  queued: boolean;
}

const MESSAGE_MAX = 1200;

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "—";
}

function firstName(name: string | null): string {
  return ((name || "").trim().split(/\s+/)[0] || "").trim();
}

function storefrontUrl(handle: string | null | undefined): string {
  const clean = (handle || "").trim().replace(/^@/, "");
  if (!clean) return SITE_URL.replace(/\/$/, "");
  return `${SITE_URL.replace(/\/$/, "")}/${clean}`;
}

function defaultBlastMessage(coachName: string, handle: string | null | undefined): string {
  const label = coachName.trim() || "your coach";
  const url = storefrontUrl(handle);
  return `{name}, ${label}'s coaching is live on FitFo 🔥 lock in your spot: ${url}\n\nreply STOP to opt out.`;
}

function manualTextMessage(
  name: string | null,
  coachName: string,
  handle: string | null | undefined,
): string {
  const first = firstName(name).toLowerCase() || "there";
  const label = coachName.trim() || "your coach";
  const url = storefrontUrl(handle);
  return `hey ${first}, ${label}'s coaching is live — grab your spot: ${url}`;
}

function smsHref(
  phone: string,
  name: string | null,
  coachName: string,
  handle: string | null | undefined,
): string | null {
  const to = (phone || "").replace(/[^\d+]/g, "");
  if (to.replace(/\D/g, "").length < 7) return null;
  return `sms:${to}?&body=${encodeURIComponent(
    manualTextMessage(name, coachName, handle),
  )}`;
}

/** GSM-7 vs UCS-2 segment estimate so the operator sees rough Twilio cost. */
function segmentEstimate(text: string): { encoding: string; segments: number } {
  const unicode = /[^\u0000-\u007F]/.test(text);
  const len = text.length;
  if (!unicode) {
    const segments = len === 0 ? 0 : len <= 160 ? 1 : Math.ceil(len / 153);
    return { encoding: "GSM-7", segments };
  }
  const segments = len === 0 ? 0 : len <= 70 ? 1 : Math.ceil(len / 67);
  return { encoding: "Unicode", segments };
}

/** Per-creator presale: interest signups + launch-day text blast + toggle. */
export function CoachPresalePanel({
  coachId,
  coachHandle,
  coachName,
}: {
  coachId: string;
  coachHandle?: string | null;
  coachName?: string | null;
}) {
  const displayName = (coachName || "").trim() || "your coach";

  const [data, setData] = useState<PresaleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);
  const [copied, setCopied] = useState(false);

  const [message, setMessage] = useState(() => defaultBlastMessage(displayName, coachHandle));
  const [onlyPending, setOnlyPending] = useState(true);
  const [blastBusy, setBlastBusy] = useState(false);
  const [blastError, setBlastError] = useState<string | null>(null);
  const [blastResult, setBlastResult] = useState<BlastResult | null>(null);

  const pending = useMemo(
    () => data?.pending ?? (data ? data.total - data.notified : 0),
    [data],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(
        await coachAdminApi<PresaleResponse>(
          `/api/admin/coaching/coaches/${coachId}/presale`,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load presale leads.");
    } finally {
      setLoading(false);
    }
  }, [coachId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setMessage(defaultBlastMessage(displayName, coachHandle));
  }, [displayName, coachHandle]);

  const toggle = useCallback(async () => {
    if (!data) return;
    setToggling(true);
    setError(null);
    try {
      await coachAdminApi(`${COACHES_API_BASE}/${coachId}`, {
        method: "PATCH",
        body: JSON.stringify({ presale_enabled: !data.presale_enabled }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update.");
    } finally {
      setToggling(false);
    }
  }, [data, coachId, load]);

  const copyNumbers = useCallback(async () => {
    if (!data?.leads.length) return;
    const numbers = data.leads.map((l) => l.phone).join(", ");
    await navigator.clipboard.writeText(numbers);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }, [data]);

  const submitBlast = useCallback(
    async (dryRun: boolean) => {
      const target = onlyPending ? pending : data?.total ?? 0;
      if (!dryRun) {
        const ok = window.confirm(
          `Send this SMS to ${target} signup${target === 1 ? "" : "s"} now? This delivers immediately and cannot be undone.`,
        );
        if (!ok) return;
      }
      setBlastBusy(true);
      setBlastError(null);
      setBlastResult(null);
      try {
        const res = await coachAdminApi<BlastResult & { detail?: string }>(
          `/api/admin/coaching/coaches/${coachId}/presale/blast`,
          {
            method: "POST",
            body: JSON.stringify({
              message: message.trim(),
              only_pending: onlyPending,
              dry_run: dryRun,
            }),
          },
        );
        setBlastResult(res);
        if (!dryRun) void load();
      } catch (e) {
        setBlastError(e instanceof Error ? e.message : "Blast failed.");
      } finally {
        setBlastBusy(false);
      }
    },
    [coachId, message, onlyPending, pending, data?.total, load],
  );

  const canBlast = !blastBusy && message.trim().length > 0;
  const seg = segmentEstimate(message);

  return (
    <section className="mt-8 rounded-2xl border border-border-soft bg-surface p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-text-primary">Presale interest</h2>
          <p className="mt-0.5 text-sm text-text-muted">
            Pre-launch signups (phone, no payment) for the launch-day text blast.
          </p>
        </div>
        <button
          type="button"
          disabled={toggling || !data}
          onClick={() => void toggle()}
          className={`rounded-lg px-3 py-2 text-xs font-semibold transition disabled:opacity-50 ${
            data?.presale_enabled
              ? "bg-primary text-black hover:bg-primary-bright"
              : "border border-border-soft text-text-secondary hover:border-primary/40 hover:text-text-primary"
          }`}
        >
          {toggling
            ? "…"
            : data?.presale_enabled
              ? "Presale ON — turn off"
              : "Turn presale ON"}
        </button>
      </div>

      {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}

      {loading ? (
        <p className="mt-4 text-sm text-text-muted">Loading…</p>
      ) : data ? (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-6">
            <div>
              <p className="text-2xl font-bold text-text-primary">{data.total}</p>
              <p className="text-xs text-text-muted">signups</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-text-primary">{data.notified}</p>
              <p className="text-xs text-text-muted">notified</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-primary">{pending}</p>
              <p className="text-xs text-text-muted">waiting</p>
            </div>
            {data.leads.length > 0 ? (
              <button
                type="button"
                onClick={() => void copyNumbers()}
                className="ml-auto rounded-lg border border-border-soft px-3 py-2 text-xs font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
              >
                {copied ? "Copied ✓" : "Copy all numbers"}
              </button>
            ) : null}
          </div>

          {data.leads.length > 0 ? (
            <div className="mt-6 rounded-xl border border-border-soft bg-surface-muted/40 p-4 sm:p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">
                Twilio SMS
              </p>
              <h3 className="mt-1 text-base font-bold text-text-primary">Launch text blast</h3>
              <p className="mt-1 text-sm text-text-muted">
                Text everyone on this waitlist that coaching is live. Preview never delivers.
              </p>

              {data.sms_configured === false ? (
                <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
                  Twilio SMS isn&apos;t configured on the API yet. Set{" "}
                  <code className="font-mono">TWILIO_MESSAGING_SERVICE_SID</code> or{" "}
                  <code className="font-mono">TWILIO_SMS_FROM</code> to enable bulk send.
                </div>
              ) : null}

              <div className="mt-4">
                <div className="flex items-baseline justify-between">
                  <label htmlFor="presale-blast-message" className="text-sm font-semibold text-text-primary">
                    Message
                  </label>
                  <span className="text-xs text-text-muted">
                    {message.length}/{MESSAGE_MAX} · ~{seg.segments} SMS ({seg.encoding})
                  </span>
                </div>
                <textarea
                  id="presale-blast-message"
                  value={message}
                  maxLength={MESSAGE_MAX}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={4}
                  className="mt-2 w-full resize-none rounded-xl border border-border bg-surface px-4 py-3 text-sm text-text-primary outline-none focus:border-primary/50"
                />
                <p className="mt-1.5 text-xs text-text-muted">
                  Tip: use <code className="font-mono">{"{name}"}</code> for each person&apos;s first name.
                </p>
              </div>

              <label className="mt-3 flex w-fit cursor-pointer items-center gap-2.5 text-sm text-text-secondary">
                <input
                  type="checkbox"
                  checked={onlyPending}
                  onChange={(e) => setOnlyPending(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                Only people not texted yet ({pending})
              </label>

              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={!canBlast}
                  onClick={() => void submitBlast(true)}
                  className="rounded-full border border-border-soft bg-surface px-4 py-2 text-xs font-semibold text-text-primary transition hover:border-primary/40 disabled:opacity-50"
                >
                  {blastBusy ? "Working…" : "Preview audience"}
                </button>
                <button
                  type="button"
                  disabled={!canBlast || data.sms_configured === false}
                  onClick={() => void submitBlast(false)}
                  className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-black transition hover:bg-primary-bright disabled:opacity-50"
                >
                  {blastBusy ? "Working…" : "Send SMS now"}
                </button>
              </div>

              {blastError ? (
                <p className="mt-3 text-sm text-red-300">{blastError}</p>
              ) : null}

              {blastResult ? (
                <div
                  className={`mt-3 rounded-lg border px-3 py-3 text-sm ${
                    blastResult.dry_run
                      ? "border-border-soft bg-surface text-text-secondary"
                      : "border-primary/30 bg-primary/10 text-text-primary"
                  }`}
                >
                  <p className="font-semibold">
                    {blastResult.dry_run
                      ? "Preview — nothing was sent"
                      : "Queued ✓ — texting in the background"}
                  </p>
                  <p className="mt-1">
                    {blastResult.dry_run ? "Would text" : "Texting"}:{" "}
                    <strong>{blastResult.candidates}</strong> signup
                    {blastResult.candidates === 1 ? "" : "s"}
                  </p>
                  {!blastResult.dry_run ? (
                    <p className="mt-1 text-xs text-text-muted">
                      Refresh in a moment to see notified counts update.
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {data.leads.length === 0 ? (
            <p className="mt-5 text-sm text-text-muted">No presale signups yet.</p>
          ) : (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-text-muted">
                  <tr className="border-b border-border-soft">
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium">Phone</th>
                    <th className="px-3 py-2 font-medium">Email</th>
                    <th className="px-3 py-2 font-medium">Joined</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Text</th>
                  </tr>
                </thead>
                <tbody>
                  {data.leads.map((l) => {
                    const href = smsHref(l.phone, l.name, displayName, coachHandle);
                    const first = firstName(l.name) || "lead";
                    return (
                      <tr key={l.id} className="border-b border-border-soft/60 last:border-0">
                        <td className="px-3 py-2 text-text-primary">{l.name || "—"}</td>
                        <td className="px-3 py-2 font-medium text-text-primary">{l.phone}</td>
                        <td className="px-3 py-2 text-text-secondary">{l.email || "—"}</td>
                        <td className="px-3 py-2 text-text-muted">{fmtDate(l.created_at)}</td>
                        <td className="px-3 py-2">
                          <span className={l.notified_at ? "text-text-muted" : "text-primary"}>
                            {l.notified_at ? "Notified" : "Waiting"}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {href ? (
                            <a
                              href={href}
                              className="inline-flex rounded-full border border-border-soft px-3 py-1 text-xs font-semibold text-text-primary transition hover:border-primary/40"
                            >
                              Text {first}
                            </a>
                          ) : (
                            <span className="text-xs text-text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
