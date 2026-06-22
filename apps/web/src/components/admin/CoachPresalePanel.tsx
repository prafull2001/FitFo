"use client";

import { useCallback, useEffect, useState } from "react";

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
  leads: PresaleLead[];
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : "—";
}

/** Per-creator presale: interest signups + the launch-day phone list + toggle. */
export function CoachPresalePanel({ coachId }: { coachId: string }) {
  const [data, setData] = useState<PresaleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);
  const [copied, setCopied] = useState(false);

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
