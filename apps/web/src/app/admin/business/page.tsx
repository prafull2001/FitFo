"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";

const API = "/api/admin/business";

interface BusinessTotals {
  gmv_cents: number;
  platform_fee_cents: number;
  net_cents: number;
  transactions: number;
  total_leads: number;
  open_leads: number;
  paid_leads: number;
  need_outreach: number;
  needs_help: number;
  in_conversation: number;
  collected_mrr_cents: number;
  pipeline_mrr_cents: number;
  projected_mrr_cents: number;
  collected_arr_cents: number;
  pipeline_arr_cents: number;
  projected_arr_cents: number;
  active_clients: number;
  creators: number;
}

interface BusinessCreator {
  coach_id: string;
  name: string | null;
  handle: string | null;
  email: string | null;
  active: boolean;
  presale_leads: number;
  active_clients: number;
  gross_cents: number;
  projected_mrr_cents: number;
}

interface BusinessOffer {
  source: string;
  label: string;
  total: number;
  paid: number;
  open: number;
  projected_mrr_cents: number;
  collected_mrr_cents: number;
}

interface BusinessLead {
  id: string;
  kind: "presale" | "2on1" | string;
  coach_id: string | null;
  coach_name: string | null;
  coach_handle: string | null;
  source: string | null;
  offer_label: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  created_at: string | null;
  notified_at: string | null;
  card_saved_at: string | null;
  pipeline_status: string | null;
  texted_in_at: string | null;
  last_inbound_at: string | null;
  last_inbound_text: string | null;
  last_inbound_intent: string | null;
  launch_opened_at: string | null;
  launch_paid_at: string | null;
  close_stage: string;
  is_paid: boolean;
  pipeline_mrr_cents: number;
  collected_mrr_cents: number;
}

interface BusinessOverview {
  lead_mrr_cents: number;
  totals: BusinessTotals;
  creators: BusinessCreator[];
  offers: BusinessOffer[];
  leads: BusinessLead[];
}

const STAGE_META: Record<string, { label: string; className: string }> = {
  needs_help: { label: "Needs help", className: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
  new: { label: "New — close me", className: "bg-primary/15 text-primary border-primary/30" },
  notified: { label: "Texted", className: "bg-sky-500/10 text-sky-300 border-sky-500/20" },
  card_saved: { label: "Card saved", className: "bg-indigo-500/10 text-indigo-300 border-indigo-500/20" },
  texted_in: { label: "Texted in", className: "bg-sky-500/10 text-sky-300 border-sky-500/20" },
  sent_link: { label: "Link sent", className: "bg-indigo-500/10 text-indigo-300 border-indigo-500/20" },
  ready: { label: "Ready", className: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20" },
  clicked_app: { label: "Clicked app", className: "bg-violet-500/10 text-violet-300 border-violet-500/20" },
  opened_launch: { label: "Opened launch", className: "bg-violet-500/10 text-violet-300 border-violet-500/20" },
  redeemed: { label: "Redeemed", className: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20" },
  paid: { label: "Paid", className: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
};

type StageFilter = "all" | "open" | "needs_help" | "new" | "paid";

function money(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format((cents || 0) / 100);
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "—";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function leadLabel(l: BusinessLead): string {
  return l.name?.trim() || l.phone?.trim() || "Unknown";
}

export default function AdminBusinessPage() {
  const [data, setData] = useState<BusinessOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState<StageFilter>("open");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(API, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(res.status === 401 ? "Admin login required." : `Failed (${res.status})`);
      }
      setData((await res.json()) as BusinessOverview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleLeads = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.leads.filter((l) => {
      if (stageFilter === "open" && l.is_paid) return false;
      if (stageFilter === "paid" && !l.is_paid) return false;
      if (stageFilter === "needs_help" && l.close_stage !== "needs_help") return false;
      if (stageFilter === "new" && l.close_stage !== "new") return false;
      if (!q) return true;
      const hay = [
        l.name,
        l.phone,
        l.email,
        l.coach_name,
        l.coach_handle,
        l.offer_label,
        l.last_inbound_text,
        l.last_inbound_intent,
        l.pipeline_status,
        l.close_stage,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [data, search, stageFilter]);

  const totals = data?.totals;

  return (
    <main className="mx-auto max-w-[1800px] px-4 py-10 sm:px-6 lg:px-10">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-soft pb-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">Admin</p>
          <h1
            className="mt-1 text-3xl font-bold text-text-primary sm:text-4xl"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Business
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-text-secondary">
            GMV, pipeline ARR, and every lead across creators. Each lead = {money(data?.lead_mrr_cents ?? 10_000)}/mo.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary hover:text-text-primary disabled:opacity-50"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error ? (
        <div className="mt-6 rounded-lg border border-red-700/60 bg-red-950/40 p-4 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {totals ? (
        <>
          <section className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="GMV collected" value={money(totals.gmv_cents)} sub={`${totals.transactions} transactions · net ${money(totals.net_cents)}`} />
            <MetricCard label="Collected MRR" value={money(totals.collected_mrr_cents)} sub={`${totals.paid_leads} paid × ${money(data?.lead_mrr_cents ?? 10_000)}/mo`} accent />
            <MetricCard label="Pipeline MRR" value={money(totals.pipeline_mrr_cents)} sub={`${totals.open_leads} open leads to close`} highlight />
            <MetricCard label="Projected ARR" value={money(totals.projected_arr_cents)} sub={`If all ${totals.total_leads} leads convert`} />
          </section>

          <section className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <MetricCard label="Total leads" value={String(totals.total_leads)} sub={`${totals.creators} creators · ${totals.active_clients} active clients`} compact />
            <MetricCard label="Need outreach" value={String(totals.need_outreach)} sub="Never contacted" highlight={totals.need_outreach > 0} compact />
            <MetricCard label="Needs help" value={String(totals.needs_help)} sub="Reply waiting" highlight={totals.needs_help > 0} compact />
            <MetricCard label="In conversation" value={String(totals.in_conversation)} sub="Mid-funnel" compact />
            <MetricCard label="Collected ARR" value={money(totals.collected_arr_cents)} sub={`Pipeline ARR ${money(totals.pipeline_arr_cents)}`} accent compact />
          </section>

          {data!.offers.length > 0 ? (
            <section className="mt-8 overflow-hidden rounded-2xl border border-border bg-surface/60">
              <div className="border-b border-border-soft px-5 py-4">
                <h2 className="text-lg font-bold text-text-primary">2:1 offers</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-border-soft text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                      <th className="px-5 py-3">Offer</th>
                      <th className="px-5 py-3">Signups</th>
                      <th className="px-5 py-3">Paid</th>
                      <th className="px-5 py-3">Open</th>
                      <th className="px-5 py-3">Collected MRR</th>
                      <th className="px-5 py-3">Projected MRR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data!.offers.map((o) => (
                      <tr key={o.source} className="border-b border-border-soft/60 last:border-0">
                        <td className="px-5 py-3 font-medium text-text-primary">{o.label}</td>
                        <td className="px-5 py-3">{o.total}</td>
                        <td className="px-5 py-3 text-emerald-300">{o.paid}</td>
                        <td className="px-5 py-3">{o.open}</td>
                        <td className="px-5 py-3">{money(o.collected_mrr_cents)}</td>
                        <td className="px-5 py-3">{money(o.projected_mrr_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section className="mt-8 overflow-hidden rounded-2xl border border-border bg-surface/60">
            <div className="border-b border-border-soft px-5 py-4">
              <h2 className="text-lg font-bold text-text-primary">Creators</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border-soft text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                    <th className="px-5 py-3">Creator</th>
                    <th className="px-5 py-3">Presale leads</th>
                    <th className="px-5 py-3">Active clients</th>
                    <th className="px-5 py-3">GMV</th>
                    <th className="px-5 py-3">Pipeline MRR</th>
                  </tr>
                </thead>
                <tbody>
                  {data!.creators
                    .filter((c) => c.presale_leads > 0 || c.gross_cents > 0 || c.active_clients > 0)
                    .map((c) => (
                      <tr key={c.coach_id} className="border-b border-border-soft/60 last:border-0">
                        <td className="px-5 py-3">
                          <Link href={`/admin/coaching/${c.coach_id}`} className="font-medium text-primary hover:underline">
                            {c.name || c.handle || "Coach"}
                          </Link>
                          {c.handle ? (
                            <span className="mt-0.5 block text-xs text-text-muted">@{c.handle.replace(/^@/, "")}</span>
                          ) : null}
                        </td>
                        <td className="px-5 py-3">{c.presale_leads}</td>
                        <td className="px-5 py-3">{c.active_clients}</td>
                        <td className="px-5 py-3">{money(c.gross_cents)}</td>
                        <td className="px-5 py-3">{money(c.projected_mrr_cents)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}

      <section className="mt-8 overflow-hidden rounded-2xl border border-border bg-surface/60">
        <div className="flex flex-col gap-4 border-b border-border-soft px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-lg font-bold text-text-primary">All leads — close every one</h2>
            <p className="mt-0.5 text-xs text-text-muted">
              {visibleLeads.length} shown · sorted by urgency (needs help & new first)
            </p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["open", "Open"],
                  ["needs_help", "Needs help"],
                  ["new", "New"],
                  ["paid", "Paid"],
                  ["all", "All"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStageFilter(id)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                    stageFilter === id
                      ? "border-primary/50 bg-primary/15 text-primary"
                      : "border-border-soft bg-surface-muted text-text-secondary hover:border-primary/30"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-2 sm:w-72">
              <Search size={15} className="shrink-0 text-text-muted" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search leads…"
                className="w-full bg-transparent text-sm outline-none placeholder:text-text-muted"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1200px] text-left text-sm">
            <thead>
              <tr className="border-b border-border-soft text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                <th className="px-5 py-3">Lead</th>
                <th className="px-5 py-3">Offer / creator</th>
                <th className="px-5 py-3">Stage</th>
                <th className="px-5 py-3">Last message</th>
                <th className="px-5 py-3">Signed up</th>
                <th className="px-5 py-3">Last activity</th>
                <th className="px-5 py-3">Value</th>
                <th className="px-5 py-3 text-right">Contact</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-text-muted">
                    Loading…
                  </td>
                </tr>
              ) : visibleLeads.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-12 text-center text-text-muted">
                    No leads match.
                  </td>
                </tr>
              ) : (
                visibleLeads.map((lead) => {
                  const stage = STAGE_META[lead.close_stage] ?? {
                    label: lead.close_stage,
                    className: "bg-surface-muted text-text-secondary border-border-soft",
                  };
                  const phone = (lead.phone || "").replace(/\D/g, "");
                  const sms = phone.length >= 7 ? `sms:${lead.phone}` : null;
                  const lastActivity =
                    lead.last_inbound_at ||
                    lead.texted_in_at ||
                    lead.launch_opened_at ||
                    lead.notified_at;

                  return (
                    <tr
                      key={`${lead.kind}-${lead.id}`}
                      className={`border-b border-border-soft/60 last:border-0 ${
                        lead.close_stage === "needs_help"
                          ? "bg-amber-500/5"
                          : lead.close_stage === "new"
                            ? "bg-primary/4"
                            : ""
                      }`}
                    >
                      <td className="px-5 py-3">
                        <p className="font-medium text-text-primary">{leadLabel(lead)}</p>
                        {lead.phone ? (
                          <p className="text-xs text-text-muted">{lead.phone}</p>
                        ) : null}
                        {lead.email ? (
                          <p className="text-xs text-text-muted">{lead.email}</p>
                        ) : null}
                      </td>
                      <td className="px-5 py-3">
                        <p className="text-text-primary">{lead.offer_label}</p>
                        {lead.coach_name ? (
                          <p className="text-xs text-text-muted">{lead.coach_name}</p>
                        ) : null}
                        <p className="text-[10px] uppercase tracking-wide text-text-muted">{lead.kind}</p>
                      </td>
                      <td className="px-5 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${stage.className}`}
                        >
                          {stage.label}
                        </span>
                        {lead.last_inbound_intent ? (
                          <p className="mt-1 text-[10px] text-text-muted">{lead.last_inbound_intent}</p>
                        ) : null}
                      </td>
                      <td className="max-w-[220px] px-5 py-3">
                        <p className="line-clamp-2 text-xs text-text-secondary">
                          {lead.last_inbound_text?.trim() || "—"}
                        </p>
                      </td>
                      <td className="px-5 py-3 text-xs text-text-secondary">{fmtDate(lead.created_at)}</td>
                      <td className="px-5 py-3 text-xs text-text-secondary">{fmtDate(lastActivity)}</td>
                      <td className="px-5 py-3 text-xs">
                        {lead.is_paid ? (
                          <span className="font-semibold text-emerald-300">{money(lead.collected_mrr_cents)}/mo</span>
                        ) : (
                          <span className="text-text-secondary">{money(lead.pipeline_mrr_cents)}/mo potential</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        {sms ? (
                          <a
                            href={sms}
                            className="inline-flex rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary hover:bg-primary/20"
                          >
                            Text
                          </a>
                        ) : (
                          <span className="text-text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

function MetricCard({
  label,
  value,
  sub,
  accent,
  highlight,
  compact,
}: {
  label: string;
  value: string;
  sub: string;
  accent?: boolean;
  highlight?: boolean;
  compact?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border p-4 ${
        highlight
          ? "border-amber-500/30 bg-amber-500/5"
          : accent
            ? "border-emerald-500/25 bg-emerald-500/5"
            : "border-border bg-surface/60"
      } ${compact ? "p-3.5" : ""}`}
    >
      <p className="text-[11px] font-semibold uppercase tracking-wide text-text-muted">{label}</p>
      <p className={`mt-1 font-bold text-text-primary ${compact ? "text-xl" : "text-2xl"}`}>{value}</p>
      <p className="mt-1 text-xs text-text-secondary">{sub}</p>
    </div>
  );
}
