"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Search } from "lucide-react";

import type { CohortClient, CohortLead, CohortOverview } from "@/lib/coachingApi";
import {
  LAUNCH_PIPELINE_META,
  canLaunchSms,
  formatLaunchRelative,
  launchLeadPriority,
  matchesLaunchLeadSearch,
  openLaunchLeadSms,
  leadHasCardOnFile,
} from "@/lib/coaching2on1Launch";

type ClientPulse = "on_track" | "at_risk" | "needs_attention" | "new" | "paused" | "other";

const AVATAR_COLORS = [
  "bg-emerald-500/20 text-emerald-300",
  "bg-sky-500/20 text-sky-300",
  "bg-violet-500/20 text-violet-300",
  "bg-amber-500/20 text-amber-300",
  "bg-rose-500/20 text-rose-300",
  "bg-cyan-500/20 text-cyan-300",
];

function clientLabel(c: { preferred_name?: string | null; name?: string | null }): string {
  return c.preferred_name || c.name || "Unnamed";
}

function leadLabel(l: CohortLead): string {
  return l.name?.trim() || l.phone?.trim() || "Unknown";
}

function clientInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

function avatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]!;
}

function formatCheckInTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "-";

  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  const time = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date);

  if (sameDay) return `Today ${time.toLowerCase()}`;
  if (isYesterday) return "Yesterday";
  const days = Math.floor((now.getTime() - date.getTime()) / 86400000);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date);
}

function formatTierLabel(tier: string | null | undefined): string {
  if (!tier) return "-";
  return tier.replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

function clientPulse(c: CohortClient): ClientPulse {
  if (c.status === "paused") return "paused";
  if (c.status !== "active") return "other";

  const createdAt = c.created_at ? new Date(c.created_at).getTime() : 0;
  const isNew = createdAt > 0 && Date.now() - createdAt < 14 * 86400000;
  if (isNew && c.review_flags.length === 0 && c.workouts_this_week > 0) return "new";

  if (c.review_flags.length > 0 || (!c.hit_yesterday && c.workouts_this_week === 0)) {
    return "needs_attention";
  }

  const adherence = c.adherence?.workout_adherence_pct;
  if (adherence != null && adherence < 70) return "at_risk";
  if (c.workouts_this_week === 0) return "at_risk";
  return "on_track";
}

function streakLabel(c: CohortClient): string {
  const days = c.adherence?.days_checked_in;
  if (days == null || days <= 0) return "-";
  return `${days}d`;
}

function adherenceValue(c: CohortClient): number | null {
  const v = c.adherence?.workout_adherence_pct;
  return v == null ? null : Math.round(v);
}

function programLabel(c: CohortClient): string {
  const cycle = c.adherence?.cycle_number;
  const tier = formatTierLabel(c.tier);
  if (cycle != null && tier !== "-") return `${tier} · Cycle ${cycle}`;
  if (cycle != null) return `Cycle ${cycle}`;
  return tier;
}

const PULSE_META: Record<
  ClientPulse,
  { label: string; dot: string; badge: string }
> = {
  on_track: {
    label: "On track",
    dot: "bg-emerald-400",
    badge: "border-emerald-500/20 bg-emerald-500/10 text-emerald-300",
  },
  new: {
    label: "New",
    dot: "bg-sky-400",
    badge: "border-sky-500/20 bg-sky-500/10 text-sky-300",
  },
  at_risk: {
    label: "At risk",
    dot: "bg-amber-400",
    badge: "border-amber-500/20 bg-amber-500/10 text-amber-300",
  },
  needs_attention: {
    label: "Attention",
    dot: "bg-red-400",
    badge: "border-red-500/20 bg-red-500/10 text-red-300",
  },
  paused: {
    label: "Paused",
    dot: "bg-zinc-400",
    badge: "border-border-soft bg-surface-muted text-text-muted",
  },
  other: {
    label: "Inactive",
    dot: "bg-zinc-500",
    badge: "border-border-soft bg-surface-muted text-text-muted",
  },
};

function adherenceBarColor(pct: number | null): string {
  if (pct == null) return "bg-zinc-600";
  if (pct >= 80) return "bg-emerald-500";
  if (pct >= 65) return "bg-amber-400";
  return "bg-red-400";
}

function isToday(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return false;
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(cents / 100));
}

type BentoAccent = "orange" | "emerald" | "sky" | "violet";

const BENTO_ACCENT: Record<
  BentoAccent,
  { glow: string; stroke: string; ring: string; label: string }
> = {
  orange: {
    glow: "rgba(255,90,20,.32)",
    stroke: "#FF6A2C",
    ring: "border-orange-500/20",
    label: "text-orange-300/80",
  },
  emerald: {
    glow: "rgba(52,211,153,.28)",
    stroke: "#34d399",
    ring: "border-emerald-500/20",
    label: "text-emerald-300/80",
  },
  sky: {
    glow: "rgba(56,189,248,.26)",
    stroke: "#38bdf8",
    ring: "border-sky-500/20",
    label: "text-sky-300/80",
  },
  violet: {
    glow: "rgba(167,139,250,.26)",
    stroke: "#a78bfa",
    ring: "border-violet-500/20",
    label: "text-violet-300/80",
  },
};

/**
 * Decorative trend line — visual flair only, not real data.
 */
function Sparkline({
  accent = "orange",
  tall = false,
}: {
  accent?: BentoAccent;
  tall?: boolean;
}) {
  const { stroke } = BENTO_ACCENT[accent];
  const gid = `spark-${accent}${tall ? "-t" : ""}`;
  return (
    <svg
      viewBox="0 0 100 28"
      preserveAspectRatio="none"
      className={`w-full ${tall ? "mt-auto h-14" : "mt-3 h-7"}`}
      aria-hidden
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.35" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
        <filter id={`${gid}-glow`}>
          <feGaussianBlur stdDeviation="1.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <path
        d="M0 22 L16 19 L32 21 L48 13 L64 15 L80 8 L100 5 L100 28 L0 28 Z"
        fill={`url(#${gid})`}
      />
      <path
        d="M0 22 L16 19 L32 21 L48 13 L64 15 L80 8 L100 5"
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        filter={`url(#${gid}-glow)`}
      />
    </svg>
  );
}

function BentoTile({
  label,
  value,
  sub,
  accent = "orange",
  className = "",
  hero = false,
  footer,
}: {
  label: string;
  value: ReactNode;
  sub?: string;
  accent?: BentoAccent;
  className?: string;
  hero?: boolean;
  footer?: ReactNode;
}) {
  const tone = BENTO_ACCENT[accent];
  return (
    <div
      className={`group relative flex min-h-[108px] flex-col overflow-hidden rounded-[22px] border bg-surface/80 p-4 backdrop-blur-sm transition-[border-color,box-shadow] duration-300 hover:border-white/14 sm:p-5 ${tone.ring} ${className}`}
      style={{
        boxShadow: `inset 0 1px 0 rgba(255,255,255,.06), 0 20px 50px -28px rgba(0,0,0,.55)`,
      }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -right-6 -top-8 h-32 w-32 rounded-full opacity-70 blur-3xl transition-opacity duration-500 group-hover:opacity-100"
        style={{ background: `radial-gradient(circle, ${tone.glow}, transparent 68%)` }}
      />
      {hero ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.18]"
          style={{
            backgroundImage:
              "linear-gradient(rgba(255,255,255,.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.05) 1px, transparent 1px)",
            backgroundSize: "32px 32px",
            maskImage: "radial-gradient(ellipse 90% 80% at 30% 20%, black, transparent)",
          }}
        />
      ) : null}
      <div className="relative flex flex-1 flex-col">
        <p
          className={`text-[10px] font-semibold uppercase tracking-[0.16em] ${tone.label}`}
        >
          {label}
        </p>
        <p
          className={`mt-2 font-bold tabular-nums leading-none tracking-[-0.04em] text-text-primary ${
            hero ? "text-[clamp(2.25rem,5vw,3.25rem)]" : "text-[clamp(1.75rem,3.5vw,2.125rem)]"
          }`}
          style={{ fontFamily: "var(--font-display)" }}
        >
          {value}
        </p>
        {sub ? (
          <p className="mt-1.5 max-w-[28ch] text-[11px] leading-snug text-text-muted">
            {sub}
          </p>
        ) : null}
        <div className="mt-auto pt-2">{footer ?? <Sparkline accent={accent} tall={hero} />}</div>
      </div>
    </div>
  );
}

function LaunchBentoStats({
  launch,
  joinedClientCount,
  coachingPriceCents,
}: {
  launch: NonNullable<CohortOverview["stats"]>["launch"] & object;
  joinedClientCount: number;
  coachingPriceCents: number | null | undefined;
}) {
  const priceLabel = formatMoney(coachingPriceCents ?? 10_000);
  const joined = launch.joined ?? joinedClientCount;

  return (
    <section className="grid grid-cols-2 gap-3 md:grid-cols-4 md:grid-rows-3 md:gap-4">
      <BentoTile
        label="Projected MRR"
        value={formatMoney(launch.projected_mrr_cents)}
        sub={`${priceLabel} / mo × ${launch.total} signups`}
        accent="orange"
        hero
        className="col-span-2 row-span-2 min-h-[200px] md:min-h-[240px]"
      />
      <BentoTile
        label="Joined"
        value={String(joined)}
        sub={
          launch.recurring != null && launch.recurring > 0
            ? `${launch.recurring} recurring${launch.no_billing ? ` · ${launch.no_billing} no billing` : ""}`
            : "Redeemed a JN- code"
        }
        accent="emerald"
        className="col-span-1"
      />
      <BentoTile
        label="In conversation"
        value={String(launch.in_conversation)}
        sub="Texted in, not joined"
        accent="sky"
        className="col-span-1"
      />
      <BentoTile
        label="Paid"
        value={String(launch.paid)}
        sub={
          launch.needs_help > 0
            ? `${launch.needs_help} need${launch.needs_help === 1 ? "s" : ""} help`
            : "Launch members"
        }
        accent="emerald"
        className="col-span-2"
      />
      <BentoTile
        label="Signups"
        value={String(launch.total)}
        sub="Jacob & Nuno presale list"
        accent="violet"
        className="col-span-1 md:col-span-2"
      />
      <BentoTile
        label="Collected MRR"
        value={formatMoney(launch.collected_mrr_cents)}
        sub={`${priceLabel} / mo × ${launch.paid} paid`}
        accent="emerald"
        className="col-span-1 md:col-span-2"
      />
    </section>
  );
}

function ProgressBar({ pct }: { pct: number }) {
  return (
    <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/8">
      <div
        className="h-full rounded-full bg-emerald-500 transition-all duration-500"
        style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
      />
    </div>
  );
}

export function CoachOverviewPanel({
  overview,
  stats,
  onPick,
  onViewAllClients,
}: {
  overview: CohortOverview;
  stats: CohortOverview["stats"] | undefined;
  onPick: (c: CohortClient) => void;
  onViewAllClients: () => void;
}) {
  const [search, setSearch] = useState("");

  const clients = overview.clients;
  const presaleLeads = overview.leads ?? [];
  const launch = stats?.launch;
  const launchMode = Boolean(launch);
  const leadCount = presaleLeads.length;
  const activeClients = useMemo(
    () => clients.filter((c) => c.status === "active"),
    [clients],
  );
  const pausedCount = useMemo(
    () => clients.filter((c) => c.status === "paused").length,
    [clients],
  );

  const enriched = useMemo(
    () =>
      clients.map((client) => ({
        client,
        pulse: clientPulse(client),
      })),
    [clients],
  );

  const filteredLeads = useMemo(() => {
    const q = search.trim();
    const rows = presaleLeads.filter((l) => {
      if (l.kind === "2on1_presale" && l.code_redeemed_at) {
        return false;
      }
      if (l.kind === "2on1_presale") {
        return matchesLaunchLeadSearch(l, q);
      }
      const ql = q.toLowerCase();
      if (!ql) return true;
      return `${leadLabel(l)} ${l.phone ?? ""} ${l.email ?? ""}`.toLowerCase().includes(ql);
    });
    return [...rows].sort((a, b) => {
      if (a.kind === "2on1_presale" && b.kind === "2on1_presale") {
        return launchLeadPriority(a) - launchLeadPriority(b);
      }
      return (
        new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      );
    });
  }, [presaleLeads, search]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ client }) => {
      if (client.status !== "active") return false;
      if (!q) return true;
      return `${clientLabel(client)} ${client.email ?? ""}`.toLowerCase().includes(q);
    });
  }, [enriched, search]);

  const signupLeadCount = useMemo(
    () =>
      presaleLeads.filter(
        (l) => l.kind === "2on1_presale" && !l.code_redeemed_at,
      ).length,
    [presaleLeads],
  );
  const joinedClientCount = launch?.joined ?? clients.length;

  const visibleLeads = filteredLeads;
  const visibleClients = filteredRows;
  const rosterCount = visibleLeads.length + visibleClients.length;

  const activeCount = stats?.active_clients ?? activeClients.length;
  const totalClients = clients.length;
  const checkedToday =
    stats?.checked_in_today ??
    activeClients.filter((c) => isToday(c.last_activity_at)).length;
  const checkedTodayPct =
    activeCount > 0 ? Math.round((checkedToday / activeCount) * 100) : 0;
  const coachingPriceCents = stats?.coaching_price_cents ?? null;
  const projectedSalesCents =
    coachingPriceCents != null
      ? coachingPriceCents * (totalClients + leadCount)
      : stats?.projected_sales_cents ?? null;
  const projectedClientCount = launchMode ? launch!.total : totalClients + leadCount;
  const annualRevCents =
    projectedSalesCents != null ? projectedSalesCents * 12 : null;

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2
            className="text-[32px] font-bold tracking-[-0.6px] text-text-primary"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {launchMode ? "Launch overview" : "Overview"}
          </h2>
          {launchMode ? (
            <p className="mt-1 text-sm text-text-secondary">
              Jacob & Nuno 2:1 signups · shared between both coaches
            </p>
          ) : null}
        </div>
      </section>

      {launch?.sendblue_configured === false ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          Sendblue isn&apos;t configured on the API yet. Inbound FITFO replies won&apos;t update
          pipeline status until{" "}
          <code className="font-mono text-xs">SENDBLUE_API_KEY</code> is set.
        </div>
      ) : null}

      {launchMode && launch ? (
        <LaunchBentoStats
          launch={launch}
          joinedClientCount={joinedClientCount}
          coachingPriceCents={coachingPriceCents}
        />
      ) : (
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Active clients"
          value={String(activeCount)}
          topRight={
            pausedCount > 0 ? (
              <span className="text-xs text-text-muted">{pausedCount} paused</span>
            ) : null
          }
          sub={
            leadCount > 0
              ? `of ${totalClients} total client${totalClients === 1 ? "" : "s"} · ${leadCount} lead${leadCount === 1 ? "" : "s"}`
              : `of ${totalClients} total client${totalClients === 1 ? "" : "s"}`
          }
          footer={<Sparkline accent="orange" />}
        />

        <StatCard
          label="Checked in today"
          value={String(checkedToday)}
          topRight={
            activeCount > 0 ? (
              <span className="text-xs font-semibold text-emerald-300">{checkedTodayPct}%</span>
            ) : null
          }
          sub={`of ${activeCount} active client${activeCount === 1 ? "" : "s"}`}
          footer={
            activeCount > 0 ? (
              <ProgressBar pct={checkedTodayPct} />
            ) : (
              <Sparkline accent="emerald" />
            )
          }
        />

        <StatCard
          label="Annual rev"
          value={
            annualRevCents != null && coachingPriceCents != null
              ? formatMoney(annualRevCents)
              : "-"
          }
          sub={
            coachingPriceCents != null && projectedSalesCents != null
              ? `${formatMoney(projectedSalesCents)} / mo × 12 · ${projectedClientCount} client${projectedClientCount === 1 ? "" : "s"}`
              : "Set your coaching price"
          }
          footer={<Sparkline accent="orange" />}
        />

        <StatCard
          label="Projected sales rev"
          value={
            projectedSalesCents != null && coachingPriceCents != null
              ? formatMoney(projectedSalesCents)
              : "-"
          }
          sub={
            coachingPriceCents != null
              ? `${formatMoney(coachingPriceCents)} / mo × ${projectedClientCount} client${projectedClientCount === 1 ? "" : "s"}`
              : "Set your coaching price"
          }
          footer={<Sparkline accent="orange" />}
        />
        </section>
      )}

      <section className="overflow-hidden rounded-[24px] border border-border-soft bg-surface">
        <div className="border-b border-border-soft px-5 py-4">
          <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-2 sm:max-w-sm">
            <Search size={15} className="text-text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={launchMode ? "Search name, phone, message, status…" : "Search clients & leads"}
              className="w-full bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted"
            />
          </div>
        </div>

        <div className="max-h-[calc(100vh-10rem)] overflow-auto">
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-b border-border-soft text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">
                <th className="bg-surface px-5 py-5">{launchMode ? "Lead" : "Client"}</th>
                <th className="bg-surface px-5 py-5">{launchMode ? "Billing" : "Program"}</th>
                <th className="bg-surface px-5 py-5">{launchMode ? "Last message" : "Adherence"}</th>
                <th className="bg-surface px-5 py-5">{launchMode ? "Signed up" : "Streak"}</th>
                <th className="bg-surface px-5 py-5">{launchMode ? "Last activity" : "Last check-in"}</th>
                <th className="bg-surface px-5 py-5">Status</th>
                {launchMode ? (
                  <th className="bg-surface px-5 py-5 text-right">Text</th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {rosterCount === 0 ? (
                <tr>
                  <td
                    colSpan={launchMode ? 7 : 6}
                    className="px-5 py-10 text-center text-text-muted"
                  >
                    {activeCount === 0 && leadCount === 0
                      ? launchMode
                        ? signupLeadCount === 0 && joinedClientCount === 0
                          ? "No signups yet."
                          : "No matches for your search."
                        : "No active clients or leads yet."
                      : "No matches for your search."}
                  </td>
                </tr>
              ) : (
                <>
                  {visibleLeads.map((lead) => {
                    if (lead.kind === "2on1_presale") {
                      return (
                        <LaunchLeadRow key={`lead-${lead.id}`} lead={lead} />
                      );
                    }
                    const name = leadLabel(lead);
                    return (
                      <tr
                        key={`lead-${lead.id}`}
                        className="border-b border-border-soft/70 transition last:border-0 hover:bg-surface-muted/40"
                      >
                        <td className="px-5 py-5">
                          <div className="flex items-center gap-3">
                            <div
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarColor(name)}`}
                            >
                              {clientInitials(name)}
                            </div>
                            <div>
                              <span className="font-medium text-text-primary">{name}</span>
                              {lead.phone ? (
                                <span className="mt-0.5 block text-xs text-text-muted">
                                  {lead.phone}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-5 text-text-secondary">Presale</td>
                        <td className="px-5 py-5 text-text-muted">-</td>
                        <td className="px-5 py-5 text-text-muted">-</td>
                        <td className="px-5 py-5 text-text-secondary">
                          {formatCheckInTime(lead.created_at)}
                        </td>
                        <td className="px-5 py-5">
                          <span className="inline-flex items-center gap-2 rounded-full border border-sky-500/20 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
                            Lead
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                  {visibleClients.map(({ client, pulse }) => {
                  const name = clientLabel(client);
                  const pct = adherenceValue(client);
                  const meta = PULSE_META[pulse];
                  return (
                    <tr
                      key={client.id}
                      onClick={() => onPick(client)}
                      className="cursor-pointer border-b border-border-soft/70 transition last:border-0 hover:bg-surface-muted/60"
                    >
                      <td className="px-5 py-5">
                        <div className="flex items-center gap-3">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarColor(name)}`}
                          >
                            {clientInitials(name)}
                          </div>
                          <span className="font-medium text-text-primary">{name}</span>
                        </div>
                      </td>
                      <td className="px-5 py-5">
                        {launchMode ? (
                          <LaunchClientBillingCell client={client} />
                        ) : (
                          <span className="text-text-secondary">{programLabel(client)}</span>
                        )}
                      </td>
                      <td className="px-5 py-5">
                        <div className="flex min-w-[120px] items-center gap-3">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/8">
                            <div
                              className={`h-full rounded-full ${adherenceBarColor(pct)}`}
                              style={{ width: `${pct ?? 0}%` }}
                            />
                          </div>
                          <span className="w-10 text-right text-text-secondary">
                            {pct == null ? "-" : `${pct}%`}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-5 text-text-secondary">{streakLabel(client)}</td>
                      <td className="px-5 py-5 text-text-secondary">
                        {formatCheckInTime(client.last_activity_at)}
                      </td>
                      <td className="px-5 py-5">
                        {launchMode ? (
                          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            Joined
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium ${meta.badge}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                            {meta.label}
                          </span>
                        )}
                      </td>
                      {launchMode ? <td className="px-5 py-5" /> : null}
                    </tr>
                  );
                })}
                </>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-soft px-5 py-4 text-sm">
          <span className="text-text-muted">
            Showing {rosterCount} of {activeCount + leadCount} client
            {activeCount + leadCount === 1 ? "" : "s"} & leads
          </span>
          {activeCount + leadCount > 0 ? (
            <button
              type="button"
              onClick={onViewAllClients}
              className="inline-flex items-center gap-1 font-medium text-primary transition hover:text-primary-bright"
            >
              View all
              <ChevronRight size={16} />
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function launchBillingMeta(status: string | undefined): { label: string; badge: string } {
  switch (status) {
    case "active":
      return {
        label: "Recurring",
        badge: "border-emerald-500/20 bg-emerald-500/10 text-emerald-300",
      };
    case "cancel_pending":
      return {
        label: "Cancel pending",
        badge: "border-amber-500/20 bg-amber-500/10 text-amber-300",
      };
    case "lapsed":
      return {
        label: "Lapsed",
        badge: "border-red-500/20 bg-red-500/10 text-red-300",
      };
    case "paid_unlinked":
      return {
        label: "Paid · sync billing",
        badge: "border-sky-500/20 bg-sky-500/10 text-sky-300",
      };
    case "no_billing":
    default:
      return {
        label: "No billing",
        badge: "border-zinc-500/20 bg-zinc-500/10 text-text-muted",
      };
  }
}

function LaunchClientBillingCell({ client }: { client: CohortClient }) {
  const billing = client.launch_billing;
  const meta = launchBillingMeta(billing?.status);
  const periodEnd = billing?.current_period_end
    ? formatCheckInTime(billing.current_period_end)
    : null;
  return (
    <div className="space-y-1">
      <span
        className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium ${meta.badge}`}
      >
        {meta.label}
      </span>
      {billing?.status === "cancel_pending" && periodEnd ? (
        <span className="block text-xs text-text-muted">Ends {periodEnd}</span>
      ) : billing?.status === "active" && periodEnd ? (
        <span className="block text-xs text-text-muted">Renews {periodEnd}</span>
      ) : null}
    </div>
  );
}

function LaunchLeadRow({ lead }: { lead: CohortLead }) {
  const name = leadLabel(lead);
  const pipeline = (lead.pipeline_status || "").trim();
  const meta = pipeline ? LAUNCH_PIPELINE_META[pipeline] : null;
  const isPaid = Boolean(lead.launch_paid_at);
  const preview = (lead.last_inbound_text || "").trim();
  const canText = canLaunchSms(lead.phone);
  const activityAt = lead.last_inbound_at || lead.texted_in_at || lead.created_at;
  const [textBusy, setTextBusy] = useState(false);

  return (
    <tr
      className={`border-b border-border-soft/70 transition last:border-0 hover:bg-surface-muted/40 ${
        pipeline === "needs_help" ? "bg-amber-500/5" : ""
      }`}
    >
      <td className="px-5 py-5">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarColor(name)}`}
          >
            {clientInitials(name)}
          </div>
          <div className="min-w-0">
            <span className="font-medium text-text-primary">{name}</span>
            {lead.phone ? (
              <span className="mt-0.5 block text-xs text-text-muted">{lead.phone}</span>
            ) : null}
          </div>
        </div>
      </td>
      <td className="px-5 py-5">
        {meta ? (
          <span
            className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
          >
            {meta.label}
          </span>
        ) : (
          <span className="text-text-muted">-</span>
        )}
      </td>
      <td className="max-w-[200px] px-5 py-5">
        {preview ? (
          <span className="line-clamp-2 text-xs text-text-secondary" title={preview}>
            {preview}
          </span>
        ) : (
          <span className="text-text-muted">-</span>
        )}
      </td>
      <td className="px-5 py-5 text-xs text-text-secondary">
        {formatCheckInTime(lead.created_at)}
      </td>
      <td className="px-5 py-5 text-xs text-text-secondary">{formatLaunchRelative(activityAt)}</td>
      <td className="px-5 py-5">
        <div className="flex flex-wrap gap-1.5">
          {isPaid ? (
            <span className="inline-flex rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
              Paid
            </span>
          ) : null}
          {lead.last_inbound_intent ? (
            <span className="inline-flex rounded-full border border-border-soft bg-surface-muted px-2 py-0.5 text-[10px] font-medium text-text-muted">
              {lead.last_inbound_intent}
            </span>
          ) : null}
        </div>
      </td>
      <td className="px-5 py-5 text-right">
        {canText ? (
          <button
            type="button"
            disabled={textBusy}
            onClick={() => {
              setTextBusy(true);
              void openLaunchLeadSms({
                phone: lead.phone,
                name: lead.name,
                leadId: lead.id,
                hasCardOnFile: leadHasCardOnFile(lead),
                auth: "coach",
              }).finally(() => setTextBusy(false));
            }}
            className="inline-flex rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary transition hover:bg-primary/20 disabled:opacity-50"
          >
            {textBusy ? "…" : "Text"}
          </button>
        ) : (
          <span className="text-text-muted">-</span>
        )}
      </td>
    </tr>
  );
}

function StatCard({
  label,
  value,
  footer,
  topRight,
  sub,
}: {
  label: string;
  value: ReactNode;
  footer?: ReactNode;
  topRight?: ReactNode;
  sub?: string;
}) {
  return (
    <div className="rounded-[24px] border border-border-soft bg-surface p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-text-muted">{label}</p>
        {topRight}
      </div>
      <p
        className="mt-3 text-[34px] font-bold leading-none tracking-[-0.5px] text-text-primary"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {value}
      </p>
      {sub ? <p className="mt-1.5 text-xs text-text-muted">{sub}</p> : null}
      {footer}
    </div>
  );
}
