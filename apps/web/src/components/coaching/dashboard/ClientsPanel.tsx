"use client";

import { useMemo, useState } from "react";

import type { CohortClient } from "@/lib/coachingApi";

import {
  AVATAR_BG,
  checkInStatus,
  clientDisplayName,
  clientInitials,
  goalLabel,
  nextAction,
  planWeekLabel,
  relativeAgo,
  workoutsLabel,
} from "./clientCells";
import { DASHBOARD } from "./dashboardTheme";
import { clientHealth, type HealthKey } from "./health";

const GRID = "2.2fr 1.3fr 1.1fr 1fr 0.9fr 1fr 1fr 0.7fr 1.1fr";

type TabKey = "attention" | "risk" | "onboarding" | "track" | "paused" | "all";

const TABS: { key: TabKey; label: string; match: (h: HealthKey) => boolean }[] = [
  { key: "attention", label: "Needs attention", match: (h) => h === "needs_attention" },
  { key: "risk", label: "At risk", match: (h) => h === "at_risk" },
  { key: "onboarding", label: "Onboarding", match: (h) => h === "new" },
  { key: "track", label: "On track", match: (h) => h === "on_track" },
  { key: "paused", label: "Paused", match: (h) => h === "paused" || h === "other" },
  { key: "all", label: "All clients", match: () => true },
];

/** Lower sorts first — most urgent at the top. */
const URGENCY: Record<HealthKey, number> = {
  needs_attention: 0,
  at_risk: 1,
  new: 2,
  on_track: 3,
  paused: 4,
  other: 5,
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
}

export function ClientsPanel({
  clients,
  totalClients,
  hasMoreClients = false,
  loadingMoreClients = false,
  onLoadMoreClients,
  onOpenProfile,
  onOpenDrawer,
}: ClientsPanelProps) {
  const [tab, setTab] = useState<TabKey>("all");

  const withHealth = useMemo(
    () => clients.map((c) => ({ client: c, health: clientHealth(c) })),
    [clients],
  );

  const counts = useMemo(() => {
    const map: Record<TabKey, number> = {
      attention: 0,
      risk: 0,
      onboarding: 0,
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
      <p className="mb-4 text-[13.5px]" style={{ color: DASHBOARD.textMuted }}>
        Who&apos;s doing well, who&apos;s struggling, and what to do next — sorted by urgency.
      </p>

      {hasMoreClients ? (
        <p className="mb-3 text-[12px]" style={{ color: DASHBOARD.textFaint }}>
          Counts reflect loaded clients ({clients.length} of {totalClients})
        </p>
      ) : null}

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

      {/* Table */}
      <div
        className="overflow-x-auto rounded-xl border"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardDeep }}
      >
        <div className="min-w-[900px]">
          <div
            className="grid gap-3 border-b px-5 py-3"
            style={{
              gridTemplateColumns: GRID,
              borderColor: DASHBOARD.border,
              background: DASHBOARD.cardAlt,
            }}
          >
            <HeaderCell label="Client" />
            <HeaderCell label="Goal" />
            <HeaderCell label="Health" />
            <HeaderCell label="Plan · week" />
            <HeaderCell label="Wkts" />
            <HeaderCell label="Last" />
            <HeaderCell label="Check-in" />
            <HeaderCell label="Msg" />
            <HeaderCell label="Next action" alignRight />
          </div>

          {rows.map(({ client, health }) => {
            const unread = client.unread_message_count ?? 0;
            const check = checkInStatus(client);
            const action = nextAction(client);
            return (
              <div
                key={client.id}
                role="button"
                tabIndex={0}
                onClick={() => onOpenProfile(client)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onOpenProfile(client);
                }}
                className="group grid cursor-pointer items-center gap-3 border-b px-5 py-3.5 transition hover:bg-white/[0.03]"
                style={{ gridTemplateColumns: GRID, borderColor: DASHBOARD.borderSubtle }}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                    style={{ background: AVATAR_BG }}
                  >
                    {clientInitials(client)}
                  </span>
                  <span
                    className="truncate text-[13.5px] font-semibold"
                    style={{ color: DASHBOARD.text }}
                  >
                    {clientDisplayName(client)}
                  </span>
                  <button
                    type="button"
                    title="Quick peek"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenDrawer(client);
                    }}
                    className="ml-auto shrink-0 rounded-md border px-2 py-1 text-[11px] font-bold opacity-0 transition group-hover:opacity-100"
                    style={{
                      borderColor: DASHBOARD.borderStrong,
                      background: DASHBOARD.elevated,
                      color: DASHBOARD.textSecondary,
                    }}
                  >
                    Peek
                  </button>
                </div>
                <span className="truncate text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
                  {goalLabel(client)}
                </span>
                <span
                  className="inline-flex h-6 items-center gap-1.5 justify-self-start rounded-[7px] px-2.5 text-xs font-bold"
                  style={{ background: health.bg, color: health.color }}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: health.color }} />
                  {health.label}
                </span>
                <span className="truncate text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
                  {planWeekLabel(client)}
                </span>
                <span className="text-[13px] font-semibold" style={{ color: DASHBOARD.textSecondary }}>
                  {workoutsLabel(client)}
                </span>
                <span className="text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
                  {relativeAgo(client.last_activity_at)}
                </span>
                <span className="text-[13px]" style={{ color: check.color }}>
                  {check.label}
                </span>
                <span
                  className="text-[13px] font-bold"
                  style={{ color: unread > 0 ? DASHBOARD.accentSoft : DASHBOARD.textFaint }}
                >
                  {unread > 0 ? unread : "—"}
                </span>
                <span
                  className="justify-self-end text-[12.5px] font-bold"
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
      </div>

      <div className="mt-3.5 flex items-center justify-between px-0.5">
        <p className="text-[12.5px]" style={{ color: DASHBOARD.textFaint }}>
          {hasMoreClients
            ? `Showing ${clients.length} of ${totalClients} · sorted by urgency`
            : `${rows.length} of ${clients.length} shown · sorted by urgency`}
        </p>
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
  );
}
