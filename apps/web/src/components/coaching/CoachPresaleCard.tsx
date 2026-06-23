"use client";

import { useCallback, useEffect, useState } from "react";
import { Megaphone, Loader2 } from "lucide-react";

import {
  CoachingApiError,
  fetchMyPresale,
  updateCoachProfile,
  type MyPresale,
} from "@/lib/coachingApi";

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "—";
}

/**
 * Self-serve presale for the coach's own dashboard: flip presale mode on/off and
 * see the pre-launch signups (phone, no payment) collected on their public page.
 */
export function CoachPresaleCard({ handle }: { handle?: string | null }) {
  const [data, setData] = useState<MyPresale | null>(null);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await fetchMyPresale());
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Could not load presale.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = useCallback(async () => {
    if (!data) return;
    setToggling(true);
    setError(null);
    const next = !data.presale_enabled;
    try {
      await updateCoachProfile({ presale_enabled: next });
      setData((prev) => (prev ? { ...prev, presale_enabled: next } : prev));
    } catch (e) {
      setError(e instanceof CoachingApiError ? e.message : "Could not update presale.");
    } finally {
      setToggling(false);
    }
  }, [data]);

  const copyNumbers = useCallback(async () => {
    if (!data?.leads.length) return;
    await navigator.clipboard.writeText(data.leads.map((l) => l.phone).join(", "));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }, [data]);

  const enabled = Boolean(data?.presale_enabled);

  return (
    <section className="rounded-2xl border border-border-soft bg-surface p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
            <Megaphone size={18} />
          </div>
          <div>
            <h2 className="text-[16px] font-bold text-text-primary">Presale mode</h2>
            <p className="mt-0.5 max-w-md text-[13px] leading-relaxed text-text-muted">
              Collect interested clients (phone, no payment) before you launch. Your public
              page shows a signup form instead of the buy button while this is on.
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          disabled={toggling || loading || !data}
          onClick={() => void toggle()}
          className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${
            enabled ? "bg-primary" : "bg-border-soft"
          }`}
        >
          <span
            className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition ${
              enabled ? "left-[22px]" : "left-0.5"
            }`}
          />
        </button>
      </div>

      {error ? <p className="mt-3 text-[13px] text-red-300">{error}</p> : null}

      {loading ? (
        <p className="mt-4 flex items-center gap-2 text-[13px] text-text-muted">
          <Loader2 className="animate-spin" size={14} /> Loading…
        </p>
      ) : data && (enabled || data.total > 0) ? (
        <>
          {enabled && handle ? (
            <p className="mt-4 text-[12.5px] text-text-muted">
              Share your presale link:{" "}
              <span className="font-medium text-text-secondary">fitfo.app/{handle}</span>
            </p>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-6">
            <div>
              <p className="text-2xl font-bold text-text-primary">{data.total}</p>
              <p className="text-[11px] uppercase tracking-wide text-text-muted">signups</p>
            </div>
            <div>
              <p className="text-2xl font-bold text-text-primary">{data.notified}</p>
              <p className="text-[11px] uppercase tracking-wide text-text-muted">notified</p>
            </div>
            {data.leads.length > 0 ? (
              <button
                type="button"
                onClick={() => void copyNumbers()}
                className="ml-auto rounded-lg border border-border-soft px-3 py-2 text-[12px] font-medium text-text-secondary transition hover:border-primary/40 hover:text-text-primary"
              >
                {copied ? "Copied ✓" : "Copy all numbers"}
              </button>
            ) : null}
          </div>

          {data.leads.length === 0 ? (
            <p className="mt-5 text-[13px] text-text-muted">
              No presale signups yet. Turn presale on and share your link to start collecting.
            </p>
          ) : (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="text-text-muted">
                  <tr className="border-b border-border-soft">
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium">Phone</th>
                    <th className="px-3 py-2 font-medium">Email</th>
                    <th className="px-3 py-2 font-medium">Joined</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.leads.map((l) => (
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
