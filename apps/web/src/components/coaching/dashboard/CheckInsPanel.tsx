"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";

import type { CohortClient } from "@/lib/coachingApi";

import {
  AVATAR_BG,
  clientDisplayName,
  clientInitials,
} from "./clientCells";
import { dash, DASHBOARD } from "./dashboardTheme";

const GRID = "minmax(0,2.2fr) minmax(0,3.2fr) minmax(96px,0.9fr) minmax(88px,0.7fr)";

type FilterKey = "all" | "missing" | "logged";

type DailyLog = NonNullable<CohortClient["daily_log_today"]>;

function prettify(value: string): string {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatSteps(steps: number): string {
  if (steps >= 1000) {
    const k = steps / 1000;
    return `${k >= 10 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")}k steps`;
  }
  return `${Math.round(steps)} steps`;
}

export function formatDailyLogSummary(log: DailyLog | null | undefined): string {
  if (!log) return "—";
  const bits: string[] = [];
  if (typeof log.weight === "number" && Number.isFinite(log.weight)) {
    bits.push(`${Math.round(log.weight)} lb`);
  }
  if (typeof log.daily_steps === "number" && Number.isFinite(log.daily_steps)) {
    bits.push(formatSteps(log.daily_steps));
  }
  if (typeof log.cardio_minutes === "number" && log.cardio_minutes > 0) {
    const modality = log.cardio_modality ? ` ${prettify(String(log.cardio_modality))}` : "";
    bits.push(`Cardio ${Math.round(log.cardio_minutes)}m${modality}`);
  }
  if (log.workout_completed) {
    bits.push(`Strength: ${prettify(String(log.workout_completed))}`);
  }
  if (log.nutrition_on_plan) {
    bits.push(`Nutrition: ${prettify(String(log.nutrition_on_plan))}`);
  }
  return bits.length > 0 ? bits.join(" · ") : "Logged";
}

function hasLoggedToday(client: CohortClient): boolean {
  return Boolean(client.daily_log_today) || Boolean(client.checked_in_today);
}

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

export interface CheckInsPanelProps {
  clients: CohortClient[];
  totalClients: number;
  hasMoreClients?: boolean;
  loadingMoreClients?: boolean;
  onLoadMoreClients?: () => void;
  onOpenProfile: (client: CohortClient) => void;
  search?: string;
  onSearchChange?: (value: string) => void;
}

export function CheckInsPanel({
  clients,
  totalClients,
  hasMoreClients = false,
  loadingMoreClients = false,
  onLoadMoreClients,
  onOpenProfile,
  search = "",
  onSearchChange,
}: CheckInsPanelProps) {
  const [filter, setFilter] = useState<FilterKey>("all");

  const rows = useMemo(() => {
    const list = clients.filter((client) => {
      const logged = hasLoggedToday(client);
      if (filter === "missing") return !logged;
      if (filter === "logged") return logged;
      return true;
    });
    return list.sort((a, b) => {
      const aLogged = hasLoggedToday(a) ? 1 : 0;
      const bLogged = hasLoggedToday(b) ? 1 : 0;
      if (aLogged !== bLogged) return aLogged - bLogged;
      return clientDisplayName(a).localeCompare(clientDisplayName(b));
    });
  }, [clients, filter]);

  const counts = useMemo(() => {
    let logged = 0;
    for (const client of clients) {
      if (hasLoggedToday(client)) logged += 1;
    }
    return {
      all: clients.length,
      logged,
      missing: clients.length - logged,
    };
  }, [clients]);

  const filters: { key: FilterKey; label: string }[] = [
    { key: "all", label: "All" },
    { key: "missing", label: "Missing today" },
    { key: "logged", label: "Logged today" },
  ];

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
        <p className="text-[12.5px]" style={{ color: DASHBOARD.textFaint }}>
          {counts.logged} logged · {counts.missing} missing today
        </p>
      </div>

      {hasMoreClients ? (
        <p className="mb-3 text-[12px]" style={{ color: DASHBOARD.textFaint }}>
          Showing loaded clients ({clients.length} of {totalClients})
        </p>
      ) : null}

      <div
        className="mb-4 flex gap-1 overflow-x-auto border-b"
        style={{ borderColor: DASHBOARD.border }}
      >
        {filters.map((t) => {
          const active = t.key === filter;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(t.key)}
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
          <HeaderCell label="Today’s log" />
          <HeaderCell label="Status" />
          <HeaderCell label="" alignRight />
        </div>

        {rows.map((client) => {
          const logged = hasLoggedToday(client);
          const summary = formatDailyLogSummary(client.daily_log_today);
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
                <span
                  className="truncate text-[13.5px] font-semibold"
                  style={{ color: DASHBOARD.text }}
                >
                  {clientDisplayName(client)}
                </span>
              </div>

              <span
                className="truncate text-[13px]"
                style={{
                  color: summary === "—" ? DASHBOARD.textFaint : DASHBOARD.textSecondary,
                }}
                title={summary}
              >
                {summary}
              </span>

              <span
                className="inline-flex h-6 max-w-full items-center gap-1.5 justify-self-start whitespace-nowrap rounded-[7px] px-2.5 text-xs font-bold"
                style={{
                  background: logged ? DASHBOARD.greenBg : DASHBOARD.yellowBg,
                  color: logged ? DASHBOARD.green : DASHBOARD.yellow,
                }}
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: logged ? DASHBOARD.green : DASHBOARD.yellow }}
                />
                {logged ? "Logged" : "Missing"}
              </span>

              <div className="justify-self-end">
                <button
                  type="button"
                  className={dash.btnGhost}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenProfile(client);
                  }}
                >
                  Profile
                </button>
              </div>
            </div>
          );
        })}

        {rows.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm" style={{ color: DASHBOARD.textMuted }}>
            No clients in this group.
          </div>
        ) : null}
      </div>

      <div className="mt-3.5 flex items-center justify-between px-0.5">
        <p className="text-[12.5px]" style={{ color: DASHBOARD.textFaint }}>
          {hasMoreClients
            ? `Showing ${clients.length} of ${totalClients}`
            : `${rows.length} of ${clients.length} shown · missing first`}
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
