"use client";

import { useCallback, useMemo, useState } from "react";
import {
  ArrowRight,
  Brain,
  BriefcaseBusiness,
  CheckCircle2,
  ImagePlus,
  Inbox,
  LayoutDashboard,
  LineChart,
  UsersRound,
  Video,
  X,
  type LucideIcon,
} from "lucide-react";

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
import type { DashboardView } from "./viewKeys";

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
    cells.push({ value: `${avg}%`, label: "Workout adherence" });
  }

  const atRisk = clients.filter((c) => clientHealth(c).key === "at_risk").length;
  cells.push({ value: String(atRisk), label: "Clients to check on" });

  const collected = stats?.launch?.collected_mrr_cents;
  if (typeof collected === "number" && collected > 0) {
    cells.push({ value: currency(collected), label: "Monthly revenue" });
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
    <div
      className="flex w-full items-center gap-3.5 rounded-xl border px-4 py-3.5 text-left transition hover:bg-white/[0.03]"
      style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
    >
      <button
        type="button"
        onClick={() => onOpenDrawer(client)}
        className="-m-1 flex min-w-0 flex-1 items-center gap-3.5 rounded-lg p-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60"
        aria-label={`Quick view ${clientDisplayName(client)}`}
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
      </button>
      <button
        type="button"
        onClick={() => onAction(client)}
        className="shrink-0 whitespace-nowrap rounded-lg border px-3.5 py-2 text-[12.5px] font-bold transition hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60"
        style={{ borderColor: DASHBOARD.borderStrong, background: DASHBOARD.elevated, color: DASHBOARD.text }}
      >
        {action.active ? action.label : "View"}
      </button>
    </div>
  );
}

type HubMode = "today" | "coaching" | "business";

const HUB_TONES: Record<
  HubMode,
  { border: string; background: string; iconBackground: string; iconColor: string }
> = {
  today: {
    border: "rgba(255,90,20,0.42)",
    background: "linear-gradient(145deg, rgba(255,90,20,0.18), rgba(255,90,20,0.06))",
    iconBackground: "rgba(255,90,20,0.2)",
    iconColor: DASHBOARD.accentSoft,
  },
  coaching: {
    border: "rgba(56,189,248,0.34)",
    background: "linear-gradient(145deg, rgba(56,189,248,0.14), rgba(56,189,248,0.04))",
    iconBackground: "rgba(56,189,248,0.15)",
    iconColor: DASHBOARD.blue,
  },
  business: {
    border: "rgba(167,139,250,0.34)",
    background: "linear-gradient(145deg, rgba(167,139,250,0.14), rgba(167,139,250,0.04))",
    iconBackground: "rgba(167,139,250,0.15)",
    iconColor: "#c4b5fd",
  },
};

function HubChoiceCard({
  mode,
  active,
  icon: Icon,
  title,
  description,
  onSelect,
}: {
  mode: HubMode;
  active: boolean;
  icon: LucideIcon;
  title: string;
  description: string;
  onSelect: () => void;
}) {
  const tone = HUB_TONES[mode];
  return (
    <button
      type="button"
      id={`hub-choice-${mode}`}
      aria-pressed={active}
      aria-controls={`hub-panel-${mode}`}
      onClick={onSelect}
      className={`group min-h-[116px] rounded-[18px] border p-3 text-left transition duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70 sm:min-h-[154px] sm:rounded-[22px] sm:p-5 ${
        active
          ? "-translate-y-0.5 shadow-[0_18px_50px_rgba(0,0,0,0.24)]"
          : "bg-[#151517] hover:-translate-y-0.5 hover:border-white/[0.2] hover:bg-[#1a1a1c]"
      }`}
      style={
        active
          ? { borderColor: tone.border, background: tone.background }
          : { borderColor: DASHBOARD.borderSubtle }
      }
    >
      <span
        className="flex h-9 w-9 items-center justify-center rounded-xl sm:h-11 sm:w-11 sm:rounded-[14px]"
        style={{
          background: active ? tone.iconBackground : "rgba(255,255,255,0.06)",
          color: active ? tone.iconColor : DASHBOARD.textSecondary,
        }}
      >
        <Icon size={19} strokeWidth={2} className="sm:h-[21px] sm:w-[21px]" />
      </span>
      <span className="mt-3 block text-[13px] font-extrabold leading-tight text-[#f5f5f4] sm:mt-5 sm:text-[15px] sm:leading-normal">
        {title}
      </span>
      <span className="mt-1.5 hidden text-[12.5px] leading-relaxed text-[#b8b8c0] sm:block">
        {description}
      </span>
    </button>
  );
}

function WorkspaceActionCard({
  icon: Icon,
  title,
  description,
  meta,
  actionLabel,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  meta?: string | null;
  actionLabel: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={actionLabel}
      className="group flex min-h-[190px] flex-col rounded-[22px] border border-white/[0.11] bg-[#171717] p-5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-[#ff5a14]/35 hover:bg-[#1b1b1d] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70 sm:p-6"
    >
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ff5a14]/[0.12] text-[#ff8a4c]">
        <Icon size={23} strokeWidth={2} />
      </span>
      <span className="mt-6 text-[17px] font-extrabold tracking-[-0.015em] text-[#f5f5f4]">
        {title}
      </span>
      <span className="mt-2 text-[13px] leading-relaxed text-[#b8b8c0]">{description}</span>
      <span className="mt-auto flex w-full items-end justify-between gap-3 pt-5">
        <span className="text-[11.5px] font-semibold text-[#a8a8b2]">
          {meta ?? title}
        </span>
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#ff5a14]/10 text-[#ff8a4c]">
          <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" aria-hidden />
        </span>
      </span>
    </button>
  );
}

function NextCallCard({
  call,
  onOpen,
}: {
  call: UpcomingCall | null;
  onOpen: () => void;
}) {
  const [isPanelOpen, setIsPanelOpen] = useState(false);

  return (
    <section
      className="relative rounded-[20px] border p-4 sm:p-5"
      style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ff5a14]/[0.12] text-[#ff8a4c]">
            <Video size={17} />
          </span>
          <h3 className="text-[15px] font-extrabold text-[#f5f5f4]">Next call</h3>
        </div>
        <button
          type="button"
          onClick={onOpen}
          className="rounded-lg bg-[#ff5a14] px-3 py-2 text-[12px] font-extrabold text-black shadow-[0_8px_24px_rgba(255,90,20,0.2)] transition hover:bg-[#ff7435] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70"
        >
          {call ? "Open calls" : "Schedule"}
        </button>
      </div>

      {call ? (
        <div className="mt-4 flex items-center justify-between">
          <div>
            <p className="text-[14px] font-bold text-[#f5f5f4]">
              {call.title}
            </p>

            <p
              className="mt-1.5 text-[12.5px] leading-relaxed"
              style={{ color: DASHBOARD.textSecondary }}
            >
              {call.whenLabel}
            </p>

            {call.durationLabel && (
              <span
                className="mt-3 inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                style={{
                  borderColor: DASHBOARD.borderSubtle,
                  background: DASHBOARD.elevated,
                  color: DASHBOARD.textSecondary,
                }}
              >
                {call.durationLabel}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsPanelOpen(true)}
            aria-label="See summary"
            aria-expanded={isPanelOpen}
            className="shrink-0 rounded-lg border px-3 py-2 text-[12px] font-extrabold transition hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70"
            style={{
              borderColor: DASHBOARD.borderStrong,
              background: DASHBOARD.elevated,
              color: DASHBOARD.text,
            }}
          >
            See Summary
          </button>
        </div>
      ) : (
        <p className="mt-4 text-[13px]" style={{ color: DASHBOARD.textSecondary }}>
          Nothing scheduled.
        </p>
      )}
      <div
        className={`fixed inset-0 z-40 bg-black/40 transition-opacity duration-300 ${
          isPanelOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={() => setIsPanelOpen(false)}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Details panel"
        className={`fixed inset-y-0 right-0 z-50 w-[30vw] border-l shadow-2xl transition-transform duration-300 ${
          isPanelOpen ? "translate-x-0" : "translate-x-full"
        }`}
        style={{ borderColor: DASHBOARD.border, background: DASHBOARD.card }}
      >
        <button
          type="button"
          onClick={() => setIsPanelOpen(false)}
          aria-label="Close panel"
          className="absolute right-4 top-4 flex h-8 w-8 items-center justify-center rounded-full border transition hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/70"
          style={{ borderColor: DASHBOARD.borderStrong, background: DASHBOARD.elevated, color: DASHBOARD.text }}
        >
          <X size={15} />
        </button>
      </div>
    </section>
  );
}

function SnapshotCard({
  cells,
  note,
}: {
  cells: SnapshotCell[];
  note: string | null;
}) {
  return (
    <section
      className="rounded-[20px] border p-4 sm:p-5"
      style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
    >
      <h3 className="text-[15px] font-extrabold text-[#f5f5f4]">Client snapshot</h3>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {cells.map((cell) => (
          <div
            key={cell.label}
            className="rounded-xl border border-white/[0.07] bg-white/[0.035] px-3 py-3"
          >
            <p className="text-[20px] font-extrabold tracking-[-0.02em] text-[#f5f5f4]">
              {cell.value}
            </p>
            <p className="mt-1 text-[11.5px] leading-snug" style={{ color: DASHBOARD.textSecondary }}>
              {cell.label}
            </p>
          </div>
        ))}
      </div>
      {note ? (
        <p className="mt-3 text-[11.5px]" style={{ color: DASHBOARD.textMuted }}>
          {note}
        </p>
      ) : null}
    </section>
  );
}

export interface TodayPanelProps {
  overview: CohortOverview;
  firstName: string;
  pendingPlanReviews: number;
  brainEnabled: boolean;
  onClientPrimaryAction: (client: CohortClient) => void;
  onOpenDrawer: (client: CohortClient) => void;
  onAttentionAction: (item: AttentionItem) => void;
  onNavigate: (view: DashboardView) => void;
}

export function TodayPanel({
  overview,
  firstName,
  pendingPlanReviews,
  brainEnabled,
  onClientPrimaryAction,
  onOpenDrawer,
  onAttentionAction,
  onNavigate,
}: TodayPanelProps) {
  const [hubMode, setHubMode] = useState<HubMode>("today");
  const [showAllAttention, setShowAllAttention] = useState(false);
  const [showAllAtRisk, setShowAllAtRisk] = useState(false);
  const coachId =
    typeof overview.coach?.id === "string" ? overview.coach.id : "";
  // Hydrate from localStorage so snooze survives nav / reload (24h TTL).
  const [dismissed, setDismissed] = useState<Set<string>>(() =>
    loadSnoozedAttentionIds(coachId),
  );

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
    ? `Showing data for ${loadedClients} of ${totalClients} clients.`
    : null;

  const count = items.length;
  const visibleItems = showAllAttention ? items : items.slice(0, 3);
  const visibleAtRiskClients = showAllAtRisk
    ? atRiskClients
    : atRiskClients.slice(0, 3);
  const hiddenAttentionCount = Math.max(0, count - visibleItems.length);
  const hiddenAtRiskCount = Math.max(
    0,
    atRiskClients.length - visibleAtRiskClients.length,
  );
  const unreadMessages = overview.stats?.unread_messages ?? 0;
  const activeClients =
    typeof overview.stats?.active_clients === "number"
      ? overview.stats.active_clients
      : totalClients;
  const attentionDescription =
    count > 0
      ? `${count}${hasMoreClients ? "+" : ""} thing${count === 1 ? "" : "s"} need attention`
      : allItems.length > 0
        ? "Hidden until tomorrow"
        : hasMoreClients
          ? "Today's updates are ready"
          : "You're all caught up";
  const coachingDescription =
    unreadMessages > 0
      ? `${unreadMessages} unread message${unreadMessages === 1 ? "" : "s"}`
      : "Messages, clients and calls";

  return (
    <div className="mx-auto w-full max-w-[1240px] pb-16">
      <section
        className="overflow-hidden rounded-[28px] border px-5 py-6 sm:px-7 sm:py-8 lg:px-9"
        style={{
          borderColor: DASHBOARD.border,
          background:
            "radial-gradient(circle at 88% 0%, rgba(255,90,20,0.14), transparent 34%), linear-gradient(145deg, #171717, #101011)",
        }}
      >
        <p className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-[#ff8a4c]">
          Coach Hub
        </p>
        <h2
          className="mt-3 text-[30px] font-black tracking-[-0.035em] sm:text-[38px]"
          style={{ color: DASHBOARD.text }}
        >
          {greeting()}, {firstName}.
        </h2>
        <p className="mt-2 max-w-xl text-[15px] leading-relaxed" style={{ color: DASHBOARD.textSecondary }}>
          What do you want to look at? Pick one and it&apos;ll open below.
        </p>

        <div
          className="mt-7 grid grid-cols-3 gap-2.5 sm:gap-3"
          role="group"
          aria-label="Choose what to do in Coach Hub"
        >
          <HubChoiceCard
            mode="today"
            active={hubMode === "today"}
            icon={LayoutDashboard}
            title="Today at a glance"
            description={attentionDescription}
            onSelect={() => setHubMode("today")}
          />
          <HubChoiceCard
            mode="coaching"
            active={hubMode === "coaching"}
            icon={UsersRound}
            title="Coach clients"
            description={coachingDescription}
            onSelect={() => setHubMode("coaching")}
          />
          <HubChoiceCard
            mode="business"
            active={hubMode === "business"}
            icon={BriefcaseBusiness}
            title="Build your business"
            description={brainEnabled ? "Ideas, leads and content" : "Leads and content"}
            onSelect={() => setHubMode("business")}
          />
        </div>
      </section>

      <div
        id={`hub-panel-${hubMode}`}
        role="region"
        aria-labelledby={`hub-choice-${hubMode}`}
        className="mt-8"
      >
        {hubMode === "today" ? (
          <div className="space-y-4">
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,360px)]">
              {snapshot.length > 0 ? (
                <SnapshotCard cells={snapshot} note={paginationNote} />
              ) : (
                <div className="hidden lg:block" />
              )}
              <NextCallCard
                call={upcomingCall}
                onOpen={() => onNavigate("calls")}
              />
            </div>

            <section>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-[20px] font-extrabold tracking-[-0.02em] text-[#f5f5f4]">
                    Needs your attention
                  </h3>
                  {count > 0 ? (
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-[#ff5a14] px-2 text-[11px] font-bold text-black">
                      {count}
                    </span>
                  ) : null}
                </div>
                {count > 0 ? (
                  <button
                    type="button"
                    onClick={handleSnoozeAll}
                    className="rounded-lg px-2.5 py-2 text-[12px] font-semibold text-[#b8b8c0] transition hover:bg-white/[0.05] hover:text-[#f5f5f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60"
                  >
                    Hide until tomorrow
                  </button>
                ) : null}
              </div>

              {count > 0 ? (
                <div
                  className="overflow-hidden rounded-[20px] border"
                  style={{ borderColor: DASHBOARD.border, background: DASHBOARD.cardAlt }}
                >
                  {visibleItems.map((item) => (
                    <AttentionRow key={item.id} item={item} onAction={onAttentionAction} />
                  ))}
                  {count > 3 ? (
                    <button
                      type="button"
                      onClick={() => setShowAllAttention((current) => !current)}
                      className="flex w-full items-center justify-center gap-2 border-t border-white/[0.09] px-4 py-3.5 text-[12.5px] font-bold text-[#b8b8c0] transition hover:bg-white/[0.04] hover:text-[#f5f5f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#ff8a4c]/60"
                    >
                      {showAllAttention
                        ? "Show fewer"
                        : `Show ${hiddenAttentionCount} more`}
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="flex items-center gap-4 rounded-[20px] border border-emerald-400/20 bg-emerald-400/[0.07] px-5 py-5">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-400/10 text-emerald-300">
                    <CheckCircle2 size={22} />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-[#f5f5f4]">
                      {allItems.length > 0 ? "Hidden until tomorrow" : "Nothing urgent"}
                    </p>
                    <p className="mt-1 text-[12.5px] text-[#b8b8c0]">
                      {allItems.length > 0
                        ? "These will show up again tomorrow."
                        : "No messages, billing issues, or plan reviews need attention."}
                    </p>
                  </div>
                </div>
              )}
            </section>

            {atRiskClients.length > 0 ? (
              <section>
                <div className="mb-3 flex items-end justify-between gap-3">
                  <div>
                    <h3 className="text-[16px] font-extrabold text-[#f5f5f4]">
                      Clients to check on
                    </h3>
                    <p className="mt-1 text-[12px]" style={{ color: DASHBOARD.textSecondary }}>
                      Low activity or missed workouts.
                    </p>
                  </div>
                  <span
                    className="inline-flex h-6 min-w-6 items-center justify-center rounded-full px-2 text-[11px] font-bold"
                    style={{ background: DASHBOARD.redBg, color: DASHBOARD.red }}
                  >
                    {atRiskClients.length}
                  </span>
                </div>
                <div className="grid gap-2.5 md:grid-cols-2">
                  {visibleAtRiskClients.map((client) => (
                    <AtRiskCard
                      key={client.id}
                      client={client}
                      onOpenDrawer={onOpenDrawer}
                      onAction={onClientPrimaryAction}
                    />
                  ))}
                </div>
                {atRiskClients.length > 3 ? (
                  <button
                    type="button"
                    onClick={() => setShowAllAtRisk((current) => !current)}
                    className="mt-2.5 rounded-xl border border-white/[0.1] px-3 py-2.5 text-[12px] font-bold text-[#b8b8c0] transition hover:bg-white/[0.05] hover:text-[#f5f5f4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff8a4c]/60"
                  >
                    {showAllAtRisk
                      ? "Show fewer"
                      : `Show ${hiddenAtRiskCount} more`}
                  </button>
                ) : null}
              </section>
            ) : null}
          </div>
        ) : hubMode === "coaching" ? (
          <section>
            <div className="mb-5">
              <h3 className="text-[24px] font-black tracking-[-0.025em] text-[#f5f5f4]">
                Coach clients
              </h3>
              <p className="mt-1.5 text-[13.5px] text-[#b8b8c0]">
                Messages, progress, plans, and calls.
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <WorkspaceActionCard
                icon={Inbox}
                title="Inbox"
                description="Read and reply to client messages."
                meta={
                  unreadMessages > 0
                    ? `${unreadMessages} unread message${unreadMessages === 1 ? "" : "s"}`
                    : "No unread messages"
                }
                actionLabel="Open Inbox"
                onClick={() => onNavigate("inbox")}
              />
              <WorkspaceActionCard
                icon={UsersRound}
                title="Clients"
                description="Review client progress, check-ins, and plans."
                meta={`${activeClients} active client${activeClients === 1 ? "" : "s"} · ${atRiskClients.length}${hasMoreClients ? "+" : ""} to check on`}
                actionLabel="Open Clients"
                onClick={() => onNavigate("clients")}
              />
              <WorkspaceActionCard
                icon={Video}
                title="Calls"
                description="Start or schedule a call and review recordings."
                meta={upcomingCall ? upcomingCall.whenLabel : "No call scheduled"}
                actionLabel="Open Calls"
                onClick={() => onNavigate("calls")}
              />
            </div>
          </section>
        ) : (
          <section>
            <div className="mb-5">
              <h3 className="text-[24px] font-black tracking-[-0.025em] text-[#f5f5f4]">
                Build your business
              </h3>
              <p className="mt-1.5 text-[13.5px] text-[#b8b8c0]">
                Ideas, leads, and content.
              </p>
            </div>
            <div className={`grid gap-4 ${brainEnabled ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
              {brainEnabled ? (
                <WorkspaceActionCard
                  icon={Brain}
                  title="Brain"
                  description="Work through ideas and draft content."
                  meta="Ideas and drafts"
                  actionLabel="Open Brain"
                  onClick={() => onNavigate("brain")}
                />
              ) : null}
              <WorkspaceActionCard
                icon={LineChart}
                title="Growth"
                description="Manage leads, launch tasks, and outreach."
                meta="Leads, launches, and outreach"
                actionLabel="Open Growth"
                onClick={() => onNavigate("growth")}
              />
              <WorkspaceActionCard
                icon={ImagePlus}
                title="Materials"
                description="Create and export social content."
                meta="Content tools"
                actionLabel="Open Materials"
                onClick={() => onNavigate("materials")}
              />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
