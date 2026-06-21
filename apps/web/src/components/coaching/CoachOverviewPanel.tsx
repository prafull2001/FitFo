"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronRight, Flag, Plus, Search } from "lucide-react";

import type { CohortClient, CohortOverview } from "@/lib/coachingApi";
import { CoachSetupTasks } from "./CoachSetupTasks";

type ClientPulse = "on_track" | "at_risk" | "needs_attention" | "new" | "paused" | "other";
type ClientFilter = "all" | ClientPulse;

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

function formatOverviewDate(): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date());
}

function formatCheckInTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "—";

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
  if (!tier) return "—";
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

function attentionReason(c: CohortClient): string {
  if (c.review_flags[0]?.flag_reason) return c.review_flags[0].flag_reason;
  const pct = c.adherence?.workout_adherence_pct;
  if (pct != null) {
    return `Adherence at ${Math.round(pct)}% this cycle`;
  }
  if (c.workouts_this_week === 0) return "No workouts logged this week";
  if (!c.hit_yesterday) return "Missed yesterday's check-in";
  return "Needs a coach review";
}

function streakLabel(c: CohortClient): string {
  const days = c.adherence?.days_checked_in;
  if (days == null || days <= 0) return "—";
  return `${days}d`;
}

function adherenceValue(c: CohortClient): number | null {
  const v = c.adherence?.workout_adherence_pct;
  return v == null ? null : Math.round(v);
}

function programLabel(c: CohortClient): string {
  const cycle = c.adherence?.cycle_number;
  const tier = formatTierLabel(c.tier);
  if (cycle != null && tier !== "—") return `${tier} · Cycle ${cycle}`;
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

function DonutChart({ pct }: { pct: number }) {
  const radius = 15.5;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (pct / 100) * circumference;

  return (
    <div className="relative h-[72px] w-[72px] shrink-0">
      <svg viewBox="0 0 36 36" className="h-[72px] w-[72px] -rotate-90">
        <circle
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          className="text-white/8"
        />
        <circle
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={offset}
          className="text-emerald-400 transition-[stroke-dashoffset] duration-500"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-bold text-text-primary">
        {pct}%
      </span>
    </div>
  );
}

export function CoachOverviewPanel({
  overview,
  stats,
  onPick,
  onViewAllClients,
  showSetupTasks = false,
  onBuildProgram,
  coachHandle,
}: {
  overview: CohortOverview;
  stats: CohortOverview["stats"] | undefined;
  onPick: (c: CohortClient) => void;
  onViewAllClients: () => void;
  showSetupTasks?: boolean;
  onBuildProgram?: () => void;
  coachHandle?: string | null;
}) {
  const [filter, setFilter] = useState<ClientFilter>("all");
  const [search, setSearch] = useState("");

  const clients = overview.clients;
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

  const counts = useMemo(() => {
    const tallies = {
      all: activeClients.length,
      on_track: 0,
      at_risk: 0,
      needs_attention: 0,
      new: 0,
      paused: 0,
      other: 0,
    };
    for (const row of enriched) {
      if (row.client.status !== "active") continue;
      tallies[row.pulse] += 1;
    }
    return tallies;
  }, [activeClients.length, enriched]);

  const needsAttention = useMemo(
    () =>
      enriched
        .filter(
          ({ client, pulse }) =>
            client.status === "active" && pulse === "needs_attention",
        )
        .slice(0, 6),
    [enriched],
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ client, pulse }) => {
      if (client.status !== "active") return false;
      if (filter !== "all" && pulse !== filter) return false;
      if (!q) return true;
      return `${clientLabel(client)} ${client.email ?? ""}`.toLowerCase().includes(q);
    });
  }, [enriched, filter, search]);

  const activeCount = stats?.active_clients ?? activeClients.length;
  const hitYesterday = stats?.hit_yesterday ?? 0;
  const hitPct =
    activeCount > 0 ? Math.round((hitYesterday / activeCount) * 100) : 0;
  const totalClients = clients.length;
  const fillPct =
    totalClients > 0 ? Math.round((activeCount / totalClients) * 100) : 0;
  const capacity = overview.coach.one_on_one_capacity as number | null | undefined;

  const filterOptions: { key: ClientFilter; label: string; count: number }[] = [
    { key: "all", label: "All", count: counts.all },
    { key: "on_track", label: "On track", count: counts.on_track },
    { key: "at_risk", label: "At risk", count: counts.at_risk },
    { key: "needs_attention", label: "Needs attention", count: counts.needs_attention },
  ];

  return (
    <div className="space-y-6">
      {showSetupTasks && onBuildProgram ? (
        <CoachSetupTasks
          handle={coachHandle}
          onBuildProgram={onBuildProgram}
        />
      ) : null}

      <section className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2
              className="text-[32px] font-bold tracking-[-0.6px] text-text-primary"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Overview
            </h2>
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Live
            </span>
          </div>
          <p className="mt-1 text-sm text-text-muted">
            {formatOverviewDate()} · {activeCount} active client{activeCount === 1 ? "" : "s"}
          </p>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-3">
        <StatCard
          label="Active clients"
          value={String(activeCount)}
          footer={
            activeCount === 0 ? (
              <span className="text-xs text-text-muted">No active clients yet</span>
            ) : (
              <div className="mt-4 h-8 rounded-lg bg-gradient-to-r from-primary/5 via-primary/30 to-primary/5" />
            )
          }
        />

        <StatCard
          label="Hit goals yesterday"
          value={
            activeCount > 0 ? (
              <>
                {hitYesterday}
                <span className="text-lg font-medium text-text-muted"> / {activeCount}</span>
              </>
            ) : (
              "0"
            )
          }
          footer={
            activeCount > 0 ? (
              <div className="mt-4 space-y-2">
                <div className="h-2 overflow-hidden rounded-full bg-white/8">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-500"
                    style={{ width: `${hitPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-text-muted">
                  <span>{hitPct}% completed</span>
                </div>
              </div>
            ) : (
              <span className="mt-4 block text-xs text-text-muted">Check-ins will show here</span>
            )
          }
        />

        <StatCard
          label="Total clients"
          value={String(totalClients)}
          topRight={
            capacity != null && capacity > 0 ? (
              <span className="text-xs text-text-muted">capacity {capacity}</span>
            ) : null
          }
          footer={
            <div className="mt-4 flex items-end justify-between gap-4">
              <div className="space-y-2 text-sm text-text-secondary">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  {activeCount} active
                </div>
                {pausedCount > 0 ? (
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-zinc-500" />
                    {pausedCount} paused
                  </div>
                ) : null}
              </div>
              {totalClients > 0 ? <DonutChart pct={fillPct} /> : null}
            </div>
          }
        />
      </section>

      <section className="overflow-hidden rounded-[24px] border border-red-500/10 bg-gradient-to-b from-red-500/[0.08] to-transparent">
        <div className="flex items-center gap-2 border-b border-red-500/10 px-5 py-4">
          <Flag size={16} className="text-primary" />
          <h3 className="text-sm font-semibold text-text-primary">Needs attention</h3>
          {needsAttention.length > 0 ? (
            <span className="rounded-full bg-red-500 px-2 py-0.5 text-[11px] font-bold text-white">
              {needsAttention.length}
            </span>
          ) : null}
        </div>

        {needsAttention.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-text-muted">
            Everyone&apos;s on track right now.
          </div>
        ) : (
          <ul>
            {needsAttention.map(({ client }) => {
              const name = clientLabel(client);
              return (
                <li
                  key={client.id}
                  className="flex items-center gap-4 border-b border-red-500/10 px-5 py-4 last:border-0"
                >
                  <div
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold ${avatarColor(name)}`}
                  >
                    {clientInitials(name)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-text-primary">{name}</p>
                    <p className="truncate text-sm text-text-muted">{attentionReason(client)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onPick(client)}
                    className="shrink-0 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-black transition hover:bg-primary-bright"
                  >
                    Review
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="overflow-hidden rounded-[24px] border border-border-soft bg-surface">
        <div className="flex flex-col gap-4 border-b border-border-soft px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {filterOptions.map((option) => {
              const active = filter === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setFilter(option.key)}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${
                    active
                      ? "bg-white/10 text-text-primary"
                      : "text-text-muted hover:bg-surface-muted hover:text-text-secondary"
                  }`}
                >
                  {option.label}
                  <span className="ml-1 text-text-muted">{option.count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 rounded-xl border border-border-soft bg-surface-muted px-3 py-2">
              <Search size={15} className="text-text-muted" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search clients"
                className="w-full min-w-[180px] bg-transparent text-sm text-text-primary outline-none placeholder:text-text-muted sm:w-56"
              />
            </div>
            <button
              type="button"
              disabled
              title="Client invites coming soon"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-black opacity-60"
            >
              <Plus size={16} />
              Add client
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-left text-sm">
            <thead>
              <tr className="border-b border-border-soft text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">
                <th className="px-5 py-3">Client</th>
                <th className="px-5 py-3">Program</th>
                <th className="px-5 py-3">Adherence</th>
                <th className="px-5 py-3">Streak</th>
                <th className="px-5 py-3">Last check-in</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-text-muted">
                    {activeCount === 0
                      ? "No active clients yet."
                      : "No clients match this filter."}
                  </td>
                </tr>
              ) : (
                filteredRows.map(({ client, pulse }) => {
                  const name = clientLabel(client);
                  const pct = adherenceValue(client);
                  const meta = PULSE_META[pulse];
                  return (
                    <tr
                      key={client.id}
                      onClick={() => onPick(client)}
                      className="cursor-pointer border-b border-border-soft/70 transition last:border-0 hover:bg-surface-muted/60"
                    >
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-3">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${avatarColor(name)}`}
                          >
                            {clientInitials(name)}
                          </div>
                          <span className="font-medium text-text-primary">{name}</span>
                        </div>
                      </td>
                      <td className="px-5 py-4 text-text-secondary">{programLabel(client)}</td>
                      <td className="px-5 py-4">
                        <div className="flex min-w-[120px] items-center gap-3">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/8">
                            <div
                              className={`h-full rounded-full ${adherenceBarColor(pct)}`}
                              style={{ width: `${pct ?? 0}%` }}
                            />
                          </div>
                          <span className="w-10 text-right text-text-secondary">
                            {pct == null ? "—" : `${pct}%`}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-4 text-text-secondary">{streakLabel(client)}</td>
                      <td className="px-5 py-4 text-text-secondary">
                        {formatCheckInTime(client.last_activity_at)}
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium ${meta.badge}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                          {meta.label}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-soft px-5 py-4 text-sm">
          <span className="text-text-muted">
            Showing {filteredRows.length} of {activeCount} active client
            {activeCount === 1 ? "" : "s"}
          </span>
          {activeCount > 0 ? (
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

function StatCard({
  label,
  value,
  footer,
  topRight,
}: {
  label: string;
  value: ReactNode;
  footer?: ReactNode;
  topRight?: ReactNode;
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
      {footer}
    </div>
  );
}
