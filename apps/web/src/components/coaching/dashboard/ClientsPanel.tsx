"use client";

import { useMemo, useState } from "react";
import { Download, KeyRound, Search } from "lucide-react";

import type { CohortClient } from "@/lib/coachingApi";

import {
  AVATAR_BG,
  clientDisplayName,
  clientInitials,
  goalLabel,
  nextAction,
  relativeAgo,
} from "./clientCells";
import { dash, DASHBOARD } from "./dashboardTheme";
import { clientHealth, type HealthKey } from "./health";

/** Client · status · last active · next — keeps badges from wrapping. */
const GRID = "minmax(0,2.6fr) minmax(140px,1.1fr) minmax(88px,0.8fr) minmax(120px,1.1fr)";

type TabKey = "attention" | "risk" | "onboarding" | "pending" | "track" | "paused" | "all";

const TABS: { key: TabKey; label: string; match: (h: HealthKey) => boolean }[] = [
  { key: "attention", label: "Needs attention", match: (h) => h === "needs_attention" },
  { key: "risk", label: "At risk", match: (h) => h === "at_risk" },
  { key: "onboarding", label: "Onboarding", match: (h) => h === "new" },
  {
    key: "pending",
    label: "Awaiting unlock",
    match: (h) => h === "code_sent" || h === "pending",
  },
  { key: "track", label: "On track", match: (h) => h === "on_track" },
  { key: "paused", label: "Paused", match: (h) => h === "paused" || h === "other" },
  { key: "all", label: "All clients", match: () => true },
];

/**
 * Product filter — a second dimension on top of the health tabs.
 *
 * Applied before the health counts are computed, so switching to Community
 * makes every tab count describe community members only.
 */
type TypeKey = "all" | "one_on_one" | "community";

const TYPE_FILTERS: { key: TypeKey; label: string }[] = [
  { key: "all", label: "Everyone" },
  { key: "one_on_one", label: "1:1 Coaching" },
  { key: "community", label: "Coaching Community" },
];

/** Rows predating the client_type column are 1:1, which was the only product. */
function clientTypeOf(client: CohortClient): "one_on_one" | "community" {
  return client.client_type === "community" ? "community" : "one_on_one";
}

/** Lower sorts first — most urgent at the top. */
const URGENCY: Record<HealthKey, number> = {
  needs_attention: 0,
  at_risk: 1,
  new: 2,
  code_sent: 3,
  pending: 4,
  on_track: 5,
  paused: 6,
  other: 7,
};

function HeaderCell({ label, alignRight = false }: { label: string; alignRight?: boolean }) {
  return (
    <span
      className={`text-[11px] font-bold uppercase tracking-[0.08em] ${alignRight ? "text-right" : ""}`}
      style={{ color: DASHBOARD.textFaint }}
    >
      {label}
    </span>
  );
}

export interface ClientsPanelProps {
  clients: CohortClient[];
  totalClients: number;
  hasMoreClients?: boolean;
  loadingMoreClients?: boolean;
  onLoadMoreClients?: () => void;
  onOpenProfile: (client: CohortClient) => void;
  onOpenDrawer: (client: CohortClient) => void;
  search?: string;
  onSearchChange?: (value: string) => void;
  onAddClient?: () => void;
  onGenerateAccessCode?: () => void;
  onExportClients?: () => void;
  exportingClients?: boolean;
}

export function ClientsPanel({
  clients,
  totalClients,
  hasMoreClients = false,
  loadingMoreClients = false,
  onLoadMoreClients,
  onOpenProfile,
  onOpenDrawer,
  search = "",
  onSearchChange,
  onAddClient,
  onGenerateAccessCode,
  onExportClients,
  exportingClients = false,
}: ClientsPanelProps) {
  const [tab, setTab] = useState<TabKey>("all");
  const [typeFilter, setTypeFilter] = useState<TypeKey>("all");

  const withHealth = useMemo(
    () =>
      clients
        .filter((c) => typeFilter === "all" || clientTypeOf(c) === typeFilter)
        .map((c) => ({ client: c, health: clientHealth(c) })),
    [clients, typeFilter],
  );

  const typeCounts = useMemo(() => {
    const map: Record<TypeKey, number> = {
      all: clients.length,
      one_on_one: 0,
      community: 0,
    };
    for (const c of clients) map[clientTypeOf(c)] += 1;
    return map;
  }, [clients]);

  const counts = useMemo(() => {
    const map: Record<TabKey, number> = {
      attention: 0,
      risk: 0,
      onboarding: 0,
      pending: 0,
      track: 0,
      paused: 0,
      all: withHealth.length,
    };
    for (const { health } of withHealth) {
      for (const t of TABS) {
        if (t.key !== "all" && t.match(health.key)) map[t.key] += 1;
      }
    }
    return map;
  }, [withHealth]);

  const rows = useMemo(() => {
    const active = TABS.find((t) => t.key === tab)!;
    return withHealth
      .filter(({ health }) => active.match(health.key))
      .sort((a, b) => {
        const ra = URGENCY[a.health.key];
        const rb = URGENCY[b.health.key];
        if (ra !== rb) return ra - rb;
        const la = a.client.last_activity_at ?? "";
        const lb = b.client.last_activity_at ?? "";
        return lb.localeCompare(la);
      });
  }, [withHealth, tab]);

  return (
    <div className="mx-auto w-full max-w-[1360px] pb-16">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex h-[38px] min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-white/[0.08] bg-[#151517] px-3 sm:max-w-[320px]">
          <Search size={15} className="shrink-0 text-[#71717a]" />
          <input
            value={search}
            onChange={(e) => onSearchChange?.(e.target.value)}
            placeholder="Search clients"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[#f5f5f4] outline-none placeholder:text-[#71717a]"
          />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onExportClients ? (
            <button
              type="button"
              onClick={onExportClients}
              disabled={exportingClients}
              title="Download all clients (name, phone, email)"
              className={`${dash.btnGhost} gap-1.5 disabled:opacity-50`}
            >
              <Download size={14} />
              {exportingClients ? "Exporting…" : "Export"}
            </button>
          ) : null}
          {onGenerateAccessCode ? (
            <button
              type="button"
              onClick={onGenerateAccessCode}
              className={`${dash.btnGhost} gap-1.5`}
            >
              <KeyRound size={14} />
              Access code
            </button>
          ) : null}
          {onAddClient ? (
            <button type="button" onClick={onAddClient} className={dash.btnAccent}>
              Add client
            </button>
          ) : null}
        </div>
      </div>

      {hasMoreClients ? (
        <p className="mb-3 text-[12px]" style={{ color: DASHBOARD.textFaint }}>
          Counts reflect loaded clients ({clients.length} of {totalClients})
        </p>
      ) : null}

      {/* Product filter — narrows what the health tabs below are counting. */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {TYPE_FILTERS.map((f) => {
          const active = f.key === typeFilter;
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={active}
              onClick={() => setTypeFilter(f.key)}
              className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] transition"
              style={{
                border: `1px solid ${active ? DASHBOARD.accent : DASHBOARD.border}`,
                background: active ? `${DASHBOARD.accent}1A` : "transparent",
                color: active ? DASHBOARD.text : DASHBOARD.textMuted,
                fontWeight: active ? 700 : 500,
              }}
            >
              <span>{f.label}</span>
              <span
                className="text-[11px] font-bold"
                style={{ color: active ? DASHBOARD.accentSoft : DASHBOARD.textFaint }}
              >
                {typeCounts[f.key]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tabs */}
      <div
        className="mb-4 flex gap-1 overflow-x-auto border-b"
        style={{ borderColor: DASHBOARD.border }}
      >
        {TABS.map((t) => {
          const active = t.key === tab;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className="-mb-px flex shrink-0 items-center gap-1.5 px-1 py-2.5 text-[13.5px]"
              style={{
                borderBottom: `2px solid ${active ? DASHBOARD.accent : "transparent"}`,
                color: active ? DASHBOARD.text : DASHBOARD.textMuted,
                fontWeight: active ? 700 : 500,
                marginRight: 18,
              }}
            >
              <span>{t.label}</span>
              <span
                className="text-[11.5px] font-bold"
                style={{ color: active ? DASHBOARD.accentSoft : DASHBOARD.textFaint }}
              >
                {counts[t.key]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Table — 4 columns so status badges stay on one line */}
      <div
        className="overflow-hidden rounded-xl border"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardDeep }}
      >
        <div
          className="grid gap-4 border-b px-5 py-3"
          style={{
            gridTemplateColumns: GRID,
            borderColor: DASHBOARD.border,
            background: DASHBOARD.cardAlt,
          }}
        >
          <HeaderCell label="Client" />
          <HeaderCell label="Status" />
          <HeaderCell label="Last" />
          <HeaderCell label="Next" alignRight />
        </div>

        {rows.map(({ client, health }) => {
          const unread = client.unread_message_count ?? 0;
          const action = nextAction(client);
          const goal = goalLabel(client);
          const last = relativeAgo(client.last_activity_at);
          return (
            <div
              key={client.id}
              role="button"
              tabIndex={0}
              onClick={() => onOpenProfile(client)}
              onKeyDown={(e) => {
                if (e.key === "Enter") onOpenProfile(client);
              }}
              className="group grid cursor-pointer items-center gap-4 border-b px-5 py-3.5 transition hover:bg-white/[0.03]"
              style={{ gridTemplateColumns: GRID, borderColor: DASHBOARD.borderSubtle }}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                  style={{ background: AVATAR_BG }}
                >
                  {clientInitials(client)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="truncate text-[13.5px] font-semibold"
                      style={{ color: DASHBOARD.text }}
                    >
                      {clientDisplayName(client)}
                    </span>
                    {unread > 0 ? (
                      <span
                        className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                        style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                      >
                        {unread}
                      </span>
                    ) : null}
                  </div>
                  {goal !== "—" ? (
                    <p className="truncate text-[11.5px]" style={{ color: DASHBOARD.textFaint }}>
                      {goal}
                    </p>
                  ) : null}
                </div>
                <button
                  type="button"
                  title="Quick peek"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDrawer(client);
                  }}
                  className="shrink-0 rounded-md border px-2 py-1 text-[11px] font-bold opacity-0 transition group-hover:opacity-100"
                  style={{
                    borderColor: DASHBOARD.borderStrong,
                    background: DASHBOARD.elevated,
                    color: DASHBOARD.textSecondary,
                  }}
                >
                  Peek
                </button>
              </div>
              <span
                className="inline-flex h-6 max-w-full items-center gap-1.5 justify-self-start whitespace-nowrap rounded-[7px] px-2.5 text-xs font-bold"
                style={{ background: health.bg, color: health.color }}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: health.color }}
                />
                {health.label}
              </span>
              <span
                className="truncate text-[13px]"
                style={{ color: last === "—" ? DASHBOARD.textFaint : DASHBOARD.textSecondary }}
              >
                {last}
              </span>
              <span
                className="justify-self-end truncate text-[12.5px] font-bold"
                style={{ color: action.active ? DASHBOARD.accentSoft : DASHBOARD.textFaint }}
              >
                {action.label}
              </span>
            </div>
          );
        })}

        {rows.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm" style={{ color: DASHBOARD.textMuted }}>
            No clients in this group.
          </div>
        ) : null}
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 px-0.5">
        <p className="text-[12.5px]" style={{ color: DASHBOARD.textFaint }}>
          {hasMoreClients
            ? `Showing ${clients.length} of ${totalClients} · sorted by urgency`
            : `${rows.length} of ${clients.length} shown · sorted by urgency`}
        </p>
        <div className="flex items-center gap-2">
          {onExportClients ? (
            <button
              type="button"
              onClick={onExportClients}
              disabled={exportingClients}
              title="Download all clients (name, phone, email)"
              className="inline-flex items-center gap-1.5 rounded-[9px] border px-3.5 py-2 text-[12.5px] font-bold disabled:opacity-60"
              style={{
                borderColor: DASHBOARD.borderStrong,
                background: DASHBOARD.elevated,
                color: DASHBOARD.text,
              }}
            >
              <Download size={13} />
              {exportingClients ? "Exporting…" : "Export"}
            </button>
          ) : null}
          {hasMoreClients ? (
            <button
              type="button"
              onClick={onLoadMoreClients}
              disabled={loadingMoreClients}
              className="rounded-[9px] border px-3.5 py-2 text-[12.5px] font-bold disabled:opacity-60"
              style={{
                borderColor: DASHBOARD.borderStrong,
                background: DASHBOARD.elevated,
                color: DASHBOARD.text,
              }}
            >
              {loadingMoreClients ? "Loading…" : "Load more"}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
