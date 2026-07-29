"use client";

import { useMemo, useRef, useState } from "react";
import { Download, Eye, KeyRound, Search, SlidersHorizontal } from "lucide-react";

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

type TabKey =
  | "action"
  | "attention"
  | "risk"
  | "onboarding"
  | "pending"
  | "track"
  | "paused"
  | "all";

const TABS: {
  key: TabKey;
  label: string;
  match: (h: HealthKey, client: CohortClient) => boolean;
}[] = [
  {
    key: "action",
    label: "Needs action",
    match: (_health, client) => nextAction(client).active,
  },
  { key: "attention", label: "Needs attention", match: (h) => h === "needs_attention" },
  { key: "risk", label: "At risk", match: (h) => h === "at_risk" },
  { key: "onboarding", label: "New", match: (h) => h === "new" },
  {
    key: "pending",
    label: "Awaiting unlock",
    match: (h) => h === "code_sent" || h === "pending",
  },
  { key: "track", label: "On track", match: (h) => h === "on_track" },
  { key: "paused", label: "Paused", match: (h) => h === "paused" || h === "other" },
  { key: "all", label: "All clients", match: () => true },
];

const PRIMARY_TAB_KEYS: TabKey[] = ["action", "onboarding", "all"];
const MORE_TAB_KEYS: TabKey[] = ["attention", "risk", "pending", "track", "paused"];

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
  onPrimaryAction: (client: CohortClient) => void;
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
  onPrimaryAction,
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
      action: 0,
      attention: 0,
      risk: 0,
      onboarding: 0,
      pending: 0,
      track: 0,
      paused: 0,
      all: withHealth.length,
    };
    for (const { client, health } of withHealth) {
      for (const t of TABS) {
        if (t.key !== "all" && t.match(health.key, client)) map[t.key] += 1;
      }
    }
    return map;
  }, [withHealth]);

  const rows = useMemo(() => {
    const active = TABS.find((t) => t.key === tab)!;
    return withHealth
      .filter(({ client, health }) => active.match(health.key, client))
      .sort((a, b) => {
        const ra = URGENCY[a.health.key];
        const rb = URGENCY[b.health.key];
        if (ra !== rb) return ra - rb;
        const la = a.client.last_activity_at ?? "";
        const lb = b.client.last_activity_at ?? "";
        return lb.localeCompare(la);
      });
  }, [withHealth, tab]);

  const primaryTabs = PRIMARY_TAB_KEYS.map((key) => TABS.find((item) => item.key === key)!);
  const moreTabs = MORE_TAB_KEYS.map((key) => TABS.find((item) => item.key === key)!);
  const activeMoreTab = moreTabs.find((item) => item.key === tab) ?? null;
  const activeTypeFilter = TYPE_FILTERS.find((item) => item.key === typeFilter)!;
  const hasMoreFilter = activeMoreTab != null || typeFilter !== "all";
  const activeFilterCount = Number(activeMoreTab != null) + Number(typeFilter !== "all");
  const filterMenuRef = useRef<HTMLDetailsElement>(null);
  const closeFilterMenu = (restoreFocus = false) => {
    const menu = filterMenuRef.current;
    menu?.removeAttribute("open");
    if (restoreFocus) {
      (menu?.querySelector("summary") as HTMLElement | null)?.focus();
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1360px] pb-16">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex h-[38px] min-w-0 flex-1 items-center gap-2 rounded-[10px] border border-white/[0.12] bg-[#151517] px-3 transition focus-within:border-[#ff5a14]/70 focus-within:ring-2 focus-within:ring-[#ff5a14]/20 sm:max-w-[320px]">
          <Search size={15} className="shrink-0 text-[#9a9aa4]" />
          <input
            aria-label="Search clients"
            value={search}
            onChange={(e) => onSearchChange?.(e.target.value)}
            placeholder="Search clients"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[#f5f5f4] outline-none placeholder:text-[#8a8a94]"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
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

      <div
        className="relative mb-4 flex flex-wrap items-center gap-2 border-b pb-3"
        style={{ borderColor: DASHBOARD.border }}
      >
        {primaryTabs.map((t) => {
          const active = t.key === tab;
          return (
            <button
              key={t.key}
              type="button"
              aria-pressed={active}
              onClick={() => setTab(t.key)}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-[13px] transition"
              style={{
                borderColor: active ? DASHBOARD.accent : DASHBOARD.border,
                background: active ? DASHBOARD.accentMutedBg : DASHBOARD.cardAlt,
                color: active ? DASHBOARD.text : DASHBOARD.textMuted,
                fontWeight: active ? 700 : 500,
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

        <details
          ref={filterMenuRef}
          className="group static"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            closeFilterMenu(true);
          }}
        >
          <summary
            className="flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition [&::-webkit-details-marker]:hidden"
            style={{
              borderColor: hasMoreFilter ? DASHBOARD.accent : DASHBOARD.border,
              background: hasMoreFilter ? DASHBOARD.accentMutedBg : DASHBOARD.cardAlt,
              color: hasMoreFilter ? DASHBOARD.text : DASHBOARD.textMuted,
            }}
          >
            <SlidersHorizontal size={14} />
            <span>
              {activeFilterCount > 1
                ? `${activeFilterCount} filters`
                : activeMoreTab?.label ||
                  (typeFilter !== "all" ? activeTypeFilter.label : "More filters")}
            </span>
            {hasMoreFilter ? (
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: DASHBOARD.accent }}
              />
            ) : null}
          </summary>

          <button
            type="button"
            aria-label="Close filters"
            aria-hidden
            tabIndex={-1}
            className="fixed inset-0 z-20 cursor-default"
            onClick={() => closeFilterMenu(true)}
          />
          <div
            className="absolute left-0 top-full z-30 mt-2 w-full rounded-xl border p-4 shadow-2xl sm:w-[420px]"
            style={{
              borderColor: DASHBOARD.borderStrong,
              background: DASHBOARD.sidebarBg,
              boxShadow: "0 18px 50px rgba(0,0,0,0.55)",
            }}
          >
            <div className="mb-4">
              <p
                className="mb-2 text-[11px] font-bold uppercase tracking-[0.1em]"
                style={{ color: DASHBOARD.textFaint }}
              >
                Client status
              </p>
              <div className="flex flex-wrap gap-1.5">
                {moreTabs.map((item) => {
                  const active = item.key === tab;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setTab(item.key);
                        closeFilterMenu(true);
                      }}
                      className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12.5px]"
                      style={{
                        borderColor: active ? DASHBOARD.accent : DASHBOARD.border,
                        background: active ? DASHBOARD.accentMutedBg : DASHBOARD.cardAlt,
                        color: active ? DASHBOARD.text : DASHBOARD.textMuted,
                      }}
                    >
                      {item.label}
                      <span
                        className="text-[11px] font-bold"
                        style={{ color: active ? DASHBOARD.accentSoft : DASHBOARD.textFaint }}
                      >
                        {counts[item.key]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p
                className="mb-2 text-[11px] font-bold uppercase tracking-[0.1em]"
                style={{ color: DASHBOARD.textFaint }}
              >
                Coaching type
              </p>
              <div className="flex flex-wrap gap-1.5">
                {TYPE_FILTERS.map((item) => {
                  const active = item.key === typeFilter;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setTypeFilter(item.key);
                        closeFilterMenu(true);
                      }}
                      className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12.5px]"
                      style={{
                        borderColor: active ? DASHBOARD.accent : DASHBOARD.border,
                        background: active ? DASHBOARD.accentMutedBg : DASHBOARD.cardAlt,
                        color: active ? DASHBOARD.text : DASHBOARD.textMuted,
                      }}
                    >
                      {item.label}
                      <span
                        className="text-[11px] font-bold"
                        style={{ color: active ? DASHBOARD.accentSoft : DASHBOARD.textFaint }}
                      >
                        {typeCounts[item.key]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {hasMoreFilter ? (
              <button
                type="button"
                onClick={() => {
                  setTab("all");
                  setTypeFilter("all");
                  closeFilterMenu(true);
                }}
                className="mt-4 text-[12.5px] font-semibold"
                style={{ color: DASHBOARD.accentSoft }}
              >
                Clear filters
              </button>
            ) : null}
          </div>
        </details>

        <p className="ml-auto text-[12.5px]" style={{ color: DASHBOARD.textMuted }}>
          {rows.length} shown
        </p>
      </div>

      {/* Table — 4 columns so status badges stay on one line */}
      <div
        className="overflow-hidden rounded-xl border"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardDeep }}
      >
        <div
          className="hidden gap-4 border-b px-5 py-3 lg:grid"
          style={{
            gridTemplateColumns: GRID,
            borderColor: DASHBOARD.border,
            background: DASHBOARD.cardAlt,
          }}
        >
          <HeaderCell label="Client" />
          <HeaderCell label="Status" />
          <HeaderCell label="Last" />
          <HeaderCell label="Next step" alignRight />
        </div>

        {rows.map(({ client, health }) => {
          const unread = client.unread_message_count ?? 0;
          const action = nextAction(client);
          const goal = goalLabel(client);
          const last = relativeAgo(client.last_activity_at);
          const displayName = clientDisplayName(client);
          return (
            <div
              key={client.id}
              className="flex flex-wrap items-center gap-3 border-b px-4 py-3.5 transition hover:bg-white/[0.03] lg:grid lg:gap-4 lg:px-5"
              style={{ gridTemplateColumns: GRID, borderColor: DASHBOARD.borderSubtle }}
            >
              <div className="flex min-w-0 items-center gap-2.5 max-lg:w-full">
                <button
                  type="button"
                  onClick={() => onOpenProfile(client)}
                  className="-m-1 flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1 text-left transition hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff5a14]/60"
                  aria-label={`Open ${displayName}'s profile`}
                >
                  <span
                    className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                    style={{ background: AVATAR_BG }}
                  >
                    {clientInitials(client)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="truncate text-[13.5px] font-semibold"
                        style={{ color: DASHBOARD.text }}
                      >
                        {displayName}
                      </span>
                      {unread > 0 ? (
                        <span
                          className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                          style={{ background: DASHBOARD.accentMutedBg, color: DASHBOARD.accentSoft }}
                        >
                          {unread}
                        </span>
                      ) : null}
                    </span>
                    {goal !== "—" ? (
                      <span
                        className="block truncate text-[11.5px]"
                        style={{ color: DASHBOARD.textFaint }}
                      >
                        {goal}
                      </span>
                    ) : null}
                  </span>
                </button>
                <button
                  type="button"
                  title={`Quick view ${displayName}`}
                  aria-label={`Quick view ${displayName}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDrawer(client);
                  }}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition hover:bg-white/[0.06]"
                  style={{
                    borderColor: DASHBOARD.borderStrong,
                    background: DASHBOARD.elevated,
                    color: DASHBOARD.textSecondary,
                  }}
                >
                  <Eye size={14} />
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
                <span className="lg:hidden">Last active </span>
                {last}
              </span>
              <button
                type="button"
                onClick={() => onPrimaryAction(client)}
                className="w-full justify-self-end whitespace-nowrap rounded-lg border px-3 py-2 text-[12.5px] font-bold transition hover:brightness-110 lg:w-auto"
                style={{
                  borderColor: action.active ? DASHBOARD.accent : DASHBOARD.borderStrong,
                  background: action.active ? DASHBOARD.accentMutedBg : DASHBOARD.elevated,
                  color: action.active ? DASHBOARD.accentSoft : DASHBOARD.textSecondary,
                }}
              >
                {action.active ? action.label : "View"}
              </button>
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
