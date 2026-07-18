"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import type { CohortClient, CohortOverview } from "@/lib/coachingApi";

import { AttentionRow } from "./AttentionRow";
import { buildAttentionItems, type AttentionItem } from "./attention";
import {
  loadSnoozedAttentionIds,
  snoozeAttentionIds,
} from "./attentionSnooze";
import {
  AVATAR_BG,
  clientDisplayName,
  clientInitials,
  goalLabel,
  nextAction,
} from "./clientCells";
import { DASHBOARD } from "./dashboardTheme";
import { clientHealth } from "./health";

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

interface UpcomingCall {
  title: string;
  whenLabel: string;
  durationLabel: string | null;
}

function parseUpcomingCall(sessions: Record<string, unknown>[]): UpcomingCall | null {
  const now = Date.now();
  const candidates = sessions
    .filter((s) => s.cancelled !== true)
    .map((s) => {
      const iso = typeof s.scheduled_for === "string" ? s.scheduled_for : null;
      const at = iso ? new Date(iso).getTime() : NaN;
      return { session: s, at };
    })
    .filter((s) => Number.isFinite(s.at) && s.at >= now)
    .sort((a, b) => a.at - b.at);

  const next = candidates[0];
  if (!next) return null;

  const s = next.session;
  const title = typeof s.title === "string" && s.title.trim() ? s.title.trim() : "Coaching call";
  const whenLabel = new Date(next.at).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const durationLabel =
    typeof s.duration_min === "number" && s.duration_min > 0 ? `${s.duration_min} min` : null;
  return { title, whenLabel, durationLabel };
}

interface SnapshotCell {
  value: string;
  label: string;
}

function currency(cents: number): string {
  return `$${Math.round(cents / 100).toLocaleString()}`;
}

function buildSnapshot(overview: CohortOverview): SnapshotCell[] {
  const cells: SnapshotCell[] = [];
  const stats = overview.stats;
  const clients = overview.clients ?? [];

  if (typeof stats?.active_clients === "number") {
    cells.push({ value: String(stats.active_clients), label: "Active clients" });
  }

  const withAdherence = clients
    .map((c) => c.adherence?.workout_adherence_pct)
    .filter((v): v is number => typeof v === "number");
  if (withAdherence.length > 0) {
    const avg = Math.round(withAdherence.reduce((a, b) => a + b, 0) / withAdherence.length);
    cells.push({ value: `${avg}%`, label: "Avg adherence" });
  }

  const atRisk = clients.filter((c) => clientHealth(c).key === "at_risk").length;
  cells.push({ value: String(atRisk), label: "Clients at risk" });

  const collected = stats?.launch?.collected_mrr_cents;
  if (typeof collected === "number" && collected > 0) {
    cells.push({ value: currency(collected), label: "Collected MRR" });
  }

  const weekAgo = Date.now() - 7 * 86_400_000;
  const newThisWeek = clients.filter((c) => {
    if (!c.created_at) return false;
    const t = new Date(c.created_at).getTime();
    return Number.isFinite(t) && t >= weekAgo;
  }).length;
  if (newThisWeek > 0) {
    cells.push({ value: String(newThisWeek), label: "New this week" });
  }

  return cells;
}

function AtRiskCard({
  client,
  onOpenDrawer,
  onAction,
}: {
  client: CohortClient;
  onOpenDrawer: (c: CohortClient) => void;
  onAction: (c: CohortClient) => void;
}) {
  const action = nextAction(client);
  return (
    <button
      type="button"
      onClick={() => onOpenDrawer(client)}
      className="flex w-full items-center gap-3.5 rounded-xl border px-4 py-3.5 text-left transition hover:bg-white/[0.03]"
      style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
    >
      <span
        className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white"
        style={{ background: AVATAR_BG }}
      >
        {clientInitials(client)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-bold" style={{ color: DASHBOARD.text }}>
            {clientDisplayName(client)}
          </span>
          {goalLabel(client) !== "—" ? (
            <span className="shrink-0 text-xs" style={{ color: DASHBOARD.textMuted }}>
              {goalLabel(client)}
            </span>
          ) : null}
        </div>
        <div className="mt-1 flex items-center gap-2 text-xs" style={{ color: DASHBOARD.red }}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: DASHBOARD.red }} />
          {client.workouts_this_week > 0
            ? `${client.workouts_this_week} workout${client.workouts_this_week === 1 ? "" : "s"} this week`
            : "No workouts this week"}
        </div>
      </div>
      <span
        onClick={(e) => {
          e.stopPropagation();
          onAction(client);
        }}
        className="shrink-0 whitespace-nowrap rounded-lg border px-3.5 py-2 text-[12.5px] font-bold"
        style={{ borderColor: DASHBOARD.borderStrong, background: DASHBOARD.elevated, color: DASHBOARD.text }}
      >
        {action.active ? action.label : "View"}
      </span>
    </button>
  );
}

export interface TodayPanelProps {
  overview: CohortOverview;
  firstName: string;
  pendingPlanReviews: number;
  onOpenClient: (clientId: string) => void;
  onOpenDrawer: (client: CohortClient) => void;
  onAttentionAction: (item: AttentionItem) => void;
  onGoCalls: () => void;
}

export function TodayPanel({
  overview,
  firstName,
  pendingPlanReviews,
  onOpenClient,
  onOpenDrawer,
  onAttentionAction,
  onGoCalls,
}: TodayPanelProps) {
  const coachId =
    typeof overview.coach?.id === "string" ? overview.coach.id : "";
  // Hydrate from localStorage so snooze survives nav / reload (24h TTL).
  const [dismissed, setDismissed] = useState<Set<string>>(() =>
    loadSnoozedAttentionIds(coachId),
  );

  useEffect(() => {
    if (!coachId) return;
    setDismissed(loadSnoozedAttentionIds(coachId));
  }, [coachId]);

  const allItems = useMemo(
    () => buildAttentionItems(overview, { pendingPlanReviews }),
    [overview, pendingPlanReviews],
  );
  const items = allItems.filter((i) => !dismissed.has(i.id));

  const handleSnoozeAll = useCallback(() => {
    if (!coachId || allItems.length === 0) return;
    const next = snoozeAttentionIds(
      coachId,
      allItems.map((i) => i.id),
    );
    setDismissed(next);
  }, [allItems, coachId]);

  const atRiskClients = useMemo(
    () => (overview.clients ?? []).filter((c) => clientHealth(c).key === "at_risk"),
    [overview.clients],
  );

  const upcomingCall = useMemo(
    () => parseUpcomingCall(overview.upcoming_sessions ?? []),
    [overview.upcoming_sessions],
  );

  const snapshot = useMemo(() => buildSnapshot(overview), [overview]);

  const pagination = overview.clients_pagination;
  const loadedClients = overview.clients?.length ?? 0;
  const totalClients = pagination?.total ?? loadedClients;
  const hasMoreClients = pagination?.has_more ?? loadedClients < totalClients;
  const paginationNote = hasMoreClients
    ? `Counts reflect loaded clients (${loadedClients} of ${totalClients})`
    : null;

  const count = items.length;

  return (
    <div className="mx-auto w-full max-w-[1180px] pb-16">
      <div className="mb-7">
        <h2
          className="mb-1.5 text-[26px] font-black tracking-[-0.02em]"
          style={{ color: DASHBOARD.text }}
        >
          {greeting()}, {firstName}
        </h2>
        <p className="text-[15px]" style={{ color: DASHBOARD.textSecondary }}>
          {count > 0 ? (
            <>
              You have{" "}
              <span className="font-bold" style={{ color: DASHBOARD.text }}>
                {count} thing{count === 1 ? "" : "s"}
              </span>{" "}
              that need your attention.
            </>
          ) : (
            "You're clear for now."
          )}
        </p>
      </div>

      {/* Needs your attention */}
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <h3 className="text-sm font-bold" style={{ color: DASHBOARD.text }}>
            Needs your attention
          </h3>
          {count > 0 ? (
            <span
              className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-xs font-bold text-black"
              style={{ background: DASHBOARD.accent }}
            >
              {count}
            </span>
          ) : null}
        </div>
        {count > 0 ? (
          <button
            type="button"
            onClick={handleSnoozeAll}
            className="text-[12.5px] font-semibold"
            style={{ color: DASHBOARD.textMuted }}
          >
            Snooze all
          </button>
        ) : null}
      </div>

      <div
        className="mb-9 overflow-hidden rounded-xl border"
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
      >
        {items.length > 0 ? (
          items.map((item) => (
            <AttentionRow key={item.id} item={item} onAction={onAttentionAction} />
          ))
        ) : (
          <div className="px-[18px] py-10 text-center text-sm" style={{ color: DASHBOARD.textMuted }}>
            You&apos;re all caught up — nothing needs your attention right now.
          </div>
        )}
      </div>

      {/* Clients at risk + upcoming call — equal width/height cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-stretch">
        <div className="flex min-h-0 flex-col">
          <div className="mb-3 flex h-5 items-center gap-2.5">
            <h3 className="text-sm font-bold" style={{ color: DASHBOARD.text }}>
              Clients at risk
            </h3>
            {atRiskClients.length > 0 ? (
              <span
                className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-xs font-bold"
                style={{ background: DASHBOARD.redBg, color: DASHBOARD.red }}
              >
                {atRiskClients.length}
              </span>
            ) : null}
          </div>
          {atRiskClients.length > 0 ? (
            <div className="flex min-h-[168px] flex-1 flex-col gap-2.5">
              {atRiskClients.map((client) => (
                <AtRiskCard
                  key={client.id}
                  client={client}
                  onOpenDrawer={onOpenDrawer}
                  onAction={(c) => onOpenClient(c.id)}
                />
              ))}
            </div>
          ) : (
            <div
              className="flex min-h-[168px] flex-1 items-center justify-center rounded-xl border px-4 py-8 text-center text-sm"
              style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card, color: DASHBOARD.textMuted }}
            >
              No clients are at risk right now.
            </div>
          )}
          {paginationNote ? (
            <p className="mt-2.5 text-[12px]" style={{ color: DASHBOARD.textFaint }}>
              {paginationNote}
            </p>
          ) : null}
        </div>

        <div className="flex min-h-0 flex-col">
          <div className="mb-3 flex h-5 items-center">
            <h3 className="text-sm font-bold" style={{ color: DASHBOARD.text }}>
              Upcoming call
            </h3>
          </div>
          <div
            className="flex min-h-[168px] flex-1 flex-col rounded-xl border p-[18px]"
            style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
          >
            {upcomingCall ? (
              <>
                <p className="text-sm font-bold" style={{ color: DASHBOARD.text }}>
                  {upcomingCall.title}
                </p>
                <div
                  className="my-3.5 flex flex-col gap-2.5 border-y py-3.5"
                  style={{ borderColor: DASHBOARD.borderSubtle }}
                >
                  <div className="flex justify-between text-[12.5px]">
                    <span style={{ color: DASHBOARD.textMuted }}>When</span>
                    <span className="font-semibold" style={{ color: DASHBOARD.text }}>
                      {upcomingCall.whenLabel}
                    </span>
                  </div>
                  {upcomingCall.durationLabel ? (
                    <div className="flex justify-between text-[12.5px]">
                      <span style={{ color: DASHBOARD.textMuted }}>Length</span>
                      <span className="font-semibold" style={{ color: DASHBOARD.text }}>
                        {upcomingCall.durationLabel}
                      </span>
                    </div>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={onGoCalls}
                  className="mt-auto w-full rounded-[9px] py-2.5 text-[13px] font-bold text-black"
                  style={{ background: DASHBOARD.accent }}
                >
                  Open Calls
                </button>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center text-center">
                <p className="text-sm font-semibold" style={{ color: DASHBOARD.textSecondary }}>
                  No upcoming call
                </p>
                <button
                  type="button"
                  onClick={onGoCalls}
                  className="mt-3 rounded-[9px] border px-3.5 py-2 text-[12.5px] font-bold"
                  style={{
                    borderColor: DASHBOARD.borderStrong,
                    background: DASHBOARD.elevated,
                    color: DASHBOARD.text,
                  }}
                >
                  Schedule a call
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Business snapshot */}
      {snapshot.length > 0 ? (
        <div className="mt-9">
          <h3
            className="mb-3 text-xs font-bold uppercase tracking-[0.1em]"
            style={{ color: DASHBOARD.textFaint }}
          >
            Business snapshot
          </h3>
          <div
            className="grid gap-px overflow-hidden rounded-xl border"
            style={{
              gridTemplateColumns: `repeat(${snapshot.length}, minmax(0, 1fr))`,
              background: DASHBOARD.border,
              borderColor: DASHBOARD.border,
            }}
          >
            {snapshot.map((cell) => (
              <div key={cell.label} className="px-[18px] py-4" style={{ background: DASHBOARD.cardDeep }}>
                <p
                  className="text-[22px] font-black tracking-[-0.02em]"
                  style={{ color: DASHBOARD.text }}
                >
                  {cell.value}
                </p>
                <p className="mt-1 text-xs" style={{ color: DASHBOARD.textMuted }}>
                  {cell.label}
                </p>
              </div>
            ))}
          </div>
          {paginationNote ? (
            <p className="mt-2 text-[12px]" style={{ color: DASHBOARD.textFaint }}>
              {paginationNote}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
